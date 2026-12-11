import { DEFAULTS, FanModel, haversine } from "./model.js";
import { assignColors, mix } from "./colors.js";

const NEUTRAL = "#ecebe6";
const NEUTRAL_LIGHT = "#f3f2ee";
const MID = "#c9c8c2";
const pct = (v, d = 1) => (100 * v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
const fmt = (v) => Math.round(v).toLocaleString("de-DE");

const SLIDERS = [
  { key: "beta", label: "Distanz-Abfall", min: 0.5, max: 4, step: 0.1, help: "Wie schnell der Einfluss eines Vereins mit der Entfernung sinkt." },
  { key: "d0", label: "Nahbereich (km)", min: 1, max: 60, step: 1, help: "Innerhalb dieser Distanz zählt Entfernung kaum. Klein = scharfe Stadtgrenzen." },
  { key: "alpha", label: "Gewicht der Vereinsgröße", min: 0, max: 3, step: 0.1, help: "Wie stark große Vereine kleine verdrängen." },
  { key: "m", label: "Mitglieder statt Zuschauer", min: 0, max: 1, step: 0.05, help: "0 = Größe nur aus Zuschauerschnitt, 1 = nur aus Mitgliedern." },
  { key: "lam", label: "Bundesweiter Grundanteil", min: 0, max: 0.5, step: 0.01, help: "Anteil der Fans, die unabhängig vom Wohnort einen Verein wählen." },
  { key: "gamma", label: "Konzentration des Grundanteils", min: 0.5, max: 4, step: 0.1, help: "Hoch = der Grundanteil geht fast nur an die größten Vereine." },
];

const state = {
  mode: "dominanz",
  params: { ...DEFAULTS },
  selected: null,
  focus: "bayern",
  duelA: "bvb",
  duelB: "schalke",
  showStadien: true,
};

const [clubsRaw, gemRaw, topo, cases] = await Promise.all([
  d3.csv("data/clubs.csv", d3.autoType),
  d3.csv("data/gemeinden.csv", (d) => ({ AGS: d.AGS, KRS: d.KRS, GEN: d.GEN, EWZ: +d.EWZ, lat: +d.lat, lon: +d.lon })),
  d3.json("data/kreise.topo.json"),
  d3.json("data/grenzfaelle.json"),
]);

const clubs = clubsRaw.map((c) => ({
  ...c,
  id: String(c.id),
  kurz: String(c.kurz),
  name: String(c.name),
  zuschauer: +c.zuschauer_schnitt,
  mitglieder: c.mitglieder === null || c.mitglieder === "" ? null : +c.mitglieder,
}));
const clubIdx = new Map(clubs.map((c, i) => [c.id, i]));
const kreise = topojson.feature(topo, topo.objects.kreise).features;
const kreisIds = kreise.map((f) => f.properties.AGS);
// "München" gibt es als Stadt und als Landkreis: Landkreise mit doppeltem Namen bekommen einen Zusatz
{
  const n = d3.rollup(kreise, (v) => v.length, (f) => f.properties.GEN);
  kreise.forEach((f) => {
    const p = f.properties;
    p.NAME = n.get(p.GEN) > 1 && !/Stadt/.test(p.BEZ) ? `${p.GEN} (Lkr.)` : p.GEN;
  });
}
const model = new FanModel(clubs, gemRaw, kreisIds);

// Farben einmalig und unabhängig von den Reglern zuordnen
let shares = model.run(state.params);
const C = clubs.length;

// Farben einmalig zuordnen: Nachbarn sind Vereine, deren Gebiete bei den Startwerten
// aneinandergrenzen oder deren Stadien nah beieinander liegen. Unabhängig von den Reglern,
// damit ein Verein beim Spielen seine Farbe behält.
model.size(DEFAULTS.m).forEach((s, i) => (clubs[i].groesse = s));
{
  const dom = kreisIds.map((_, k) => d3.maxIndex(shares.subarray(k * C, k * C + C)));
  const pairs = new Set();
  const neighbors = topojson.neighbors(topo.objects.kreise.geometries);
  neighbors.forEach((ns, k) => ns.forEach((n) => { if (dom[k] !== dom[n]) pairs.add(dom[k] * C + dom[n]); }));
  const isNeighbor = (i, j) => pairs.has(i * C + j) || pairs.has(j * C + i) ||
    haversine(clubs[i].lat, clubs[i].lon, clubs[j].lat, clubs[j].lon) < 60;
  assignColors(clubs, isNeighbor);
}

// ---------- Karte ----------
const svg = d3.select("#map");
const g = svg.append("g");
const gKreise = g.append("g");
const gLand = g.append("g");
const gStadien = g.append("g");
const projection = d3.geoMercator();
const path = d3.geoPath(projection);

function layout() {
  const { width, height } = svg.node().getBoundingClientRect();
  projection.fitExtent([[12, 12], [width - 12, height - 12]], { type: "FeatureCollection", features: kreise });
  gKreise.selectAll("path").attr("d", path);
  gLand.selectAll("path").attr("d", path);
  gStadien.selectAll("g").attr("transform", (c) => `translate(${projection([c.lon, c.lat])})`);
}

gKreise.selectAll("path").data(kreise).join("path")
  .attr("class", "kreis")
  .on("mousemove", (ev, f) => showTooltip(ev, f))
  .on("mouseleave", hideTooltip)
  .on("click", (ev, f) => { state.selected = f.properties.AGS; renderSelection(); renderDetail(); });

gLand.append("path").attr("class", "land")
  .datum(topojson.mesh(topo, topo.objects.kreise, (a, b) => a.properties.LKZ !== b.properties.LKZ));

const st = gStadien.selectAll("g").data(clubs).join("g");
st.append("circle").attr("class", "stadion-hit").attr("r", 7);
st.append("circle").attr("class", "stadion").attr("r", 2.6);
st.on("mousemove", (ev, c) => showClubTooltip(ev, c)).on("mouseleave", hideTooltip)
  .on("click", (ev, c) => { setMode("fokus"); state.focus = c.id; renderAll(); });

const zoom = d3.zoom().scaleExtent([1, 12]).on("zoom", (ev) => {
  g.attr("transform", ev.transform);
  gStadien.selectAll("g").attr("transform", (c) => `translate(${projection([c.lon, c.lat])}) scale(${1 / ev.transform.k})`);
});
svg.call(zoom);
d3.select("#zoom-reset").on("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));
d3.select("#toggle-stadien").on("change", (ev) => gStadien.style("display", ev.target.checked ? null : "none"));
window.addEventListener("resize", layout);

// ---------- Berechnung & Einfärbung ----------
function kreisTop(ki, n = 3) {
  const row = shares.subarray(ki * C, ki * C + C);
  return [...row.keys()].sort((a, b) => row[b] - row[a]).slice(0, n).map((i) => ({ club: clubs[i], share: row[i] }));
}

function fillFor(ki) {
  const row = shares.subarray(ki * C, ki * C + C);
  if (state.mode === "dominanz") {
    const [a, b] = kreisTop(ki, 2);
    // Vorsprung von 20 Prozentpunkten oder mehr = volle Farbe
    const t = Math.min(1, (a.share - b.share) / 0.2);
    return mix(NEUTRAL, a.club.farbeKarte, 0.3 + 0.7 * t);
  }
  if (state.mode === "fokus") {
    const v = row[clubIdx.get(state.focus)] / focusMax;
    return mix(NEUTRAL_LIGHT, clubs[clubIdx.get(state.focus)].farbeKarte, Math.pow(v, 0.8));
  }
  const A = clubs[clubIdx.get(state.duelA)], B = clubs[clubIdx.get(state.duelB)];
  const a = row[clubIdx.get(A.id)], b = row[clubIdx.get(B.id)];
  // 80:20 oder deutlicher = volle Farbe; blass, wo beide Vereine zusammen unter 15 % liegen
  const v = a / (a + b);
  const t = Math.min(1, (Math.abs(v - 0.5) * 2) / 0.6);
  const base = mix(MID, v >= 0.5 ? A.farbeKarte : B.farbeKarte, t);
  return mix(NEUTRAL_LIGHT, base, 0.2 + 0.8 * Math.min(1, (a + b) / 0.15));
}

let focusMax = 1;
function renderMap() {
  if (state.mode === "fokus") {
    const c = clubIdx.get(state.focus);
    focusMax = d3.max(kreisIds, (_, k) => shares[k * C + c]);
  }
  gKreise.selectAll("path").attr("fill", (f, i) => fillFor(i));
  renderSelection();
}
function renderSelection() {
  gKreise.selectAll("path").classed("selected", (f) => f.properties.AGS === state.selected);
  gKreise.selectAll("path.selected").raise();
}

// ---------- Tooltip ----------
const tip = d3.select("#tooltip");
function placeTip(ev) {
  const box = document.querySelector(".mapwrap").getBoundingClientRect();
  let x = ev.clientX - box.left + 14, y = ev.clientY - box.top + 14;
  if (x + 220 > box.width) x -= 240;
  tip.style("left", x + "px").style("top", y + "px").attr("hidden", null);
}
function showTooltip(ev, f) {
  const ki = kreisIds.indexOf(f.properties.AGS);
  const rows = kreisTop(ki, 3).map((r) => `<div class="row"><span class="sw" style="background:${r.club.farbeKarte}"></span><span>${r.club.kurz}</span><span class="num">${pct(r.share)}</span></div>`).join("");
  tip.html(`<div class="t-name">${f.properties.NAME} <span class="muted">· ${f.properties.BEZ}</span></div>${rows}`);
  placeTip(ev);
}
function showClubTooltip(ev, c) {
  tip.html(`<div class="t-name">${c.name}</div><div class="muted">${c.stadion} · ${c.liga}</div>
    <div class="muted">Schnitt ${fmt(c.zuschauer)} · ${c.mitglieder ? fmt(c.mitglieder) + " Mitglieder" : "Mitglieder k. A."}</div>`);
  placeTip(ev);
}
function hideTooltip() { tip.attr("hidden", true); }

// ---------- Seitenleiste ----------
function clubOptions(sel) {
  return [...clubs].sort((a, b) => a.kurz.localeCompare(b.kurz, "de"))
    .map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${c.kurz}</option>`).join("");
}

function renderModeControls() {
  const el = d3.select("#mode-controls");
  if (state.mode === "dominanz") {
    el.html(`<span class="muted">Farbe = stärkster Verein. Kräftig = klare Hochburg, blass = umkämpft.</span>`);
  } else if (state.mode === "fokus") {
    el.html(`<label>Verein <select id="sel-focus">${clubOptions(state.focus)}</select></label>
      <span class="muted">Anteil dieses Vereins in jedem Landkreis</span>`);
    el.select("#sel-focus").on("change", (ev) => { state.focus = ev.target.value; renderAll(); });
  } else {
    el.html(`<label><select id="sel-a">${clubOptions(state.duelA)}</select></label> gegen
      <label><select id="sel-b">${clubOptions(state.duelB)}</select></label>
      <span class="muted">Wer hat wo mehr Fans?</span>`);
    el.select("#sel-a").on("change", (ev) => { state.duelA = ev.target.value; renderAll(); });
    el.select("#sel-b").on("change", (ev) => { state.duelB = ev.target.value; renderAll(); });
  }
}

function renderLegend() {
  const el = d3.select("#legend");
  if (state.mode === "dominanz") {
    d3.select("#legend-title").text("Vereine nach Landkreisen");
    const count = new Map();
    kreisIds.forEach((_, k) => { const c = kreisTop(k, 1)[0].club; count.set(c, (count.get(c) || 0) + 1); });
    const list = [...count].sort((a, b) => b[1] - a[1]);
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${mix(NEUTRAL, "#555555", 0.3)}, #555555)"></div>
      <div class="ramp-labels"><span>knapp vorn</span><span>≥ 20 Punkte Vorsprung</span></div>
      <p class="muted small">${list.length} von ${C} Vereinen führen in mindestens einem Landkreis. Klick = Vereinsfokus.</p>
      <div class="legend-list">${list.map(([c, n]) => `<div class="row click" data-id="${c.id}"><span class="sw" style="background:${c.farbeKarte}"></span><span>${c.name}</span><span class="num">${n}</span></div>`).join("")}</div>`);
    el.selectAll(".row.click").on("click", function () { state.focus = this.dataset.id; setMode("fokus"); });
  } else if (state.mode === "fokus") {
    const c = clubs[clubIdx.get(state.focus)];
    d3.select("#legend-title").text(c.name);
    const top = kreisIds.map((k, i) => ({ i, v: shares[i * C + clubIdx.get(c.id)] })).sort((a, b) => b.v - a.v).slice(0, 8);
    const nat = model.regionShare(shares, [""])[clubIdx.get(c.id)];
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${NEUTRAL_LIGHT}, ${c.farbeKarte})"></div>
      <div class="ramp-labels"><span>0 %</span><span>${pct(focusMax, 0)}</span></div>
      <p class="muted small">Bundesweit geschätzt ${pct(nat)} aller Fans · ${c.liga} · ${c.stadion}</p>
      <div class="muted small">Stärkste Landkreise</div>
      ${top.map((t) => `<div class="row click" data-ags="${kreisIds[t.i]}"><span></span><span>${kreise[t.i].properties.NAME}</span><span class="num">${pct(t.v)}</span></div>`).join("")}`);
    el.selectAll(".row.click").on("click", function () { state.selected = this.dataset.ags; renderSelection(); renderDetail(); });
  } else {
    const A = clubs[clubIdx.get(state.duelA)], B = clubs[clubIdx.get(state.duelB)];
    d3.select("#legend-title").text(`${A.kurz} gegen ${B.kurz}`);
    let wa = 0, wb = 0;
    kreisIds.forEach((_, k) => (shares[k * C + clubIdx.get(A.id)] >= shares[k * C + clubIdx.get(B.id)] ? wa++ : wb++));
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${B.farbeKarte}, ${MID}, ${A.farbeKarte})"></div>
      <div class="ramp-labels"><span>${B.kurz} vorn</span><span>50/50</span><span>${A.kurz} vorn</span></div>
      <div class="row"><span class="sw" style="background:${A.farbeKarte}"></span><span>${A.name}</span><span class="num">${wa} Kreise</span></div>
      <div class="row"><span class="sw" style="background:${B.farbeKarte}"></span><span>${B.name}</span><span class="num">${wb} Kreise</span></div>
      <p class="muted small">Kräftig = mindestens 80:20 für einen Verein. Blass = beide zusammen unter 15 % der Fans.</p>`);
  }
}

