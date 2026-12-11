import { DEFAULTS, FanModel, haversine } from "./model.js";
import { assignColors, mix } from "./colors.js";

// ---------- Helfer ----------
const pct = (v, d = 1) => (100 * v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
const fmt = (v) => Math.round(v).toLocaleString("de-DE");
// Alle Werte aus Dateien gehen als Text in HTML-Strings, nie als Markup
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// Neutraltöne der Karte je Farbschema (CSS-Variablen mit light-dark() sind in JS nicht auflösbar)
const THEMES = {
  light: { neutral: "#ecebe6", light: "#f3f2ee", mid: "#c9c8c2", ramp: "#555555" },
  dark: { neutral: "#2b2c29", light: "#232421", mid: "#5a5a55", ramp: "#c9c8c2" },
};
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const theme = () => {
  const t = document.documentElement.dataset.theme;
  return THEMES[t === "dark" || (t !== "light" && darkQuery.matches) ? "dark" : "light"];
};

const SLIDERS = [
  { key: "beta", label: "Distanz-Abfall", min: 0.5, max: 4, step: 0.1, help: "Wie schnell der Einfluss eines Vereins mit der Entfernung sinkt." },
  { key: "d0", label: "Nahbereich (km)", min: 1, max: 60, step: 1, help: "Innerhalb dieser Distanz zählt Entfernung kaum. Klein = scharfe Stadtgrenzen." },
  { key: "alpha", label: "Gewicht der Vereinsgröße", min: 0, max: 3, step: 0.1, help: "Wie stark große Vereine kleine verdrängen." },
  { key: "m", label: "Mitglieder statt Zuschauer", min: 0, max: 1, step: 0.05, help: "0 = Größe nur aus dem Zuschauerschnitt, 1 = nur aus den Mitgliedern." },
  { key: "lam", label: "Bundesweiter Grundanteil", min: 0, max: 0.5, step: 0.01, help: "Anteil der Fans, die unabhängig vom Wohnort einen Verein wählen." },
  { key: "gamma", label: "Konzentration des Grundanteils", min: 0.5, max: 4, step: 0.1, help: "Hoch = der Grundanteil geht fast nur an die größten Vereine." },
];

const state = { mode: "dominanz", params: { ...DEFAULTS }, selected: null, focus: "bayern", duelA: "bvb", duelB: "schalke" };

// ---------- Laden mit sichtbarem Fortschritt ----------
const loader = document.getElementById("loader");
let loadedBytes = 0;
const showLoad = (msg) => (loader.textContent = msg);
async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const reader = res.body.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loadedBytes += value.length;
    showLoad(`Lade Karte … ${(loadedBytes / 1e6).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`);
  }
  return new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
}

let clubsRaw, gemRaw, topo, cases;
try {
  const [a, b, c, d] = await Promise.all(["data/clubs.csv", "data/gemeinden.csv", "data/kreise.topo.json", "data/grenzfaelle.json"].map(fetchText));
  clubsRaw = d3.csvParse(a, d3.autoType);
  gemRaw = d3.csvParse(b, (r) => ({ AGS: r.AGS, KRS: r.KRS, GEN: r.GEN, EWZ: +r.EWZ, lat: +r.lat, lon: +r.lon }));
  topo = JSON.parse(c);
  cases = JSON.parse(d);
  showLoad("Berechne Modell …");
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
} catch (err) {
  loader.classList.add("error");
  loader.textContent = location.protocol === "file:"
    ? "Die Karte muss über einen Webserver laufen. Im Repo-Ordner „python -m http.server“ starten und http://localhost:8000 öffnen."
    : `Die Daten konnten nicht geladen werden (${err.message}). Bitte die Seite neu laden.`;
  throw err;
}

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
const kreisIndex = new Map(kreisIds.map((k, i) => [k, i]));
// "München" gibt es als Stadt und als Landkreis: Landkreise mit doppeltem Namen bekommen einen Zusatz
{
  const n = d3.rollup(kreise, (v) => v.length, (f) => f.properties.GEN);
  kreise.forEach((f) => {
    const p = f.properties;
    p.NAME = n.get(p.GEN) > 1 && !/Stadt/.test(p.BEZ) ? `${p.GEN} (Lkr.)` : p.GEN;
  });
}
const model = new FanModel(clubs, gemRaw, kreisIds);
let shares = model.run(state.params);
const C = clubs.length;

