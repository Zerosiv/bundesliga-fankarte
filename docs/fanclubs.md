# Fanclub-Pilot (Stufe 3)

Ziel war, Fanclub-Standorte von sechs Vereinen als zweites Signal neben das Modell zu
stellen: Bayern, BVB, Schalke, Nürnberg, Eintracht, Köln. Gesammelt werden nur Ort bzw.
PLZ, keine Namen oder Kontaktdaten. Ins Repo kommt nur die Anzahl je Gemeinde.

## Verfügbarkeit (Stand Dezember 2026)

| Verein | Quelle | Ergebnis |
|---|---|---|
| BVB | placetobvb.bvb.de, öffentliche Fanclub-Karte | **nutzbar**: 617 Fanclubs, davon 441 in Deutschland, alle mit Ort und Koordinate |
| Schalke | sfcv.de, Fan-Club-Liste des Schalker Fan-Club Verbands | nur grob: rund 900 Fanclubs, aber nur nach 22 Bezirken mit PLZ-Bereichen, ohne Orte |
| Eintracht | fans.eintracht.de | kein Fanclub-Verzeichnis auf den freigegebenen Seiten gefunden |
| Köln | fc.de | fc.de ist inzwischen ein Shop, kein Fanclub-Verzeichnis gefunden |
| Bayern | fcbayern.com | Server blockt automatische Abrufe (HTTP 403), wird respektiert |
| Nürnberg | fcn.de | robots.txt schließt KI-Crawler ausdrücklich aus, wird respektiert |

Blocks werden nicht umgangen: kein falscher User-Agent und keine robots.txt-gesperrten
Pfade. Bei BVB wird nur die öffentliche Seite gelesen, nicht die interne API.

## BVB-Abgleich

`python pipeline/fanclubs_bvb.py` erzeugt `data/fanclubs/bvb.csv`.
433 Fanclubs wurden über den Ortsnamen zugeordnet, 8 über die Koordinate.
`python pipeline/validate_fanclubs.py bvb` vergleicht sie mit dem Modell. Die Annahme dabei:
Fanclubs entstehen proportional zu den Fans.

| Entfernung zum Stadion | beobachtet | Modell (Default) | nur Einwohner |
|---|---|---|---|
| 0–25 km | 99 | 45 | 11 |
| 25–50 km | 42 | 54 | 23 |
| 50–100 km | 95 | 85 | 50 |
| 100–200 km | 77 | 87 | 78 |
| 200–400 km | 97 | 122 | 185 |
| 400–1000 km | 31 | 47 | 94 |

Was das zeigt:

- Das Modell erklärt die Fanclubs deutlich besser als die reine Einwohnerverteilung.
  Die Log-Likelihood steigt von −2517 auf −2269.
- Die Fanclubs sitzen aber **noch stärker am Stadion**, als das Modell annimmt. Allein
  Dortmund hat 64. Am besten passt ein steilerer Abfall (beta 2,0–2,5 statt 1,5) mit
  kleinerem nationalem Anteil (lam um 0,05). Damit fallen aber 2 Grenzfälle durch:
  Mittelfranken (Bayern rutscht hinter Nürnberg zu weit ab) und Saarland (FCS statt
  umkämpft).
- Die gängige Vermutung, dass ferne Fans eher Fanclubs gründen, bestätigen die BVB-Daten nicht.

Entscheidung: Die Defaults bleiben. Ein Verein mit einem Opt-in-Verzeichnis reicht
nicht, um den globalen Abfall für alle 59 Vereine zu ändern. Der Befund ist ein
Hinweis für später: Abfall je Verein statt global, falls mehr Fanclub-Daten dazukommen.