function renderDetail() {
  const el = d3.select("#detail");
  if (!state.selected) return;
  const ki = kreisIds.indexOf(state.selected);
  const p = kreise[ki].properties;
  const rows = kreisTop(ki, 8);
  const max = rows[0].share;
  const rest = 1 - d3.sum(rows, (r) => r.share);
  el.html(`<div class="detail-head"><strong>${p.NAME}</strong><span class="muted small">${p.BEZ} · ${fmt(p.EWZ)} Einw.</span></div>
    ${rows.map((r) => `<div class="bar-row"><span class="name">${r.club.kurz}</span>
      <div class="bar-track"><div class="bar" style="width:${(100 * r.share) / max}%;background:${r.club.farbeKarte}"></div></div>
      <span class="num">${pct(r.share)}</span></div>`).join("")}
    <div class="bar-row"><span class="name muted">übrige ${C - 8}</span><span></span><span class="num">${pct(rest)}</span></div>`);
}

function renderSliders() {
  const el = d3.select("#sliders");
  el.selectAll(".slider").data(SLIDERS).join((enter) => {
    const s = enter.append("div").attr("class", "slider");
    const l = s.append("label");
    l.append("span").text((d) => d.label);
    l.append("span").attr("class", "num val");
    s.append("input").attr("type", "range").attr("min", (d) => d.min).attr("max", (d) => d.max).attr("step", (d) => d.step)
      .attr("aria-label", (d) => d.label)
      .on("input", (ev, d) => { state.params[d.key] = +ev.target.value; schedule(); });
    s.append("div").attr("class", "help").text((d) => d.help);
    return s;
  });
  el.selectAll(".slider").each(function (d) {
    const v = state.params[d.key];
    d3.select(this).select("input").property("value", v);
    d3.select(this).select(".val").text(v.toLocaleString("de-DE", { maximumFractionDigits: 2 }));
  });
}

