# Konzept

Ergebnis der Interviews vom 11.12.2026. Ein Hobbyprojekt zum Ausprobieren von AI und für den
Spaß am deutschen Fußball.

## Zielbild

Eine Deutschlandkarte auf Ebene der Landkreise (400 Kreise und kreisfreie Städte):

- Jede Region erhält die Farbe ihres **dominanten Vereins**.
- **Unsicherheit wird über die Sättigung** sichtbar: Hochburgen kräftig, umkämpfte Regionen blass.
- Ein Klick auf eine Region zeigt die **Anteile** aller relevanten Vereine.
- **Regler** auf der Seite rechnen das Modell live im Browser neu.
- Extras: Ortssuche, Vereinsfokus (Heatmap eines Vereins), Duell-Modus (Grenze zwischen
  zwei Vereinen), Stadion-Marker.
- Farben: Vereinsfarben. Wenn benachbarte Vereine ähnliche Farben haben, werden sie
  automatisch entzerrt (Zweitfarbe oder anderer Farbton).

## Datenlogik

Es gibt keine fertigen Daten zur Fanverteilung, deshalb ist die Karte ein **Modell**:

```
Anteil(Verein, Gemeinde) ∝ Größe(Verein)^α / (Distanz + d0)^β
Größe = Zuschauerschnitt^wz · Mitglieder^wm
Landkreis = nach Einwohnern gewichtete Summe seiner Gemeinden
```

Später kommen Fanclub-Standorte (Stufe 3) und Crowdsourcing (Stufe 5) dazu.

## Vereinspool

Fester Pool, unabhängig von Auf- und Abstieg: die 36 Vereine der 1. und 2. Bundesliga 2026/27
plus 23 Traditionsvereine nach einer festen Regel (siehe `quellen.md`).
Die Liga wird nur als Label angezeigt.

## Rahmen

- Publikum: zunächst nur Benedikt. Crowdsourcing wird vorbereitet, aber nicht eingeschaltet.
- Technik: GitHub-Repo, Karte über GitHub Pages, gearbeitet wird in Claude-Cloud-Sessions.
- Vorgehen: iterativ, nach jeder Stufe kann das Projekt enden.

## Stufen

| Stufe | Inhalt | Status |
|---|---|---|
| 1 | Recherche, Datenbasis, Quellen-Report | erledigt |
| 2 | Basismodell + Karte (Dominanz, Anteile, Sättigung, Regler, Vereinsfokus, Duell) | offen |
| 3 | Fanclub-Daten (Pilot), Abgleich mit den Grenzfällen, Kalibrierung | offen |
| 4 | Ortssuche, Stadion-Marker, Feinschliff der Farben | offen |
| 5 | Crowdsourcing (PLZ + Verein), Spam-Schutz, Impressum/Datenschutz, Launch | offen |

## Erkenntnis aus dem Rohtest (Stufe 1)

Das reine Gravitationsmodell (α=1, β=2, d0=10 km, wz=wm=0,5) trifft die meisten Grenzfälle
schon ohne Kalibrierung: BVB/Schalke/Bochum, Köln, Gladbach, Nürnberg, Oberbayern, Eintracht,
Saarland und Rostock. Zwei systematische Schwächen:

1. **Bayern-Strahlkraft fehlt.** Mit wachsender Entfernung fällt der Anteil gegen null.
   Bayern, BVB und Schalke haben aber bundesweit eine Grundfanbasis, die nicht von der
   Distanz abhängt. In Mecklenburg-Vorpommern liegt deshalb fälschlich Hertha vorn.
   Lösung für Stufe 2: Zum lokalen Anteil kommt eine **nationale Komponente**, also ein
   Grundanteil je Verein, der überall gilt.
2. **Hamburg ist zu knapp** (HSV 51 %, St. Pauli 45 %), weil die Distanz bei zwei Vereinen in
   derselben Stadt nichts unterscheidet. Das wird in der Kalibrierung über die Größengewichte
   und später über Fanclub- und Crowd-Daten behoben.
