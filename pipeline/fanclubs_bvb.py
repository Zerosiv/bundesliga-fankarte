"""BVB-Fanclubs je Gemeinde (Stufe-3-Pilot).

Quelle: placetobvb.bvb.de, die öffentliche Fanclub-Karte des BVB. Die Seite liefert
ihre Fanclub-Liste als eingebettetes JSON mit. Wir lesen daraus nur Ort, Bundesland,
Land und Koordinate. Namen, Kontaktadressen und Beschreibungen werden nicht
gespeichert. Ins Repo kommt nur die Anzahl je Gemeinde.

Zuordnung: Ortsname eindeutig im passenden Bundesland, sonst nächster
Gemeinde-Mittelpunkt zur Koordinate (max. 25 km).

Aufruf: python pipeline/fanclubs_bvb.py [--force]
Ausgabe: data/fanclubs/bvb.csv (AGS, KRS, anzahl)
"""
import collections
import csv
import json
import math
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / "cache" / "fanclubs" / "bvb.html"
OUT = ROOT / "data" / "fanclubs" / "bvb.csv"
URL = "https://placetobvb.bvb.de/de"
UA = {"User-Agent": "fankarte-hobby/0.1 (personal non-commercial project)"}

LAND = {"Schleswig-Holstein": "01", "Hamburg": "02", "Niedersachsen": "03", "Bremen": "04",
        "Nordrhein-Westfalen": "05", "Hessen": "06", "Rheinland-Pfalz": "07",
        "Baden-Württemberg": "08", "Bayern": "09", "Saarland": "10", "Berlin": "11",
        "Brandenburg": "12", "Mecklenburg-Vorpommern": "13", "Sachsen": "14",
        "Sachsen-Anhalt": "15", "Thüringen": "16"}


def fetch() -> str:
    if not CACHE.exists() or "--force" in sys.argv:
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        req = urllib.request.Request(URL, headers=UA)
        CACHE.write_bytes(urllib.request.urlopen(req, timeout=120).read())
    return CACHE.read_text(encoding="utf-8", errors="replace")


def clubs_de(page: str):
    for s in re.findall(r"<script[^>]*>(.*?)</script>", page, flags=re.S):
        if s.startswith('{"status"'):
            docs = json.loads(json.loads(s)["body"])["data"]["FanClubs"]["docs"]
            break
    else:
        raise SystemExit("Fanclub-JSON nicht gefunden – Seitenaufbau geändert?")
    total = len(docs)
    out = []
    for d in docs:
        a = d.get("address") or {}
        if a.get("country") != "Deutschland":
            continue
        lon, lat = (d.get("coordinates") or [None, None])
        out.append({"city": a.get("city", "").strip(), "state": a.get("state", "").strip(),
                    "lon": lon, "lat": lat})
    return total, out


def norm(s: str) -> str:
    return re.sub(r"[^a-zäöüß]", "", s.lower().split(",")[0])


def main():
    total, fcs = clubs_de(fetch())
    gem = list(csv.DictReader(open(ROOT / "data" / "gemeinden.csv", encoding="utf-8")))
    by_name = collections.defaultdict(list)
    for g in gem:
        by_name[(g["AGS"][:2], norm(g["GEN"]))].append(g)
        base = re.sub(r"\s*\(.*\)$", "", g["GEN"])  # "Neustadt (Hessen)" -> "Neustadt"
        if base != g["GEN"]:
            by_name[(g["AGS"][:2], norm(base))].append(g)

    def nearest(lon, lat):
        best, bd = None, 1e9
        for g in gem:
            dy = (float(g["lat"]) - lat) * 111.2
            dx = (float(g["lon"]) - lon) * 111.2 * math.cos(math.radians(lat))
            d = dx * dx + dy * dy
            if d < bd:
                best, bd = g, d
        return best, math.sqrt(bd)

    counts = collections.Counter()
    how = collections.Counter()
    for f in fcs:
        cand = by_name.get((LAND.get(f["state"], "??"), norm(f["city"])), [])
        if len({c["AGS"] for c in cand}) == 1:
            counts[cand[0]["AGS"]] += 1
            how["name"] += 1
            continue
        if f["lon"] is not None:
            g, d = nearest(f["lon"], f["lat"])
            if d <= 25:
                counts[g["AGS"]] += 1
                how["koordinate"] += 1
                continue
        how["ohne_zuordnung"] += 1

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["AGS", "KRS", "anzahl"])
        for ags in sorted(counts):
            w.writerow([ags, ags[:5], counts[ags]])
    print(f"{total} Fanclubs gesamt, {len(fcs)} in Deutschland; Zuordnung: {dict(how)}")
    print(f"-> {OUT.relative_to(ROOT)} ({len(counts)} Gemeinden)")


if __name__ == "__main__":
    main()