function renderChecks() {
  const res = model.checkCases(shares, cases.faelle);
  d3.select("#check-score").text(`${res.filter((r) => r.ok).length} / ${res.length}`);
  d3.select("#checks").html(res.map((r) => `<li><span class="${r.ok ? "ok" : "fail"}" aria-label="${r.ok ? "getroffen" : "verfehlt"}">${r.ok ? "✓" : "✗"}</span>
    <div>${r.name} <span class="muted small">(${r.typ === "dominant" ? "erwartet " + r.erwartet.map((e) => clubs[clubIdx.get(e)].kurz).join(" vor ") : "umkämpft"})</span>
    <div class="top">${r.top.map((t) => `${t.club.kurz} ${pct(t.share, 0)}`).join(" · ")}</div></div></li>`).join(""));
}

let pending = false;
function schedule() {
  renderSliders();
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; shares = model.run(state.params); renderAll(); });
}

function setMode(mode) {
  state.mode = mode;
  d3.selectAll(".modes button").attr("aria-selected", function () { return this.dataset.mode === mode; });
  renderAll();
}
d3.selectAll(".modes button").on("click", function () { setMode(this.dataset.mode); });
d3.select("#reset-params").on("click", () => { state.params = { ...DEFAULTS }; schedule(); });

function renderAll() {
  renderModeControls();
  renderMap();
  renderLegend();
  renderDetail();
  renderChecks();
}

layout();
renderSliders();
renderAll();
