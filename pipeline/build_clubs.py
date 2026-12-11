"""Baut data/clubs.csv aus pool.csv + Wikipedia-/Wikidata-Cache.

Zuschauerschnitt: bevorzugt die komplette Saison 2025/26, sonst die laufende 2026/27.
Mitglieder: Infobox des de-Wikipedia-Artikels (aktueller als Wikidata).
Koordinaten: Heimspielstätte laut Wikidata (P115 -> P625).
"""
import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIKI = ROOT / "pipeline" / "cache" / "wiki"
LINK = re.compile(r"\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]+))?\]\]")
EXPR = re.compile(r"#expr:\s*(\d+)\s*/\s*(\d+)")
# Wikidata kennt bei einigen Vereinen mehrere Stadien; hier das aktuelle festlegen.
VENUE_OVERRIDE = {"SC Freiburg": "Europa-Park-Stadion"}


def table_rows(text: str, heading: str):
    i = text.find(heading)
    if i < 0:
        return
    tbl = text[i:text.find("\n|}", i)]
    for r in tbl.split("\n|-")[1:]:
        r = r.strip()
        lines = [x for x in r.split("\n") if x.startswith("|")]
        if not lines:
            continue
        if len(lines) == 1:
            cells = [c.strip() for c in lines[0][1:].split("||")]
        else:
            cells = [c[1:].strip() for c in lines]
        cells = [c.split("|", 1)[1].strip() if c.startswith("style=") else c for c in cells]
        yield cells


def clean_int(s: str) -> int | None:
    s = re.sub(r"\{\{0(\|0+)?\}\}|\{\{FN[^}]*\}\}|<!--.*?-->", "", s).split("<")[0]
    d = re.sub(r"\D", "", s)
    return int(d) if d else None


def attendance(season: str) -> dict:
    out = {}
    for f in WIKI.glob(f"*{season.replace('/', '_')}.wiki"):
        text = f.read_text(encoding="utf-8")
        for heading in ("=== Stadien, Zuschauer", "=== Zuschauertabelle"):
            for c in table_rows(text, heading) or []:
                if len(c) < 4:
                    continue
                m = LINK.search(c[1])
                e = next((EXPR.search(x) for x in c[2:6] if EXPR.search(x)), None)
                if not m or not e:
                    continue
                # Zweitvertretungen ("Verein#Zweite Mannschaft|Verein II") überspringen
                if m.group(2) or re.search(r"\bII\b", m.group(3) or m.group(1)):
                    continue
                cap = clean_int(c[3]) if heading.startswith("=== Stadien") else None
                total, games = int(e.group(1)), int(e.group(2))
                out.setdefault(m.group(1).strip(), {
                    "schnitt": round(total / games), "spiele": games, "kapazitaet": cap,
                    "quelle": f.stem.replace("_", " "),
                })
    return out


def members(title: str):
    f = WIKI / (title.replace("/", "_").replace(" ", "_") + ".wiki")
    m = re.search(r"^\|\s*mitglieder\s*=\s*(.+)$", f.read_text(encoding="utf-8"), re.M | re.I)
    if not m:
        return None, None
    raw = re.sub(r"\[\[[^\]|]*\|([^\]]+)\]\]", r"\1", m.group(1))
    num = re.search(r"(\d{1,3}(?:\.\d{3})+|\d+)", raw)
    stand = re.search(r"\(\s*(?:Stand:?\s*)?([^)<]+?)\s*(?:\)|<)", raw)
    return (int(num.group(1).replace(".", "")) if num else None,
            stand.group(1).strip() if stand else None)


def main() -> None:
    pool = list(csv.DictReader(open(ROOT / "data" / "pool.csv", encoding="utf-8")))
    att_old, att_new = attendance("2025/26"), attendance("2026/27")
    wd = json.loads((ROOT / "pipeline" / "cache" / "wikidata_clubs.json").read_text(encoding="utf-8"))
    out = []
    for p in pool:
        t = p["wiki_title"]
        rows = [r for r in wd if r["title"] == t and r.get("coord")]
        if t in VENUE_OVERRIDE:
            rows = [r for r in rows if r.get("venueLabel") == VENUE_OVERRIDE[t]] or rows
        lon, lat = map(float, re.findall(r"[-\d.]+", rows[0]["coord"]))
        a = att_old.get(t) or att_new.get(t) or {}
        cap = (att_new.get(t) or {}).get("kapazitaet") or a.get("kapazitaet")
        mem, stand = members(t)
        out.append({
            "id": re.sub(r"[^a-z0-9]+", "-", p["kurz"].lower()
                         .translate({ord("ä"): "ae", ord("ö"): "oe", ord("ü"): "ue", ord("ß"): "ss"})).strip("-"),
            "name": t, "kurz": p["kurz"], "liga": p["liga_2026_27"], "aufnahme": p["aufnahme"],
            "lat": round(lat, 5), "lon": round(lon, 5), "stadion": rows[0].get("venueLabel", ""),
            "kapazitaet": cap or "", "zuschauer_schnitt": a.get("schnitt", ""),
            "zuschauer_quelle": a.get("quelle", ""), "mitglieder": mem or "",
            "mitglieder_stand": stand or "", "farbe1": p["farbe1"], "farbe2": p["farbe2"],
            "wikidata": rows[0]["club"].rsplit("/", 1)[-1],
        })
    with open(ROOT / "data" / "clubs.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(out[0]))
        w.writeheader()
        w.writerows(out)
    missing = [(o["kurz"], k) for o in out for k in ("zuschauer_schnitt", "mitglieder") if o[k] == ""]
    print(f"{len(out)} Vereine geschrieben. Lücken: {missing}")


if __name__ == "__main__":
    main()
