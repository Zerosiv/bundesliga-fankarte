// Farben: OKLab-Abstände, Mischen und Entzerrung ähnlicher Vereinsfarben.

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToRgb(hex) {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
}
export function rgbToHex(rgb) {
  return "#" + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
}
export function hexToOklab(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
export function oklabToHex([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return rgbToHex([
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(toSrgb));
}
// Abstand in OKLab ×100 (wie im Palette-Validator): ab ~15 für normales Sehen gut unterscheidbar.
export function deltaE(h1, h2) {
  const a = hexToOklab(h1), b = hexToOklab(h2);
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
export function mix(h1, h2, t) {
  const a = hexToOklab(h1), b = hexToOklab(h2);
  return oklabToHex(a.map((v, i) => v + (b[i] - v) * t));
}
function shiftL(hex, d) {
  const [L, a, b] = hexToOklab(hex);
  return oklabToHex([Math.min(0.92, Math.max(0.25, L + d)), a, b]);
}

function rotateHue(hex, deg) {
  const [L, a, b] = hexToOklab(hex);
  const r = (deg * Math.PI) / 180;
  return oklabToHex([L, a * Math.cos(r) - b * Math.sin(r), a * Math.sin(r) + b * Math.cos(r)]);
}
const chroma = (hex) => { const [, a, b] = hexToOklab(hex); return Math.hypot(a, b); };

// Vereine, deren Gebiete auf der Karte aneinandergrenzen (isNeighbor), sollen sich farblich
// unterscheiden (OKLab-Abstand >= minDelta). Größere Vereine behalten ihre Farbe, kleinere
// weichen aus: Zweitfarbe, dann leicht gedrehter Farbton, dann hellere/dunklere Varianten.
// Die Zuordnung passiert einmal beim Laden, damit jeder Verein seine Farbe behält.
export function assignColors(clubs, isNeighbor, { minDelta = 15 } = {}) {
  const order = [...clubs.keys()].sort((a, b) => clubs[b].groesse - clubs[a].groesse);
  const color = new Array(clubs.length);
  const nearWhite = (h) => hexToOklab(h)[0] > 0.9 && chroma(h) < 0.05;
  const nearBlack = (h) => hexToOklab(h)[0] < 0.3;
  for (const i of order) {
    const c = clubs[i];
    const near = order.filter((j) => color[j] && isNeighbor(i, j));
    const base = [c.farbe1, c.farbe2].filter((h) => !nearWhite(h));
    const colorful = base.filter((h) => !nearBlack(h));
    // Schwarz verblasst auf der Karte zu Grau und sieht dann wie "umkämpft" aus,
    // deshalb nur als letzte Option.
    const cands = [...colorful];
    for (const h of colorful) cands.push(shiftL(h, -0.18), rotateHue(h, 20), rotateHue(h, -20), shiftL(h, -0.26));
    for (const h of colorful) cands.push(rotateHue(shiftL(h, -0.12), 30), rotateHue(shiftL(h, -0.12), -30), shiftL(h, 0.12));
    for (const h of colorful) cands.push(rotateHue(h, 50), rotateHue(h, -50));
    cands.push(...base.filter(nearBlack));
    const score = (h) => (near.length ? Math.min(...near.map((j) => deltaE(h, color[j]))) : 100);
    const first = cands.find((h) => score(h) >= minDelta);
    color[i] = first ?? cands.reduce((best, h) => (score(h) > score(best) ? h : best), cands[0]);
    c.farbeKarte = color[i];
  }
  return color;
}
