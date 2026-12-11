import { DEFAULTS, FanModel, haversine } from "./model.js";
import { assignColors, hexToOklab, mix } from "./colors.js";

// ---------- Helfer ----------
const pct = (v, d = 1) => (100 * v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
const fmt = (v) => Math.round(v).toLocaleString("de-DE");
// Alle Werte aus Dateien gehen als Text in HTML-Strings, nie als Markup
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// Neutraltöne der Karte je Farbschema (CSS-Variablen mit light-dark() sind in JS nicht auflösbar)
const THEMES = {
  light: { light: "#f3f2ee" },
  dark: { light: "#232421" },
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
  { key: "n0", label: "Gewicht des Modells gegen die Umfrage", min: 0, max: 300, step: 10, umfrage: true, help: "Das Modell zählt in jedem Kreis wie so viele Stimmen. 0 = nur die Umfrage, wo es Stimmen gibt." },
  { key: "gamma", label: "Konzentration des Grundanteils", min: 0.5, max: 4, step: 0.1, help: "Hoch = der Grundanteil geht fast nur an die größten Vereine." },
];

const START = { ...DEFAULTS, n0: 50 };
const state = { mode: "dominanz", params: { ...START }, selected: null, place: null, focus: "bayern", duelA: "bvb", duelB: "schalke" };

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
const C = clubs.length;
// Umfrage (Stufe 5): Stimmen je Kreis und Verein. Fehlt der Dienst (statisches Hosting), bleibt votes null.
const API = "api/";
let votes = null; // { counts: Float64Array K×C, n: Float64Array K, total }
function compute() {
  const s = model.run(state.params);
  if (!votes) return s;
  // Je Kreis: Modell als Startwert mit dem Gewicht von n0 Stimmen, jede echte Stimme verschiebt ihn.
  // "Anderer Verein" zählt in n mit, gehört aber keinem der 59: deren Anteile sinken dann gemeinsam.
  const n0 = state.params.n0;
  for (let k = 0; k < kreisIds.length; k++) {
    const n = votes.n[k];
    if (!n || n0 + n === 0) continue;
    for (let c = 0; c < C; c++) s[k * C + c] = (n0 * s[k * C + c] + votes.counts[k * C + c]) / (n0 + n);
  }
  return s;
}
let shares = compute();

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
  const prominent = new Set(dom);
  assignColors(clubs, isNeighbor, { isProminent: (i) => prominent.has(i) });
}

// ---------- Karte ----------
const svg = d3.select("#map");
const g = svg.append("g");
const gKreise = g.append("g");
const gRegion = g.append("path").attr("class", "region");
const gLand = g.append("g");
const gStadien = g.append("g");
const gBadges = g.append("g").attr("class", "badges");
const gPin = g.append("g").attr("class", "pin").style("display", "none");
const projection = d3.geoMercator();
const path = d3.geoPath(projection);
let zoomK = 1;

const placeStadien = () => {
  gStadien.selectAll("g").attr("transform", (c) => `translate(${projection([c.lon, c.lat])}) scale(${1 / zoomK})`);
  if (state.place != null) {
    const pg = model.gem[state.place];
    gPin.attr("transform", `translate(${projection([pg.lon, pg.lat])}) scale(${1 / zoomK})`);
  }
  placeBadges();
};
function layout() {
  const { width, height } = svg.node().getBoundingClientRect();
  projection.fitExtent([[12, 12], [width - 12, height - 12]], { type: "FeatureCollection", features: kreise });
  gKreise.selectAll("path").attr("d", path);
  gLand.selectAll("path").attr("d", path);
  gRegion.attr("d", path);
  kreisCen = kreise.map((f) => path.centroid(f));
  kreisArea = kreise.map((f) => path.area(f));
  regions.forEach((r) => { r.area = d3.sum(r.kreise, (k) => kreisArea[k]); r.xy = kreisCen[r.anchor]; });
  placeStadien();
}

