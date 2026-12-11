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

// Farbvergabe, einmal beim Laden, damit jeder Verein beim Spielen mit den Reglern seine Farbe behält.
// Größere Vereine wählen zuerst. Jeder Verein bekommt die Variante, die seiner Vereinsfarbe am
// nächsten liegt und trotzdem
//   - zu Vereinen mit angrenzendem Gebiet (isNeighbor) mindestens minDelta Abstand hat und
//   - zu allen Vereinen mit eigenem Gebiet (isProminent) mindestens minGlobal,
// damit sich auch nicht benachbarte Vereine in der Legende auseinanderhalten lassen.
// Varianten: Farbton um bis zu ±24° gedreht, heller oder dunkler. Sehr dunkle Töne sind tabu, weil sie
// beim Abblassen grau wirken und dann wie "umkämpft" aussehen. Schwarz bleibt letzte Option.
export function assignColors(clubs, isNeighbor, { minDelta = 15, minGlobal = 6, isProminent = () => true } = {}) {
  const order = [...clubs.keys()].sort((a, b) => clubs[b].groesse - clubs[a].groesse);
  const color = new Array(clubs.length);
  const nearWhite = (h) => hexToOklab(h)[0] > 0.9 && chroma(h) < 0.05;
  // Schwarz/Anthrazit, nicht aber kräftiges Dunkelblau (das wird aufgehellt verwendet)
  const nearBlack = (h) => hexToOklab(h)[0] < 0.3 && chroma(h) < 0.05;
  const variants = (h) => {
    const out = [];
    for (const dl of [0, -0.07, 0.07, -0.14, 0.12, -0.2])
      for (const dh of [0, 12, -12, 24, -24]) {
        const [L, a, b] = hexToOklab(rotateHue(h, dh));
        out.push(oklabToHex([Math.min(0.86, Math.max(0.38, L + dl)), a, b]));
      }
    return out;
  };
  for (const i of order) {
    const c = clubs[i];
    const base = [c.farbe1, c.farbe2].filter((h) => h && !nearWhite(h));
    const colorful = base.filter((h) => !nearBlack(h));
    const ref = colorful.length ? colorful : base;
    const cost = (h) => Math.min(...ref.map((b) => deltaE(h, b)));
    const cands = [...new Set(colorful.flatMap(variants))].sort((x, y) => cost(x) - cost(y));
    cands.push(...base.filter(nearBlack));
    const near = order.filter((j) => color[j] && isNeighbor(i, j));
    const glob = isProminent(i) ? order.filter((j) => color[j] && isProminent(j)) : [];
    const minTo = (h, set) => (set.length ? Math.min(...set.map((j) => deltaE(h, color[j]))) : 100);
    const fit = (h) => Math.min(minTo(h, near) / minDelta, minTo(h, glob) / minGlobal);
    const first = cands.find((h) => fit(h) >= 1);
    // Kein Kandidat erfüllt alles: bestmöglicher farbiger Kandidat, Schwarz nur ohne Alternative
    const pool = colorful.length ? cands.filter((h) => !nearBlack(h)) : cands;
    color[i] = first && !(colorful.length && nearBlack(first)) ? first : pool.reduce((best, h) => (fit(h) > fit(best) ? h : best), pool[0]);
    c.farbeKarte = color[i];
  }
  return color;
}
