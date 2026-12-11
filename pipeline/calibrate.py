"""Rastersuche über die Modellparameter gegen data/grenzfaelle.json.

Gibt die besten Parameter-Kombinationen aus. Es wird nur grob gesucht: Bei 12 Fällen und
6 Parametern ist Überanpassung leicht, deshalb dient das Ergebnis nur als Startwert für die Regler.
"""
import itertools
import json
from collections import Counter

from model import ROOT, check_cases, kreis_dominance, load, shares

GRID = {
    "alpha": [0.5, 1.0, 1.5, 2.0],
    "beta": [1.5, 2.0, 2.5, 3.0],
    "d0": [5.0, 10.0, 20.0],
    "m": [0.0, 0.25, 0.5, 0.75],
    "lam": [0.0, 0.05, 0.1, 0.15, 0.2, 0.3],
    "gamma": [1.0, 2.0, 3.0],
}


def main():
    d = load()
    cases = json.load(open(ROOT / "data" / "grenzfaelle.json", encoding="utf-8"))["faelle"]
    scored = []
    for combo in itertools.product(*GRID.values()):
        p = dict(zip(GRID, combo))
        res = check_cases(d, shares(d, p), cases)
        scored.append((sum(r["ok"] for r in res), p, res))
    best = max(s[0] for s in scored)
    top = [s for s in scored if s[0] == best]
    print(f"Beste Trefferzahl: {best}/{len(cases)} bei {len(top)} von {len(scored)} Kombinationen")
    # Häufigkeit der Parameterwerte unter den besten Kombinationen
    for k in GRID:
        print(k, Counter(p[k] for _, p, _ in top).most_common())
    for _, p, res in top[:5]:
        dom = Counter(kreis_dominance(d, shares(d, p)).values())
        print(p, "verfehlt:", [r["nr"] for r in res if not r["ok"]],
              "| Kreise:", dom.most_common(6), "| Vereine mit Kreis:", len(dom))


if __name__ == "__main__":
    main()