// ---------- Vereinsgebiete (Ansicht Dominanz) ----------
// Benachbarte Kreise mit demselben führenden Verein bilden ein Gebiet: eine Umrandung und ein Abzeichen
// mit dem Kurznamen. Das Abzeichen sitzt im Kreis, der der Mitte des Gebiets am nächsten liegt.
const geoms = topo.objects.kreise.geometries;
const geomIndex = new Map(geoms.map((gm, i) => [gm, i]));
const kreisNbrs = topojson.neighbors(geoms);
let regions = [], kreisCen = [], kreisArea = [];
const BADGE_H = 20, MIN_AREA = 800; // Abzeichen erst, wenn das Gebiet auf dem Bildschirm groß genug ist
const textOn = (hex) => (hexToOklab(hex)[0] > 0.68 ? "#141414" : "#ffffff");

function buildRegions() {
  const dom = kreisIds.map((_, k) => d3.maxIndex(shares.subarray(k * C, k * C + C)));
  gRegion.datum(topojson.mesh(topo, topo.objects.kreise, (a, b) => a === b || dom[geomIndex.get(a)] !== dom[geomIndex.get(b)]))
    .attr("d", path);
  const seen = new Uint8Array(kreise.length);
  regions = [];
  for (let s = 0; s < kreise.length; s++) {
    if (seen[s]) continue;
    const c = dom[s], comp = [], queue = [s];
    seen[s] = 1;
    while (queue.length) {
      const k = queue.pop();
      comp.push(k);
      for (const n of kreisNbrs[k]) if (!seen[n] && dom[n] === c) { seen[n] = 1; queue.push(n); }
    }
    // Flächengewichtete Mitte der Kreismittelpunkte, dann der nächstgelegene Kreis (bleibt sicher im Gebiet)
    const cen = comp.map((k) => [kreisCen[k], kreisArea[k]]);
    const A = d3.sum(cen, (d) => d[1]) || 1;
    const mx = d3.sum(cen, (d) => d[0][0] * d[1]) / A, my = d3.sum(cen, (d) => d[0][1] * d[1]) / A;
    const anchor = comp[d3.minIndex(cen, (d) => (d[0][0] - mx) ** 2 + (d[0][1] - my) ** 2)];
    regions.push({ club: clubs[c], kreise: comp, anchor, area: d3.sum(comp, (k) => kreisArea[k]), xy: kreisCen[anchor] });
  }
  regions.sort((a, b) => b.area - a.area);
  const b = gBadges.selectAll("g").data(regions).join((enter) => {
    const e = enter.append("g");
    e.append("rect").attr("rx", 5).attr("height", BADGE_H).attr("y", -BADGE_H / 2);
    e.append("text").attr("dy", "0.35em").attr("text-anchor", "middle");
    return e;
  });
  b.select("text").text((r) => r.club.kurz).attr("fill", (r) => textOn(r.club.farbeKarte));
  b.select("rect").attr("fill", (r) => r.club.farbeKarte).attr("width", (r) => (r.w = 12 + 7.2 * r.club.kurz.length)).attr("x", (r) => -r.w / 2);
  placeBadges();
}
function placeBadges() {
  if (state.mode !== "dominanz") return;
  // Größte Gebiete zuerst; ein Abzeichen, das ein schon gesetztes überdecken würde, bleibt weg
  const boxes = [];
  gBadges.selectAll("g").each(function (r) {
    const x = r.xy[0] * zoomK, y = r.xy[1] * zoomK, w = r.w + 6, h = BADGE_H + 4;
    const show = r.area * zoomK * zoomK >= MIN_AREA && !boxes.some((o) => Math.abs(o.x - x) < (o.w + w) / 2 && Math.abs(o.y - y) < (o.h + h) / 2);
    if (show) boxes.push({ x, y, w, h });
    d3.select(this).attr("display", show ? null : "none").attr("transform", `translate(${r.xy}) scale(${1 / zoomK})`);
  });
}

gKreise.selectAll("path").data(kreise).join("path")
  .attr("class", "kreis")
  .on("mouseenter", function () { if (!this.classList.contains("selected")) d3.select(this).raise(); })
  .on("mousemove", (ev, f) => showTooltip(ev, f))
  .on("mouseleave", hideTooltip)
  .on("click", (ev, f) => select(f.properties.AGS, { fromMap: true }));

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

gPin.append("path").attr("d", "M0,0 C-2,-6 -8,-9 -8,-15 A8,8 0 1 1 8,-15 C8,-9 2,-6 0,0 Z");
gPin.append("circle").attr("cy", -15).attr("r", 3);

