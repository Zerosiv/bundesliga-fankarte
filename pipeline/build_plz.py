"""Postleitzahl -> Gemeinde für die Ortssuche (Stufe 4).

Quelle: GeoNames-Postleitzahlen (CC BY 4.0), als CSV gespiegelt im GitHub-Repo
zauberware/postal-codes-json-xml-csv. GeoNames nennt je PLZ Orte mit
Kreisschlüssel und Koordinate. Zuordnung zur Gemeinde: gleicher Name im
selben Kreis, sonst nächster Gemeinde-Mittelpunkt im selben Kreis.

Aufruf: python pipeline/build_plz.py [--force]
Ausgabe: data/plz.csv (PLZ, AGS), eine Zeile je PLZ-Gemeinde-Paar
"""
import collections
import csv
import io
import math
import re
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / "cache" / "plz" / "DE.zip"
URL = "https://raw.githubusercontent.com/zauberware/postal-codes-json-xml-csv/master/data/DE.zip"
OUT = ROOT / "data" / "plz.csv"


def norm(s: str) -> str:
    s = re.sub(r"\s*\(.*?\)", "", s.split(",")[0])
    return re.sub(r"[^a-zäöüß]", "", s.lower())


def main():
    if not CACHE.exists() or "--force" in sys.argv:
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        CACHE.write_bytes(urllib.request.urlopen(URL, timeout=120).read())
    raw = zipfile.ZipFile(CACHE).read("zipcodes.de.csv").decode("utf-8")
    rows = list(csv.DictReader(io.StringIO(raw)))

    gem = list(csv.DictReader(open(ROOT / "data" / "gemeinden.csv", encoding="utf-8")))
    by_krs = collections.defaultdict(list)
    for g in gem:
        by_krs[g["KRS"]].append(g)

    pairs, how = set(), collections.Counter()
    for r in rows:
        cands = by_krs.get(r["community_code"])
        if not cands:
            how["kreis_unbekannt"] += 1
            continue
        named = [g for g in cands if norm(g["GEN"]) == norm(r["place"])]
        if len(named) == 1:
            pairs.add((r["zipcode"], named[0]["AGS"]))
            how["name"] += 1
            continue
        lat, lon = float(r["latitude"]), float(r["longitude"])
        kx = math.cos(math.radians(lat))
        best = min(cands, key=lambda g: (float(g["lat"]) - lat) ** 2 + ((float(g["lon"]) - lon) * kx) ** 2)
        pairs.add((r["zipcode"], best["AGS"]))
        how["koordinate"] += 1

    with open(OUT, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["PLZ", "AGS"])
        w.writerows(sorted(pairs))
    print(f"{len(rows)} GeoNames-Zeilen, Zuordnung {dict(how)}")
    print(f"-> {OUT.relative_to(ROOT)}: {len(pairs)} Paare, {len({p for p, _ in pairs})} PLZ")


if __name__ == "__main__":
    main()
