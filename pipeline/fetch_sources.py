"""Lädt alle Rohdaten in pipeline/cache/ (nur was noch fehlt).

Quellen:
  - de.wikipedia.org: Saisonartikel (Zuschauer, Stadien) und Vereinsartikel (Mitglieder)
  - query.wikidata.org: Stadion-Koordinaten je Verein
  - daten.gdz.bkg.bund.de: VG250-EW (Verwaltungsgrenzen + Einwohner)

Wikipedia und Wikidata drosseln stark, daher Pausen und Retries.
Aufruf: python pipeline/fetch_sources.py [--force]
"""
import csv
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / "cache"
UA = {"User-Agent": "bundesliga-fankarte/0.1 (Hobbyprojekt; github.com/Zerosiv/bundesliga-fankarte)"}
FORCE = "--force" in sys.argv

SEASON_PAGES = [
    f"{liga} {saison}"
    for saison in ("2025/26", "2026/27")
    for liga in (
        "Fußball-Bundesliga",
        "2. Fußball-Bundesliga",
        "3. Fußball-Liga",
        "Fußball-Regionalliga Nord",
        "Fußball-Regionalliga Nordost",
        "Fußball-Regionalliga West",
        "Fußball-Regionalliga Südwest",
        "Fußball-Regionalliga Bayern",
    )
]
BKG_URL = ("https://daten.gdz.bkg.bund.de/produkte/vg/vg250-ew_ebenen_1231/aktuell/"
           "vg250-ew_12-31.utm32s.shape.ebenen.zip")


def wiki_file(title: str) -> Path:
    return CACHE / "wiki" / (title.replace("/", "_").replace(" ", "_") + ".wiki")


def http_get(url: str, data: bytes | None = None, headers=None, tries=5, wait=20) -> bytes:
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
            return urllib.request.urlopen(req, timeout=180).read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503) or i == tries - 1:
                raise
            time.sleep(wait * (i + 1))
    raise RuntimeError("unreachable")


def fetch_wiki(title: str) -> None:
    f = wiki_file(title)
    if f.exists() and f.stat().st_size > 0 and not FORCE:
        return
    q = urllib.parse.urlencode({"title": title, "action": "raw"})
    f.write_bytes(http_get(f"https://de.wikipedia.org/w/index.php?{q}"))
    print("wiki", title, f.stat().st_size)
    time.sleep(2)


def fetch_wikidata(titles: list[str]) -> None:
    f = CACHE / "wikidata_clubs.json"
    if f.exists() and not FORCE:
        return
    values = " ".join(f'"{t}"@de' for t in titles)
    query = f"""SELECT ?title ?club ?venue ?venueLabel ?coord ?members ?mdate WHERE {{
      VALUES ?title {{ {values} }}
      ?art schema:about ?club; schema:isPartOf <https://de.wikipedia.org/>; schema:name ?title.
      OPTIONAL {{ ?club wdt:P115 ?venue. ?venue wdt:P625 ?coord. }}
      OPTIONAL {{ ?club p:P2124 ?ms. ?ms ps:P2124 ?members. OPTIONAL {{ ?ms pq:P585 ?mdate. }} }}
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "de". }}
    }}"""
    raw = http_get("https://query.wikidata.org/sparql",
                   data=urllib.parse.urlencode({"query": query}).encode(),
                   headers={"Accept": "application/sparql-results+json"}, wait=70)
    rows = [{k: v["value"] for k, v in b.items()} for b in json.loads(raw)["results"]["bindings"]]
    f.write_text(json.dumps(rows, ensure_ascii=False, indent=0))
    print("wikidata", len(rows))


def fetch_bkg() -> None:
    f = CACHE / "geo" / "vg250.zip"
    if f.exists() and not FORCE:
        return
    f.write_bytes(http_get(BKG_URL))
    print("bkg", f.stat().st_size)


def main() -> None:
    (CACHE / "wiki").mkdir(parents=True, exist_ok=True)
    (CACHE / "geo").mkdir(parents=True, exist_ok=True)
    pool = [r["wiki_title"] for r in csv.DictReader(open(ROOT / "data" / "pool.csv", encoding="utf-8"))]
    for t in SEASON_PAGES + pool:
        fetch_wiki(t)
    fetch_wikidata(pool)
    fetch_bkg()


if __name__ == "__main__":
    main()