// Auswahl eines Landkreises, optional mit Gemeinde (place = Index in model.gem)
function select(ags, { fromMap = false, place = null, zoomTo = false } = {}) {
  state.selected = ags || null;
  state.place = place;
  if (fromMap) document.getElementById("place-search").value = "";
  gPin.style("display", place == null ? "none" : null);
  placeStadien();
  renderSelection();
  renderDetail();
  const hash = place != null ? `#ort=${model.gem[place].AGS}` : ags ? `#kreis=${ags}` : "";
  history.replaceState(null, "", hash || location.pathname + location.search);
  if (zoomTo && ags) zoomToKreis(kreisIndex.get(ags));
  // Auf dem Handy liegt die Detailansicht unter der Karte: dorthin scrollen
  if (fromMap && matchMedia("(max-width: 960px)").matches) {
    document.getElementById("detail-card").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
}
function zoomToKreis(ki) {
  const { width, height } = svg.node().getBoundingClientRect();
  const [[x0, y0], [x1, y1]] = path.bounds(kreise[ki]);
  const k = Math.min(6, 0.35 / Math.max((x1 - x0) / width, (y1 - y0) / height));
  const t = d3.zoomIdentity.translate(width / 2, height / 2).scale(Math.max(1, k)).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  (reduce ? svg : svg.transition().duration(600)).call(zoom.transform, t);
}

// ---------- Berechnung & Einfärbung ----------
function kreisTop(ki, n = 3) {
  const row = shares.subarray(ki * C, ki * C + C);
  return [...row.keys()].sort((a, b) => row[b] - row[a]).slice(0, n).map((i) => ({ club: clubs[i], share: row[i] }));
}

let focusMax = 1;
function fillFor(ki, T) {
  const row = shares.subarray(ki * C, ki * C + C);
  // Dominanz: flache Vereinsfarbe, ohne Abstufung
  if (state.mode === "dominanz") return kreisTop(ki, 1)[0].club.farbeKarte;
  if (state.mode === "fokus") {
    const v = row[clubIdx.get(state.focus)] / focusMax;
    return mix(T.light, clubs[clubIdx.get(state.focus)].farbeKarte, Math.pow(v, 0.8));
  }
  const A = clubs[clubIdx.get(state.duelA)], B = clubs[clubIdx.get(state.duelB)];
  const a = row[clubIdx.get(A.id)], b = row[clubIdx.get(B.id)];
  // Helle Mitte: 80:20 oder deutlicher = volle Farbe; knapp oder beide zusammen unter 15 % = blass
  const v = a / (a + b);
  const t = Math.min(1, (Math.abs(v - 0.5) * 2) / 0.6);
  const r = Math.min(1, (a + b) / 0.15);
  return mix(T.light, v >= 0.5 ? A.farbeKarte : B.farbeKarte, 0.08 + 0.92 * t * (0.15 + 0.85 * r * r));
}

function renderMap() {
  if (state.mode === "fokus") {
    const c = clubIdx.get(state.focus);
    focusMax = d3.max(kreisIds, (_, k) => shares[k * C + c]);
  }
  const T = theme();
  gKreise.selectAll("path").attr("fill", (f, i) => fillFor(i, T));
  const dominanz = state.mode === "dominanz";
  svg.classed("dominanz", dominanz);
  if (dominanz) buildRegions();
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
    votes?.total ? `<li><b>${fmt(votes.total)}</b>Stimmen in der Umfrage</li>` : "",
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
    el.html(`<span class="muted">Gebiete der Vereine mit den meisten Fans. Hineinzoomen zeigt auch kleine Gebiete.</span>`);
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
    el.html(`<p class="muted small">Jede Fläche gehört dem Verein mit den meisten geschätzten Fans. Wie knapp es ist, zeigt ein Klick auf den Kreis. Klick auf einen Verein zeigt sein ganzes Einzugsgebiet.</p>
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
    el.html(`<div class="ramp" style="background:linear-gradient(90deg, ${B.farbeKarte}, ${T.light}, ${A.farbeKarte})"></div>
      <div class="ramp-labels"><span>${esc(B.kurz)} vorn</span><span>50:50</span><span>${esc(A.kurz)} vorn</span></div>
      ${swatchRow(A, wa + " Kreise")}${swatchRow(B, wb + " Kreise")}
      <p class="muted small">Kräftig = mindestens 80:20 für einen Verein. Blass = knappes Rennen oder beide zusammen unter 15 % der Fans.</p>`);
  }
}

const shareRows = (row, n) => {
  const order = [...row.keys()].sort((a, b) => row[b] - row[a]);
  const top = order.slice(0, n), max = row[top[0]];
  const rest = 1 - d3.sum(top, (i) => row[i]);
  return top.map((i) => `<div class="bar-row"><span class="name">${esc(clubs[i].kurz)}</span>
      <div><div class="bar" style="width:${(100 * row[i]) / max}%;background:${clubs[i].farbeKarte}"></div></div>
      <span class="num">${pct(row[i])}</span></div>`).join("") +
    `<div class="bar-row"><span class="name muted">Übrige ${C - n}</span><span></span><span class="num">${pct(rest)}</span></div>`;
};
const gemCount = d3.rollup(model.gem, (v) => v.length, (g) => g.KRS);

function renderDetail() {
  const el = document.getElementById("detail");
  if (!state.selected) {
    el.innerHTML = `<p class="muted small">Tippe einen Ort, eine Postleitzahl oder einen Landkreis ein, oder klicke in die Karte.</p>`;
    return;
  }
  const ki = kreisIndex.get(state.selected);
  const p = kreise[ki].properties;
  const kreisRow = shares.subarray(ki * C, ki * C + C);
  const nv = votes ? votes.n[ki] : 0;
  const voteNote = votes ? `<p class="muted small vote-note">${nv ? `Umfrage: ${fmt(nv)} ${nv === 1 ? "Stimme" : "Stimmen"} aus diesem Kreis, eingerechnet.` : "Aus diesem Kreis gibt es noch keine Stimmen."}</p>` : "";
  const kreisBlock = (small) => `<div class="detail-head${small ? " sub" : ""}"><strong>${esc(p.NAME)}</strong><span class="muted small">${esc(p.BEZ)} · ${fmt(p.EWZ)} Einw.</span></div>${shareRows(kreisRow, small ? 5 : 8)}${voteNote}`;
  if (state.place == null || gemCount.get(p.AGS) === 1) {
    el.innerHTML = kreisBlock(false);
    return;
  }
  const gm = model.gem[state.place];
  el.innerHTML = `<div class="detail-head"><strong>${esc(gm.GEN)}</strong><span class="muted small">Gemeinde · ${fmt(gm.EWZ)} Einw.</span></div>
    ${shareRows(blendPlace(model.placeShares(state.place, state.params), ki), 8)}
    <p class="muted small" style="margin:14px 0 0">Zum Vergleich der ganze Kreis:</p>${kreisBlock(true)}`;
}

// Gemeinde-Anteile bekommen die Stimmen ihres Kreises genauso eingerechnet wie der Kreis selbst
function blendPlace(row, ki) {
  const n = votes ? votes.n[ki] : 0, n0 = state.params.n0;
  if (!n) return row;
  return row.map((v, c) => (n0 * v + votes.counts[ki * C + c]) / (n0 + n));
}

// ---------- Ortssuche: Gemeinden, Landkreise, Postleitzahlen ----------
const fold = (s) => s.toLowerCase().replace(/ä|ae/g, "a").replace(/ö|oe/g, "o").replace(/ü|ue/g, "u").replace(/ß/g, "ss")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const kreisName = (krs) => kreise[kreisIndex.get(krs)].properties.NAME;
const searchIndex = [
  ...model.gem.map((gm, gi) => ({ key: fold(gm.GEN), name: gm.GEN, sub: gemCount.get(gm.KRS) === 1 ? "Kreisfreie Stadt" : kreisName(gm.KRS), ewz: gm.EWZ, ags: gm.KRS, place: gi })),
  // Kreisfreie Städte stehen schon als Gemeinde drin
  ...kreise.map((f) => f.properties).filter((p) => gemCount.get(p.AGS) > 1)
    // Kreise ranken wie eine Gemeinde mit einem Zehntel ihrer Einwohner, sonst verdrängen sie gleichnamige Orte
    .map((p) => ({ key: fold(p.GEN), name: p.NAME, sub: p.BEZ, ewz: p.EWZ / 10, ags: p.AGS, place: null })),
];
const gemByAgs = new Map(model.gem.map((gm, gi) => [gm.AGS, gi]));
let plzIndex = null, plzLoading = null;
function loadPlz() {
  plzLoading ??= fetch("data/plz.csv").then((r) => r.text()).then((txt) => {
    plzIndex = [];
    for (const r of d3.csvParse(txt)) {
      const gi = gemByAgs.get(r.AGS);
      if (gi != null) plzIndex.push({ plz: r.PLZ, gi });
    }
    runSearch();
  }).catch(() => { plzLoading = null; });
  return plzLoading;
}

const input = document.getElementById("place-search");
const list = document.getElementById("place-results");
let hits = [], active = -1;

function findPlaces(q) {
  if (/^\d{1,5}$/.test(q)) {
    if (!plzIndex) { loadPlz(); return null; }
    return plzIndex.filter((e) => e.plz.startsWith(q)).slice(0, 8).map((e) => {
      const gm = model.gem[e.gi];
      return { name: `${e.plz} ${gm.GEN}`, sub: kreisName(gm.KRS), ags: gm.KRS, place: e.gi };
    });
  }
  const f = fold(q);
  if (f.length < 2) return [];
  const rank = (e) => (e.key === f ? 0 : e.key.startsWith(f) ? 1 : e.key.includes(" " + f) ? 2 : e.key.includes(f) ? 3 : 9);
  return searchIndex.map((e) => [rank(e), e]).filter(([r]) => r < 9)
    .sort((a, b) => a[0] - b[0] || b[1].ewz - a[1].ewz).slice(0, 8).map(([, e]) => e);
}
function runSearch() {
  const q = input.value.trim();
  const found = q ? findPlaces(q) : [];
  hits = found ?? [];
  active = hits.length ? 0 : -1;
  if (found === null) list.innerHTML = `<li class="note">Lade Postleitzahlen …</li>`;
  else if (q && !hits.length) list.innerHTML = `<li class="note">Kein Treffer</li>`;
  else list.innerHTML = hits.map((h, i) => `<li role="option" id="opt-${i}" data-i="${i}"><span>${esc(h.name)}</span><span class="muted small">${esc(h.sub)}</span></li>`).join("");
  const open = q.length > 0;
  list.hidden = !open;
  input.setAttribute("aria-expanded", String(open && hits.length > 0));
  markActive();
}
function markActive() {
  list.querySelectorAll("[role=option]").forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
  if (active >= 0) { input.setAttribute("aria-activedescendant", `opt-${active}`); list.querySelector(`#opt-${active}`)?.scrollIntoView({ block: "nearest" }); }
  else input.removeAttribute("aria-activedescendant");
}
function choose(i) {
  const h = hits[i];
  if (!h) return;
  input.value = h.name;
  closeList();
  select(h.ags, { place: h.place, zoomTo: true });
}
function closeList() { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
input.addEventListener("input", runSearch);
input.addEventListener("focus", () => { if (input.value.trim()) runSearch(); });
input.addEventListener("keydown", (ev) => {
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    if (list.hidden) runSearch();
    if (!hits.length) return;
    ev.preventDefault();
    active = (active + (ev.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
    markActive();
  } else if (ev.key === "Enter") {
    ev.preventDefault();
    choose(Math.max(0, active));
  } else if (ev.key === "Escape") {
    if (!list.hidden) { ev.preventDefault(); closeList(); }
  }
});
input.addEventListener("blur", () => setTimeout(closeList, 120));
list.addEventListener("mousedown", (ev) => ev.preventDefault());
list.addEventListener("click", (ev) => { const li = ev.target.closest("[role=option]"); if (li) choose(+li.dataset.i); });

function renderSliders() {
  const el = d3.select("#sliders");
  el.selectAll(".slider").data(SLIDERS.filter((d) => !d.umfrage || votes), (d) => d.key).join((enter) => {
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
  requestAnimationFrame(() => { pending = false; shares = compute(); renderAll(); });
}

function setMode(mode) {
  state.mode = mode;
  d3.selectAll(".modes button").attr("aria-selected", function () { return this.dataset.mode === mode; });
  renderAll();
}
d3.selectAll(".modes button").on("click", function () { setMode(this.dataset.mode); });
d3.select("#reset-params").on("click", () => { state.params = { ...START }; schedule(); });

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

// ---------- Umfrage: Stimmen laden und abgeben ----------
const voteForm = document.getElementById("vote-form");
const voteMsg = document.getElementById("vote-msg");
const voteSelect = document.getElementById("v-verein");
const shownAt = Date.now();
voteSelect.insertAdjacentHTML("beforeend", [...clubs].sort((a, b) => a.name.localeCompare(b.name, "de"))
  .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("") + `<option value="andere">Anderer Verein</option>`);

function applyVotes(data) {
  const K = kreisIds.length;
  const v = { counts: new Float64Array(K * C), n: new Float64Array(K), total: 0 };
  for (const [ags, byClub] of Object.entries(data.kreise || {})) {
    const k = kreisIndex.get(ags);
    if (k == null) continue;
    for (const [id, cnt] of Object.entries(byClub)) {
      const n = Number(cnt);
      if (!(n > 0)) continue;
      const c = clubIdx.get(id);
      if (c != null) v.counts[k * C + c] += n;
      v.n[k] += n;
      v.total += n;
    }
  }
  const first = !votes;
  votes = v;
  if (first) renderSliders();
  shares = compute();
  renderAll();
}
async function loadVotes() {
  try {
    const res = await fetch(API + "stimmen", { headers: { Accept: "application/json" } });
    if (!res.ok || !(res.headers.get("Content-Type") || "").includes("json")) throw new Error(res.status);
    applyVotes(await res.json());
    document.getElementById("vote-card").classList.remove("offline");
  } catch {
    // Kein Umfrage-Dienst (z. B. GitHub Pages oder Vorschau): Karte läuft als reines Modell
    document.getElementById("vote-card").classList.add("offline");
    voteMsg.textContent = "Die Umfrage ist in dieser Vorschau noch nicht aktiv. Die Karte zeigt das reine Modell.";
    voteForm.querySelector("button").disabled = true;
  }
}
function showThanks(saved) {
  const club = clubs[clubIdx.get(saved.verein)];
  voteMsg.textContent = `Danke! Deine Stimme${club ? " für " + club.kurz : ""} zählt für ${saved.name || "deinen Landkreis"}.`;
  voteMsg.className = "ok";
}
voteForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const plz = document.getElementById("v-plz").value.trim();
  const verein = voteSelect.value;
  voteMsg.className = "";
  if (!/^\d{5}$/.test(plz)) { voteMsg.textContent = "Bitte eine fünfstellige Postleitzahl angeben."; return document.getElementById("v-plz").focus(); }
  if (!verein) { voteMsg.textContent = "Bitte einen Verein wählen."; return voteSelect.focus(); }
  const btn = voteForm.querySelector("button");
  btn.disabled = true;
  voteMsg.textContent = "Wird gesendet …";
  try {
    const res = await fetch(API + "stimme", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plz, verein, hp: document.getElementById("v-hp").value, t: Date.now() - shownAt }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 201) {
      const saved = { verein, name: body.name, kreis: body.kreis };
      showThanks(saved);
      // Sofort sichtbar machen, ohne auf den Server-Cache zu warten
      if (body.kreis && votes && kreisIndex.has(body.kreis)) {
        const k = kreisIndex.get(body.kreis), c = clubIdx.get(verein);
        if (c != null) votes.counts[k * C + c] += 1;
        votes.n[k] += 1;
        votes.total += 1;
        shares = compute();
        renderAll();
        select(body.kreis, { zoomTo: true });
      }
      voteForm.reset();
    } else {
      voteMsg.textContent = body.fehler || "Das hat nicht geklappt. Bitte später noch einmal versuchen.";
      voteMsg.className = "fail";
    }
  } catch {
    voteMsg.textContent = "Keine Verbindung zur Umfrage. Bitte später noch einmal versuchen.";
    voteMsg.className = "fail";
  } finally {
    btn.disabled = document.getElementById("vote-card").classList.contains("offline");
  }
});

layout();
renderSliders();
renderAll();
loader.hidden = true;
loadVotes();
// Direktlink: #ort=<Gemeinde-AGS> oder #kreis=<Kreis-AGS>
{
  const [, key, val] = location.hash.match(/^#(ort|kreis)=(\d+)$/) || [];
  if (key === "ort" && gemByAgs.has(val)) {
    const gi = gemByAgs.get(val);
    input.value = model.gem[gi].GEN;
    select(model.gem[gi].KRS, { place: gi, zoomTo: true });
  } else if (key === "kreis" && kreisIndex.has(val)) select(val, { zoomTo: true });
}
