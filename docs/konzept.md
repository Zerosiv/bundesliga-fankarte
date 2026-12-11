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
| 2 | Basismodell + Karte (Dominanz, Anteile, Sättigung, Regler, Vereinsfokus, Duell, Stadien) | erledigt |
| 3 | Fanclub-Daten (Pilot), Abgleich mit den Grenzfällen, Kalibrierung | erledigt (Pilot BVB, siehe [fanclubs.md](fanclubs.md)) |
| 4 | Ortssuche, Feinschliff der Farben | erledigt |
| 5 | Crowdsourcing (PLZ + Verein), Spam-Schutz, Impressum/Datenschutz, Launch | gebaut; Deploy auf eigenen Server und Launch offen, siehe [betrieb.md](betrieb.md) |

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

## Stand nach Stufe 2

**Modell** (`web/model.js`, identisch zu `pipeline/model.py`):

```
lokal(c,g)  = S_c^α / (d + d0)^β          je Gemeinde normiert
national(c) = S_c^γ / Σ S^γ               bundesweiter Grundanteil
anteil      = (1 − λ) · lokal + λ · national
S_c         = Zuschauer^(1−m) · Mitglieder^m
```

Mitglieder unter 20 % des Zuschauerschnitts gelten als fehlend (RB Leipzig); dann zählt nur
der Zuschauerschnitt.

**Kalibrierung** (`pipeline/calibrate.py`): Eine Rastersuche über 3.456 Kombinationen ergab
15, die alle 12 Grenzfälle treffen. Die Startwerte sind eine mittlere davon:
α=1, β=1,5, d0=20 km, m=0,5, λ=0,15, γ=2. Damit führt Bayern in 109 von 400 Kreisen,
28 von 59 Vereinen haben mindestens einen eigenen Kreis.
Vorsicht: 12 Fälle bei 6 Parametern laden zur Überanpassung ein. Die Grenzfälle sind ein
Plausibilitätscheck, keine Wahrheit.

**Farben (seit Stufe 4):** Größere Vereine wählen zuerst. Jeder Verein bekommt die Variante, die
seiner Vereinsfarbe am nächsten liegt (Farbton höchstens ±24° gedreht, heller oder dunkler) und
dabei zwei Regeln erfüllt. Erstens: Zu Vereinen, deren Gebiete bei den Startwerten aneinandergrenzen
oder deren Stadien weniger als 60 km auseinanderliegen, beträgt der OKLab-Abstand mindestens 15.
Zweitens: Unter allen Vereinen mit eigenem Gebiet beträgt er mindestens 6, damit es keine Zwillinge
in der Legende gibt. Dunkelblaue Zweitfarben werden aufgehellt genutzt, zum Beispiel bei Leipzig.
Schwarz ist nur letzte Option, weil es beim Abblassen grau wird und dann wie „umkämpft“ aussieht.
Ergebnis im Süden: Frankfurt Bordeaux, Stuttgart Orangerot, Lautern Himbeere, Nürnberg Pflaume,
Freiburg Pink. Bei rund zehn roten Vereinen geht Vereinsfarbe plus Unterscheidbarkeit nicht ohne
Kompromisse. Farben lassen sich in `data/pool.csv` überschreiben.

**Duell:** Die Skala hat eine helle Mitte. Bei 80:20 oder deutlicher erscheint die volle Vereinsfarbe.
Ein knappes Rennen wird blass dargestellt, ebenso Kreise, in denen beide Vereine zusammen kaum Fans
haben. Vorher war die Mitte grau, und BVB-Gelb wurde zu Khaki.

**Ortssuche:** Die Suche findet Gemeinden (10.949), Landkreise und Postleitzahlen. Die PLZ werden
erst beim ersten Ziffern-Tippen geladen, rund 250 KB. Ein Treffer zoomt auf den Kreis, setzt einen
Pin und zeigt die Anteile genau für diese Gemeinde, darunter den Kreis zum Vergleich. Umlaute dürfen
ausgeschrieben werden („Muenchen“). Direktlinks: `#ort=<Gemeindeschlüssel>` oder
`#kreis=<Kreisschlüssel>`. Auf dem Handy steht die Suche über der Karte.

## Stufe 5: Umfrage

- **Abfrage:** nur PLZ und Verein (59 Vereine plus „Anderer Verein“). Gespeichert werden Landkreis,
  Verein und volle Stunde. Die PLZ wird verworfen.
- **Einrechnen:** je Landkreis `(n0 · Modell + Stimmen) / (n0 + Stimmenzahl)`. Das Modell zählt also
  wie n0 Stimmen (Start 50, Regler „Gewicht des Modells gegen die Umfrage“). „Anderer Verein“ zählt
  in der Stimmenzahl mit, deshalb sinken dort alle 59 Anteile gemeinsam. Gemeinden bekommen die
  Stimmen ihres Kreises. Der Grenzfall-Check läuft auf den eingerechneten Werten.
  Das Python-Modell kennt die Umfrage nicht; sie wird nur im Browser eingerechnet.
- **Spam-Schutz:** Honeypot-Feld, Mindestzeit 2 s, höchstens 5 Stimmen pro Stunde und 20 pro Tag
  je Anschluss (IP nur gehasht im Arbeitsspeicher). Bots bekommen eine Scheinbestätigung.
  Gegen gezielte Angriffe hilft Moderation (`server/admin.py`).
- **Ohne Dienst** (GitHub Pages, Vorschau) zeigt die Seite das reine Modell, das Formular ist deaktiviert.
- **Datenschutz:** keine Cookies, kein localStorage, keine externen Anfragen. Schriften liegen
  selbst gehostet in `web/fonts/` (Fontsource, OFL).
- **Rechtliches:** `impressum.html` und `datenschutz.html` sind Vorlagen mit gelb markierten Lücken.
  Keine Rechtsberatung.

## Dominanz-Ansicht vereinfacht (nach Stufe 5)

Benedikt fand die abgestuften Farben verwirrend: Knappe Kreise waren abgeblasst und ergaben Mischtöne.
Neu ist jede Fläche in der flachen Vereinsfarbe gefärbt. Benachbarte Kreise desselben Vereins bilden
ein Gebiet mit kräftiger Umrandung. Die Kreisgrenzen darin sind nur noch angedeutet, die Ländergrenzen
ausgeblendet. Jedes Gebiet trägt ein Abzeichen mit dem Kurznamen in Vereinsfarbe, gesetzt in den
Kreis, der der Mitte des Gebiets am nächsten liegt. Kleine Gebiete und überlappende Abzeichen
erscheinen erst beim Hineinzoomen; größere Gebiete haben Vorrang. Echte Vereinslogos werden bewusst
nicht verwendet (Markenrecht). Wie knapp ein Kreis ist, zeigen Tooltip und Detailansicht. Vereinsfokus
und Duell behalten ihre Farbverläufe.
