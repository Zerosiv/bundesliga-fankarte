#!/usr/bin/env bash
# Erzeugt data/kreise.topo.json und data/gemeinden.csv aus BKG VG250-EW.
# Voraussetzung: python pipeline/fetch_sources.py und npm install
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=pipeline/cache/geo/vg250
[ -d "$SRC" ] || unzip -q -o pipeline/cache/geo/vg250.zip -d "$SRC"
D=$(dirname "$(find "$SRC" -name VG250_KRS.shp | head -1)")
MS=node_modules/.bin/mapshaper

# Landkreise: nur Landflächen (GF=4), vereinfacht auf ~4 % der Stützpunkte
$MS -i "$D/VG250_KRS.shp" encoding=utf8 -filter 'GF==4' \
    -dissolve AGS copy-fields=GEN,BEZ,EWZ,LKZ \
    -proj wgs84 -simplify 4% keep-shapes \
    -rename-layers kreise \
    -o format=topojson quantization=1e5 data/kreise.topo.json

# Gemeinden als Punkte (Lage im Inneren der Fläche) mit Einwohnerzahl
$MS -i "$D/VG250_GEM.shp" encoding=utf8 -filter 'GF==4' \
    -dissolve AGS copy-fields=GEN,EWZ -proj wgs84 -points inner \
    -each 'lon=Math.round(this.x*1e4)/1e4, lat=Math.round(this.y*1e4)/1e4, KRS=AGS.slice(0,5)' \
    -o format=csv data/gemeinden.csv
