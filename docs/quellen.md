# Quellen-Report (Stufe 1)

Stand: 11.12.2026. Ziel: Welche Daten gibt es, wie gut sind sie, was fehlt.

## Kernbefund

Es gibt **keine öffentliche Datenquelle**, die angibt, welcher Verein in welchem Landkreis
unterstützt wird. Die Karte ist deshalb ein Modell aus Hilfsdaten. Die einzige echte Messung
wäre Crowdsourcing (Stufe 5).

## Was vorliegt

| Daten | Quelle | Stand | Datei | Qualität |
|---|---|---|---|---|
| Landkreisgrenzen (400) mit Einwohnern | BKG VG250-EW | 31.12.2025 | `data/kreise.topo.json` | amtlich, gut |
| Gemeinden (10.949) als Punkte mit Einwohnern | BKG VG250-EW | 31.12.2025 | `data/gemeinden.csv` | amtlich, gut |
| Vereinspool (59) mit Liga 2026/27 | de.wikipedia Saisonartikel | Dez. 2026 | `data/pool.csv` | gut |
| Stadion-Koordinaten | Wikidata (P115 → P625) | Dez. 2026 | `data/clubs.csv` | gut |
| Zuschauerschnitt | de.wikipedia Saisonartikel 2025/26 (Fallback 2026/27) | Saisonende 2025/26 | `data/clubs.csv` | gut, aber nach oben durch die Stadionkapazität begrenzt |
| Mitglieder | de.wikipedia Infoboxen | meist 2026 | `data/clubs.csv` | gemischt, siehe unten |
| Vereinsfarben | eigene Kuratierung | – | `data/pool.csv` | ungeprüft, in Stufe 2 prüfen |

### Schwächen der Größen-Kennzahlen

- **Zuschauer** sind durch die Stadionkapazität gedeckelt. Bayern (75.000, immer ausverkauft) sieht
  dadurch kleiner aus, als die Fanbasis ist.
- **Mitglieder** sind für Werks- und Investorenvereine unbrauchbar: RB Leipzig hat rund 1.100
  Mitglieder, für Leverkusen und Wolfsburg gibt es keine Angabe. Ostvereine haben historisch
  wenige Mitglieder im Verhältnis zu ihren Zuschauern.
- Fortuna Köln: Mitgliederzahl von 2017 (veraltet).
- Lösung im Modell: Beide Kennzahlen werden gewichtet kombiniert (Regler). Wo Mitglieder
  fehlen, wird nur der Zuschauerschnitt verwendet.

## Auswahlregel Traditionsvereine

Kein Verein aus der 1. oder 2. Bundesliga 2026/27, keine Zweitvertretung, und
**Zuschauerschnitt ≥ 5.000** in der Saison 2025/26 oder der laufenden Saison 2026/27.
Ergebnis: 23 Vereine aus der 3. Liga und den Regionalligen. Zusammen mit den 36 Vereinen aus
1. und 2. Liga sind das 59 Vereine (statt der geplanten rund 50).

Knapp darunter: BSG Chemie Leipzig (4.999, durch die Stadionkapazität begrenzt),
VfB Oldenburg, Rot-Weiß Oberhausen, SV Babelsberg. Ab einem Schwellenwert von 7.000 wären es
noch 51 Vereine, dann fehlen allerdings Offenbach, Halle und Lok Leipzig.

## Geprüft, aber (noch) nicht nutzbar

| Quelle | Befund |
|---|---|
| Fanclub-Standorte | Eine zentrale Liste gibt es nicht. Im Stufe-3-Pilot ist nur der BVB (placetobvb.bvb.de) ortsgenau nutzbar; Schalke (sfcv.de) nur nach Bezirken. Bayern blockt, Nürnberg sperrt KI-Crawler per robots.txt. Details: [fanclubs.md](fanclubs.md). |
| Social-Media-Fankarten | Es gibt keine öffentliche Karte nach Landkreisen. Bei Facebook gibt es nur Gesamtzahlen der Follower. |
| Umfragen nach Bundesland | Statista hat Fans nach Bundesland (Erhebung 2025), aber hinter einer Paywall. Das wäre die beste Prüfung auf Landesebene, falls der Zugang beschafft werden kann. |
| Vorbild Crowdsourcing | Blick (Schweiz) hat eine Karte aus über 20.000 Leserangaben (Wohnort + Lieblingsklub) erstellt. Das bestätigt den Ansatz für Stufe 5. |
| GADM-/Eurostat-Geodaten | GADM ist veraltet (vor den Kreisreformen), Eurostat NUTS-3 auf GitHub ist zu grob. Ersetzt durch BKG. |

Links:
[DFB Fanclub-Karte](https://www.dfb.de/eigenstaendige-fanclubs) ·
[BVB Fanclubs](https://www.bvb.de/de/en/fans/fanclubs.html) ·
[Fanclub-Ranking 2023](https://www.wettfreunde.net/sportwetten-news/meiste-fanclubs-bundesliga/) ·
[Statista Fans nach Bundesland](https://de.statista.com/themen/4111/fussball-fans-in-deutschland) ·
[Blick-Fankarte Schweiz](https://www.blick.ch/community/wir-zeichnen-die-fussball-schweiz-neu-gc-fans-im-aargau-fcz-fans-in-graubuenden-id15382282.html)

## Lizenzen

- Geodaten: © GeoBasis-DE / BKG (2025), [dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0). Namensnennung auf der Karte ist Pflicht.
- Wikipedia: Zahlen stammen aus Artikeln unter CC BY-SA 4.0. Die Quelle wird genannt.
- Wikidata: CC0.
- Postleitzahlen: [GeoNames](https://www.geonames.org/), CC BY 4.0, über den GitHub-Spiegel
  zauberware/postal-codes-json-xml-csv. Namensnennung steht im Fußbereich der Karte.
- Fanclubs: Aus der öffentlichen BVB-Fanclub-Karte werden nur Anzahlen je Gemeinde abgeleitet, ohne Namen oder Kontakte.
- Schriften: Barlow Condensed und Inter, SIL Open Font License 1.1, selbst gehostet über Fontsource.
- Vereinslogos werden bewusst nicht verwendet (Markenrecht), nur Namen und Farben.

## Netzwerk

Die Cloud-Umgebung `bundesliga-fankarte` hat diese Hosts zusätzlich freigegeben:
`de.wikipedia.org`, `en.wikipedia.org`, `query.wikidata.org`, `www.wikidata.org`,
`daten.gdz.bkg.bund.de`, für den Fanclub-Pilot außerdem die Vereinsseiten (`www.bvb.de`, `placetobvb.bvb.de`,
`sfcv.de`, `fans.eintracht.de` u. a.). Wikipedia und Wikidata drosseln stark; die Skripte warten deshalb
und versuchen es erneut.