// Farben einmalig zuordnen: Nachbarn sind Vereine, deren Gebiete bei den Startwerten
// aneinandergrenzen oder deren Stadien nah beieinander liegen. Unabhängig von den Reglern,
// damit ein Verein beim Spielen seine Farbe behält.
model.size(DEFAULTS.m).forEach((s, i) => (clubs[i].groesse = s));
{
  const dom = kreisIds.map((_, k) => d3.maxIndex(shares.subarray(k * C, k * C + C)));
  const pairs = new Set();
  topojson.neighbors(topo.objects.kreise.geometries)
    .forEach((ns, k) => ns.forEach((n) => { if (dom[k] !== dom[n]) pairs.add(dom[k] * C + dom[n]); }));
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
let zoomK = 1;

const placeStadien = () => gStadien.selectAll("g").attr("transform", (c) => `translate(${projection([c.lon, c.lat])}) scale(${1 / zoomK})`);
function layout() {
  const { width, height } = svg.node().getBoundingClientRect();
  projection.fitExtent([[12, 12], [width - 12, height - 12]], { type: "FeatureCollection", features: kreise });
  gKreise.selectAll("path").attr("d", path);
  gLand.selectAll("path").attr("d", path);
  placeStadien();
}

gKreise.selectAll("path").data(kreise).join("path")
  .attr("class", "kreis")
  .on("mouseenter", function () { if (!this.classList.contains("selected")) d3.select(this).raise(); })
  .on("mousemove", (ev, f) => showTooltip(ev, f))
  .on("mouseleave", hideTooltip)
  .on("click", (ev, f) => select(f.properties.AGS, true));

gLand.append("path").attr("class", "land")
  .datum(topojson.mesh(topo, topo.objects.kreise, (a, b) => a.properties.LKZ !== b.properties.LKZ));

const st = gStadien.selectAll("g").data(clubs).join("g");
st.append("circle").attr("class", "stadion-hit").attr("r", 8);
st.append("circle").attr("class", "stadion").attr("r", 2.6);
st.on("mousemove", (ev, c) => showClubTooltip(ev, c)).on("mouseleave", hideTooltip)
  .on("click", (ev, c) => { state.focus = c.id; setMode("fokus"); });

const zoom = d3.zoom().scaleExtent([1, 12]).on("zoom", (ev) => {
  zoomK = ev.transform.k;
  g.attr("transform", ev.transform);
  placeStadien();
});
svg.call(zoom);
d3.select("#zoom-reset").on("click", () => svg.transition().duration(400).call(zoom.transform, d3.zoomIdentity));
d3.select("#toggle-stadien").on("change", (ev) => gStadien.style("display", ev.target.checked ? null : "none"));
new ResizeObserver(layout).observe(svg.node());

function select(ags, fromMap = false) {
  state.selected = ags || null;
  document.getElementById("kreis-select").value = state.selected ?? "";
  renderSelection();
  renderDetail();
  // Auf dem Handy liegt die Detailansicht unter der Karte: dorthin scrollen
  if (fromMap && matchMedia("(max-width: 960px)").matches) {
    document.getElementById("detail-card").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
}

// ---------- Berechnung & Einfärbung ----------
function kreisTop(ki, n = 3) {
  const row = shares.subarray(ki * C, ki * C + C);
  return [...row.keys()].sort((a, b) => row[b] - row[a]).slice(0, n).map((i) => ({ club: clubs[i], share: row[i] }));
}

let focusMax = 1;
function fillFor(ki, T) {
  const row = shares.subarray(ki * C, ki * C + C);
  if (state.mode === "dominanz") {
    const [a, b] = kreisTop(ki, 2);
    // Vorsprung von 20 Prozentpunkten oder mehr = volle Farbe
    const t = Math.min(1, (a.share - b.share) / 0.2);
    return mix(T.neutral, a.club.farbeKarte, 0.3 + 0.7 * t);
  }
  if (state.mode === "fokus") {
    const v = row[clubIdx.get(state.focus)] / focusMax;
    return mix(T.light, clubs[clubIdx.get(state.focus)].farbeKarte, Math.pow(v, 0.8));
  }
  const A = clubs[clubIdx.get(state.duelA)], B = clubs[clubIdx.get(state.duelB)];
  const a = row[clubIdx.get(A.id)], b = row[clubIdx.get(B.id)];
  // 80:20 oder deutlicher = volle Farbe; blass, wo beide Vereine zusammen unter 15 % liegen
  const v = a / (a + b);
  const t = Math.min(1, (Math.abs(v - 0.5) * 2) / 0.6);
  const base = mix(T.mid, v >= 0.5 ? A.farbeKarte : B.farbeKarte, t);
  return mix(T.light, base, 0.2 + 0.8 * Math.min(1, (a + b) / 0.15));
}

function renderMap() {
  if (state.mode === "fokus") {
    const c = clubIdx.get(state.focus);
    focusMax = d3.max(kreisIds, (_, k) => shares[k * C + c]);
  }
  const T = theme();
  gKreise.selectAll("path").attr("fill", (f, i) => fillFor(i, T));
  renderSelection();
}
function renderSelection() {
  gKreise.selectAll("path").classed("selected", (f) => f.properties.AGS === state.selected);
  gKreise.selectAll("path.selected").raise();
}

// ---------- Tooltip ----------
const tip = d3.select("#tooltip");
function placeTip(ev) {
  const box = document.querySelector(".mapbox").getBoundingClientRect();
  let x = ev.clientX - box.left + 14, y = ev.clientY - box.top + 14;
  if (x + 230 > box.width) x -= 250;
  if (y + 120 > box.height) y -= 130;
  tip.style("left", Math.max(4, x) + "px").style("top", Math.max(4, y) + "px").attr("hidden", null);
}
const swatchRow = (club, value) =>
  `<div class="row"><span class="sw" style="background:${club.farbeKarte}"></span><span>${esc(club.kurz)}</span><span class="num">${value}</span></div>`;
function showTooltip(ev, f) {
  const rows = kreisTop(kreisIndex.get(f.properties.AGS), 3).map((r) => swatchRow(r.club, pct(r.share))).join("");
  tip.html(`<div class="t-name">${esc(f.properties.NAME)} <span class="muted">· ${esc(f.properties.BEZ)}</span></div>${rows}`);
  placeTip(ev);
}
function showClubTooltip(ev, c) {
  tip.html(`<div class="t-name">${esc(c.name)}</div><div class="muted">${esc(c.stadion)} · ${esc(c.liga)}</div>
    <div class="muted">Schnitt ${fmt(c.zuschauer)} · ${c.mitglieder ? fmt(c.mitglieder) + " Mitglieder" : "Mitglieder k. A."}</div>`);
  placeTip(ev);
}
function hideTooltip() { tip.attr("hidden", true); }

// ---------- Kopf: Befund als Überschrift ----------
function dominanceCounts() {
  const count = new Map();
  kreisIds.forEach((_, k) => { const c = kreisTop(k, 1)[0].club; count.set(c, (count.get(c) || 0) + 1); });
  return [...count].sort((a, b) => b[1] - a[1]);
}
function renderHead(list, checks) {
  const [lead, n] = list[0];
  document.getElementById("headline").textContent = `${lead.name} führt in ${n} von ${kreisIds.length} Landkreisen`;
  const second = list[1];
  document.getElementById("figures").innerHTML = [
    `<li><b>${list.length}</b>von ${C} Vereinen mit eigenem Gebiet</li>`,
    `<li><b>${second[1]}</b>Kreise für Platz 2: ${esc(second[0].kurz)}</li>`,
    `<li><b>${checks.filter((r) => r.ok).length}/${checks.length}</b>Grenzfälle getroffen</li>`,
  ].join("");
}

// ---------- Seitenleiste ----------
function clubOptions(sel) {
  return [...clubs].sort((a, b) => a.kurz.localeCompare(b.kurz, "de"))
    .map((c) => `<option value="${esc(c.id)}" ${c.id === sel ? "selected" : ""}>${esc(c.kurz)}</option>`).join("");
}

function renderModeControls() {
  const el = d3.select("#mode-controls");
  if (state.mode === "dominanz") {
    el.html(`<span class="muted">Jeder Landkreis in der Farbe des Vereins mit den meisten Fans. Klick zeigt alle Anteile.</span>`);
  } else if (state.mode === "fokus") {
    el.html(`<label for="sel-focus">Verein</label> <select id="sel-focus">${clubOptions(state.focus)}</select>
      <span class="muted">Anteil dieses Vereins in jedem Landkreis</span>`);
    el.select("#sel-focus").on("change", (ev) => { state.focus = ev.target.value; renderAll(); });
  } else {
    el.html(`<label for="sel-a" class="sr-only">Verein A</label><select id="sel-a">${clubOptions(state.duelA)}</select>
      <span>gegen</span>
      <label for="sel-b" class="sr-only">Verein B</label><select id="sel-b">${clubOptions(state.duelB)}</select>`);
    el.select("#sel-a").on("change", (ev) => { state.duelA = ev.target.value; renderAll(); });
    el.select("#sel-b").on("change", (ev) => { state.duelB = ev.target.value; renderAll(); });
  }
}

function renderLegend(list) {
  const el = d3.select("#legend");
  const T = theme();
  if (state.mode === "dominanz") {
    d3.select("#legend-title").text("Vereine nach Landkreisen");
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${mix(T.neutral, T.ramp, 0.3)}, ${T.ramp})"></div>
      <div class="ramp-labels"><span>knapp vorn</span><span>20 Punkte Vorsprung</span></div>
      <p class="muted small">Klick auf einen Verein zeigt sein ganzes Einzugsgebiet.</p>
      <div class="legend-list">${list.map(([c, n]) => `<button type="button" class="row" data-id="${esc(c.id)}"><span class="sw" style="background:${c.farbeKarte}"></span><span>${esc(c.name)}</span><span class="num">${n}</span></button>`).join("")}</div>`);
    el.selectAll("button.row").on("click", function () { state.focus = this.dataset.id; setMode("fokus"); });
  } else if (state.mode === "fokus") {
    const c = clubs[clubIdx.get(state.focus)];
    d3.select("#legend-title").text(c.name);
    const top = kreisIds.map((k, i) => ({ i, v: shares[i * C + clubIdx.get(c.id)] })).sort((a, b) => b.v - a.v).slice(0, 8);
    const nat = model.regionShare(shares, [""])[clubIdx.get(c.id)];
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${T.light}, ${c.farbeKarte})"></div>
      <div class="ramp-labels"><span>0 %</span><span>${pct(focusMax, 0)}</span></div>
      <p class="muted small">Bundesweit geschätzt ${pct(nat)} aller Fans · ${esc(c.liga)} · ${esc(c.stadion)}</p>
      <p class="small" style="margin:8px 0 2px">Stärkste Landkreise</p>
      <div class="legend-list">${top.map((t) => `<button type="button" class="row" data-ags="${esc(kreisIds[t.i])}"><span></span><span>${esc(kreise[t.i].properties.NAME)}</span><span class="num">${pct(t.v)}</span></button>`).join("")}</div>`);
    el.selectAll("button.row").on("click", function () { select(this.dataset.ags); });
  } else {
    const A = clubs[clubIdx.get(state.duelA)], B = clubs[clubIdx.get(state.duelB)];
    d3.select("#legend-title").text(`${A.kurz} gegen ${B.kurz}`);
    let wa = 0, wb = 0;
    kreisIds.forEach((_, k) => (shares[k * C + clubIdx.get(A.id)] >= shares[k * C + clubIdx.get(B.id)] ? wa++ : wb++));
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${B.farbeKarte}, ${T.mid}, ${A.farbeKarte})"></div>
      <div class="ramp-labels"><span>${esc(B.kurz)} vorn</span><span>50:50</span><span>${esc(A.kurz)} vorn</span></div>
      ${swatchRow(A, wa + " Kreise")}${swatchRow(B, wb + " Kreise")}
      <p class="muted small">Kräftig = mindestens 80:20 für einen Verein. Blass = beide zusammen unter 15 % der Fans.</p>`);
  }
}

function renderDetail() {
  const el = document.getElementById("detail");
  if (!state.selected) {
    el.innerHTML = `<p class="muted small">Zeigt die geschätzten Anteile aller Vereine in einem Landkreis.</p>`;
    return;
  }
  const ki = kreisIndex.get(state.selected);
  const p = kreise[ki].properties;
  const rows = kreisTop(ki, 8);
  const max = rows[0].share;
  const rest = 1 - d3.sum(rows, (r) => r.share);
  el.innerHTML = `<div class="detail-head"><strong>${esc(p.NAME)}</strong><span class="muted small">${esc(p.BEZ)} · ${fmt(p.EWZ)} Einw.</span></div>
    ${rows.map((r) => `<div class="bar-row"><span class="name">${esc(r.club.kurz)}</span>
      <div><div class="bar" style="width:${(100 * r.share) / max}%;background:${r.club.farbeKarte}"></div></div>
      <span class="num">${pct(r.share)}</span></div>`).join("")}
    <div class="bar-row"><span class="name muted">Übrige ${C - 8}</span><span></span><span class="num">${pct(rest)}</span></div>`;
}

function initKreisSelect() {
  const sel = document.getElementById("kreis-select");
  const opts = kreise.map((f) => f.properties).sort((a, b) => a.NAME.localeCompare(b.NAME, "de"))
    .map((p) => `<option value="${esc(p.AGS)}">${esc(p.NAME)}${/Stadt/.test(p.BEZ) ? "" : " (" + esc(p.BEZ) + ")"}</option>`);
  sel.insertAdjacentHTML("beforeend", opts.join(""));
  sel.addEventListener("change", () => select(sel.value));
}

function renderSliders() {
  const el = d3.select("#sliders");
  el.selectAll(".slider").data(SLIDERS).join((enter) => {
    const s = enter.append("div").attr("class", "slider");
    const l = s.append("label").attr("for", (d) => `p-${d.key}`);
    l.append("span").text((d) => d.label);
    l.append("span").attr("class", "num val");
    s.append("input").attr("type", "range").attr("id", (d) => `p-${d.key}`)
      .attr("min", (d) => d.min).attr("max", (d) => d.max).attr("step", (d) => d.step)
      .attr("aria-describedby", (d) => `h-${d.key}`)
      .on("input", (ev, d) => { state.params[d.key] = +ev.target.value; schedule(); });
    s.append("div").attr("class", "help").attr("id", (d) => `h-${d.key}`).text((d) => d.help);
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
  document.getElementById("checks").innerHTML = res.map((r) => `<li><span class="${r.ok ? "ok" : "fail"}" aria-label="${r.ok ? "getroffen" : "verfehlt"}">${r.ok ? "✓" : "✗"}</span>
    <div>${esc(r.name)} <span class="muted small">(${r.typ === "dominant" ? "erwartet " + r.erwartet.map((e) => esc(clubs[clubIdx.get(e)].kurz)).join(" vor ") : "umkämpft"})</span>
    <div class="top">${r.top.map((t) => `${esc(t.club.kurz)} ${pct(t.share, 0)}`).join(" · ")}</div></div></li>`).join("");
  return res;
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
  const list = dominanceCounts();
  renderModeControls();
  renderMap();
  renderLegend(list);
  renderDetail();
  renderHead(list, renderChecks());
}

// Farbschema-Wechsel (System oder data-theme) färbt die Karte neu ein
darkQuery.addEventListener("change", renderAll);
new MutationObserver(renderAll).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

initKreisSelect();
layout();
renderSliders();
renderAll();
loader.hidden = true;
