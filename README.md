# Bundesliga-Fankarte

Welcher Verein regiert welchen Landkreis? Eine Deutschlandkarte der Fan-Einzugsgebiete von
59 deutschen Fußballvereinen: 1. und 2. Bundesliga sowie Traditionsvereine aus den unteren Ligen.

> Die Karte ist ein **Modell**, keine Messung: Es gibt keine öffentlichen Daten dazu, wer wo
> welchen Verein unterstützt. Das Modell schätzt die Verteilung aus Vereinsgröße und Entfernung;
> eine eigene Umfrage (PLZ + Verein) korrigiert es, sobald Stimmen da sind. Die Methodik ist offen in diesem Repo.

Hobbyprojekt, Stand: **Stufe 5 (Umfrage) gebaut, Deploy auf den eigenen Server offen**. Details in [docs/konzept.md](docs/konzept.md).

**Karte:** `index.html` im Repo-Root. Lokal mit Umfrage: `python server/app.py --static .`, dann http://127.0.0.1:8787 öffnen. Ohne Umfrage-Dienst (z. B. GitHub Pages) läuft die Karte als reines Modell. Server-Betrieb: [docs/betrieb.md](docs/betrieb.md).

## Struktur

```
index.html            die Karte
web/
  app.js              Karte, Ansichten, Regler, Grenzfall-Check (D3)
  model.js            Fan-Modell im Browser (identisch zu pipeline/model.py)
  colors.js           OKLab-Farbabstände, Entzerrung ähnlicher Vereinsfarben
  fonts/              selbst gehostete Schriften (Fontsource, OFL)
  vendor/             d3, topojson-client (ISC-Lizenz)
data/
  grenzfaelle.json    maschinenlesbare Validierungsfälle
  pool.csv            Vereinspool (kuratiert): Liga, Aufnahmegrund, Farben
  clubs.csv           erzeugt: Koordinaten, Zuschauer, Mitglieder, Quellen
  kreise.topo.json    erzeugt: 400 Landkreise (vereinfacht) mit Einwohnern
  gemeinden.csv       erzeugt: 10.949 Gemeinden als Punkte mit Einwohnern
  plz.csv             erzeugt: Postleitzahl -> Gemeinde für die Ortssuche
  fanclubs/bvb.csv    erzeugt: BVB-Fanclubs je Gemeinde (nur Anzahlen)
pipeline/
  fetch_sources.py    lädt Rohdaten nach pipeline/cache/ (nicht im Repo)
  fanclubs_bvb.py     BVB-Fanclubs je Gemeinde -> data/fanclubs/bvb.csv
  validate_fanclubs.py  Abgleich Fanclubs vs. Modell (Stufe-3-Pilot)
  build_clubs.py      pool.csv + Cache -> clubs.csv
  build_geo.sh        BKG-Geodaten -> kreise.topo.json, gemeinden.csv
  build_plz.py        GeoNames-PLZ -> plz.csv
  model.py            Referenzmodell (Python)
  calibrate.py        Rastersuche der Startwerte gegen die Grenzfälle
server/
  app.py              Umfrage-Dienst (nur Standardbibliothek), optional mit Webseite
  admin.py            Moderation, Löschen von Spam, Sicherung
  Dockerfile          Container für den eigenen Server
deploy/               Auto-Update per git pull (systemd), Caddy-Beispiel
docs/
  konzept.md          Ziel, Entscheidungen, Stufenplan
  quellen.md          Quellen-Report, Lizenzen, Lücken
  grenzfaelle.md      Validierungsfälle für das Modell
  fanclubs.md         Fanclub-Pilot (Stufe 3)
  betrieb.md          Server, Tailscale, Moderation, Launch-Checkliste
```

## Daten neu bauen

```bash
python pipeline/fetch_sources.py
npm install
python pipeline/build_clubs.py
bash pipeline/build_geo.sh
python pipeline/build_plz.py
```

## Quellen

Geodaten © GeoBasis-DE / BKG (2025), dl-de/by-2-0 · Vereinsdaten: Wikipedia (CC BY-SA 4.0),
Wikidata (CC0). Keine Vereinslogos (Markenrecht), nur Namen und Farben.
