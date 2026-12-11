# Bundesliga-Fankarte

Welcher Verein regiert welchen Landkreis? Eine Deutschlandkarte der Fan-Einzugsgebiete von
59 deutschen Fußballvereinen: 1. und 2. Bundesliga sowie Traditionsvereine aus den unteren Ligen.

> Die Karte ist ein **Modell**, keine Messung: Es gibt keine öffentlichen Daten dazu, wer wo
> welchen Verein unterstützt. Das Modell schätzt die Verteilung aus Vereinsgröße, Entfernung
> und später Fanclub-Standorten. Die Methodik ist offen in diesem Repo.

Hobbyprojekt, Stand: **Stufe 1 (Datenbasis) erledigt**. Details in [docs/konzept.md](docs/konzept.md).

## Struktur

```
data/
  pool.csv            Vereinspool (kuratiert): Liga, Aufnahmegrund, Farben
  clubs.csv           erzeugt: Koordinaten, Zuschauer, Mitglieder, Quellen
  kreise.topo.json    erzeugt: 400 Landkreise (vereinfacht) mit Einwohnern
  gemeinden.csv       erzeugt: 10.949 Gemeinden als Punkte mit Einwohnern
pipeline/
  fetch_sources.py    lädt Rohdaten nach pipeline/cache/ (nicht im Repo)
  build_clubs.py      pool.csv + Cache -> clubs.csv
  build_geo.sh        BKG-Geodaten -> kreise.topo.json, gemeinden.csv
docs/
  konzept.md          Ziel, Entscheidungen, Stufenplan
  quellen.md          Quellen-Report, Lizenzen, Lücken
  grenzfaelle.md      Validierungsfälle für das Modell
```

## Daten neu bauen

```bash
python pipeline/fetch_sources.py
npm install
python pipeline/build_clubs.py
bash pipeline/build_geo.sh
```

## Quellen

Geodaten © GeoBasis-DE / BKG (2025), dl-de/by-2-0 · Vereinsdaten: Wikipedia (CC BY-SA 4.0),
Wikidata (CC0). Keine Vereinslogos (Markenrecht), nur Namen und Farben.
