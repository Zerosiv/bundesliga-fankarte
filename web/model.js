// Fan-Modell im Browser. Muss identisch zu pipeline/model.py rechnen.
//   lokal(c,g)  = S_c^alpha / (d + d0)^beta       (je Gemeinde auf 1 normiert)
//   national(c) = S_c^gamma / Σ S^gamma
//   anteil      = (1 - lam) * lokal + lam * national
//   S_c = Zuschauer^(1-m) * Mitglieder^m  (Mitglieder < 20 % der Zuschauer gelten als fehlend)
// Landkreis = nach Einwohnern gewichtetes Mittel seiner Gemeinden.

export const DEFAULTS = { alpha: 1.0, beta: 1.5, d0: 20, m: 0.5, lam: 0.15, gamma: 2.0 };
const MIN_MEMBER_RATIO = 0.2;

export function haversine(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export class FanModel {
  constructor(clubs, gemeinden, kreisIds) {
    this.clubs = clubs;
    this.C = clubs.length;
    this.gem = gemeinden.filter((g) => g.EWZ > 0);
    this.G = this.gem.length;
    this.kreisIds = kreisIds;
    const kIndex = new Map(kreisIds.map((k, i) => [k, i]));
    this.gemKreis = Int32Array.from(this.gem, (g) => kIndex.get(g.KRS));
    this.ewz = Float64Array.from(this.gem, (g) => g.EWZ);
    this.kreisEwz = new Float64Array(kreisIds.length);
    this.gem.forEach((g, i) => (this.kreisEwz[this.gemKreis[i]] += g.EWZ));
    this.dist = new Float32Array(this.G * this.C);
    for (let i = 0; i < this.G; i++) {
      const g = this.gem[i];
      for (let c = 0; c < this.C; c++) {
        this.dist[i * this.C + c] = haversine(g.lat, g.lon, clubs[c].lat, clubs[c].lon);
      }
    }
    this.z = clubs.map((c) => c.zuschauer);
    this.mem = clubs.map((c) => (c.mitglieder && c.mitglieder >= MIN_MEMBER_RATIO * c.zuschauer ? c.mitglieder : null));
    this._logDist = null;
    this._d0 = null;
  }

  size(m) {
    const s = this.z.map((z, i) => (this.mem[i] == null ? z : z ** (1 - m) * this.mem[i] ** m));
    const max = Math.max(...s);
    return s.map((x) => x / max);
  }

  // Liefert Float64Array K×C mit Anteilen je Landkreis (Zeilen summieren auf 1).
  run(p) {
    const { C, G } = this;
    if (this._d0 !== p.d0) {
      this._logDist = Float32Array.from(this.dist, (d) => Math.log(d + p.d0));
      this._d0 = p.d0;
    }
    const s = this.size(p.m);
    const logS = s.map((x) => Math.log(x));
    let natSum = 0;
    const nat = s.map((x) => { const v = x ** p.gamma; natSum += v; return v; });
    for (let c = 0; c < C; c++) nat[c] = (p.lam * nat[c]) / natSum;
    const K = this.kreisIds.length;
    const out = new Float64Array(K * C);
    const w = new Float64Array(C);
    for (let i = 0; i < G; i++) {
      let sum = 0;
      const off = i * C;
      for (let c = 0; c < C; c++) {
        const v = Math.exp(p.alpha * logS[c] - p.beta * this._logDist[off + c]);
        w[c] = v;
        sum += v;
      }
      const k = this.gemKreis[i] * C;
      const e = this.ewz[i];
      for (let c = 0; c < C; c++) out[k + c] += e * ((1 - p.lam) * (w[c] / sum) + nat[c]);
    }
    for (let k = 0; k < K; k++) {
      const e = this.kreisEwz[k];
      for (let c = 0; c < C; c++) out[k * C + c] /= e;
    }
    return out;
  }

  // Anteile aller Vereine in einer einzelnen Gemeinde (Index in this.gem).
  placeShares(gi, p) {
    const { C } = this;
    const s = this.size(p.m);
    let natSum = 0, sum = 0;
    const nat = s.map((x) => { const v = x ** p.gamma; natSum += v; return v; });
    const w = s.map((x, c) => { const v = x ** p.alpha / (this.dist[gi * C + c] + p.d0) ** p.beta; sum += v; return v; });
    return Float64Array.from(w, (v, c) => (1 - p.lam) * (v / sum) + (p.lam * nat[c]) / natSum);
  }

  // Einwohnergewichteter Anteil für eine Region aus mehreren Kreisen.
  regionShare(shares, prefixes, exclude = []) {
    const C = this.C;
    const r = new Float64Array(C);
    let total = 0;
    this.kreisIds.forEach((k, ki) => {
      if (!prefixes.some((x) => k.startsWith(x)) || exclude.includes(k)) return;
      const e = this.kreisEwz[ki];
      total += e;
      for (let c = 0; c < C; c++) r[c] += e * shares[ki * C + c];
    });
    return r.map((v) => v / total);
  }

  checkCases(shares, cases) {
    const ids = this.clubs.map((c) => c.id);
    return cases.map((f) => {
      const r = this.regionShare(shares, f.regionen, f.ohne || []);
      const order = [...r.keys()].sort((a, b) => r[b] - r[a]);
      const top = order.slice(0, 3).map((i) => ids[i]);
      const exp = f.erwartet;
      let ok;
      if (f.typ === "dominant") ok = top[0] === exp[0] && (!f.zweiter || top[1] === exp[1]);
      else ok = exp.every((e) => top.includes(e)) && 100 * (r[order[0]] - r[order[1]]) <= (f.max_abstand ?? 15);
      return { ...f, ok, top: order.slice(0, 3).map((i) => ({ club: this.clubs[i], share: r[i] })) };
    });
  }
}
