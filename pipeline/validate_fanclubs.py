"""Prüft das Modell gegen Fanclub-Standorte eines Vereins (Stufe-3-Pilot).

Annahme: Fanclubs entstehen proportional zur Zahl der Fans. Das Modell sagt je
Landkreis Fans_k = Summe(anteil * Einwohner) vorher, erwartet werden also
N * Fans_k / Summe(Fans) Fanclubs.

Ausgabe:
  1. Beobachtet vs. erwartet nach Entfernungsring zum Stadion
  2. Log-Likelihood (multinomial) über ein Raster von beta und lam, zum Vergleich
     ein Nullmodell "Fanclubs nur nach Einwohnern"
Aufruf: python pipeline/validate_fanclubs.py [verein-id]   (Standard: bvb)
"""
import csv
import sys
from pathlib import Path

import numpy as np

from model import DEFAULTS, load, shares

ROOT = Path(__file__).resolve().parent.parent
CLUB = sys.argv[1] if len(sys.argv) > 1 else "bvb"
RINGS = [0, 25, 50, 100, 200, 400, 1000]


def kreis_sum(data, v):
    keys, inv = np.unique(data["krs"], return_inverse=True)
    return keys, np.bincount(inv, weights=v)


def main():
    data = load()
    c = data["ids"].index(CLUB)
    obs_g = {r["AGS"]: int(r["anzahl"]) for r in
             csv.DictReader(open(ROOT / "data" / "fanclubs" / f"{CLUB}.csv", encoding="utf-8"))}
    ags = [g["AGS"] for g in csv.DictReader(open(ROOT / "data" / "gemeinden.csv", encoding="utf-8"))
           if float(g["EWZ"]) > 0]
    n_g = np.array([obs_g.get(a, 0) for a in ags], dtype=float)
    missing = sum(obs_g.values()) - n_g.sum()
    keys, n_k = kreis_sum(data, n_g)
    _, ewz_k = kreis_sum(data, data["ewz"])
    _, dist_k = kreis_sum(data, data["dist"][:, c] * data["ewz"])
    dist_k /= ewz_k
    N = n_k.sum()

    def fans_k(p):
        return kreis_sum(data, shares(data, p)[:, c] * data["ewz"])[1]

    def loglik(f):
        q = f / f.sum()
        return float((n_k * np.log(q)).sum())

    f0 = fans_k(DEFAULTS)
    print(f"Verein {CLUB}: {int(N)} Fanclubs in {int((n_k > 0).sum())} von {len(keys)} Kreisen"
          + (f" ({int(missing)} ohne Einwohner-Gemeinde)" if missing else ""))
    print("\nEntfernung zum Stadion | Fanclubs beob. | erwartet (Default) | nur Einwohner")
    for lo, hi in zip(RINGS, RINGS[1:]):
        m = (dist_k >= lo) & (dist_k < hi)
        e = N * f0[m].sum() / f0.sum()
        e0 = N * ewz_k[m].sum() / ewz_k.sum()
        print(f"  {lo:>4}-{hi:<4} km          {int(n_k[m].sum()):>5}          {e:7.1f}"
              f"            {e0:7.1f}")

    base = loglik(ewz_k)
    print(f"\nLog-Likelihood (höher = besser), Nullmodell nur Einwohner: {base:.1f}")
    print(f"Default beta={DEFAULTS['beta']}, lam={DEFAULTS['lam']}: {loglik(f0):.1f}")
    best = None
    print("\n beta \\ lam " + "".join(f"{l:>9}" for l in (0.05, 0.15, 0.3, 0.5)))
    for b in (0.5, 0.75, 1.0, 1.25, 1.5, 2.0):
        row = []
        for l in (0.05, 0.15, 0.3, 0.5):
            ll = loglik(fans_k({**DEFAULTS, "beta": b, "lam": l}))
            row.append(ll)
            if best is None or ll > best[0]:
                best = (ll, b, l)
        print(f"  {b:>4}      " + "".join(f"{x:9.1f}" for x in row))
    print(f"\nBestes Rasterpaar für {CLUB}: beta={best[1]}, lam={best[2]} ({best[0]:.1f})")


if __name__ == "__main__":
    main()
