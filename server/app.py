"""Umfrage-Dienst der Fankarte (Stufe 5). Nur Python-Standardbibliothek.

Endpunkte (alle unter /api/):
  POST /api/stimme   {"plz": "45879", "verein": "schalke", "hp": "", "t": 4200}
                     -> 201 {"kreis": "05513", "name": "Gelsenkirchen"}
  GET  /api/stimmen  -> {"stand": "...", "gesamt": n, "kreise": {"05513": {"schalke": 12, ...}}}
  GET  /api/health   -> {"ok": true}

Datensparsamkeit:
  - Die PLZ wird sofort in den Landkreis umgerechnet und nicht gespeichert.
  - Gespeichert werden nur Landkreis, Verein und die volle Stunde der Abgabe
    (die Stunde dient nur dazu, Spam-Wellen gezielt löschen zu können).
  - IP-Adressen werden nie gespeichert. Für das Limit pro Absender wird die IP mit
    einem täglich neu gewürfelten Salz gehasht und nur im Arbeitsspeicher gehalten.

Spam-Schutz: Honeypot-Feld "hp" muss leer sein, das Formular muss mindestens
2 Sekunden offen gewesen sein ("t" in ms), höchstens 5 Stimmen pro Stunde und
20 pro Tag je Absender. Das ist bewusst einfach: gegen gezielte Angriffe hilft
später nur Moderation (siehe server/admin.py).

Start:
  python server/app.py                          nur API auf 127.0.0.1:8787
  python server/app.py --static .               API + Webseite (lokale Vorschau)
  Umgebungsvariablen: FANKARTE_DB (Pfad der SQLite-Datei), FANKARTE_HOST, FANKARTE_PORT,
  FANKARTE_TRUST_PROXY=1 (IP aus X-Forwarded-For lesen, nur hinter eigenem Reverse Proxy)
"""
import argparse
import collections
import csv
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import sys
import threading
import time
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("FANKARTE_DATA", ROOT / "data"))
DB_PATH = Path(os.environ.get("FANKARTE_DB", ROOT / "server" / "stimmen.sqlite"))
TRUST_PROXY = os.environ.get("FANKARTE_TRUST_PROXY") == "1"
ANDERE = "andere"  # "anderer Verein" zählt mit, gehört aber keinem der 59
MAX_BODY = 2048
LIMIT_HOUR, LIMIT_DAY = 5, 20
MIN_FILL_MS = 2000
CACHE_SECONDS = 60


# ---------- Stammdaten: PLZ -> Kreis, Vereine ----------
def load_reference():
    clubs = {r["id"] for r in csv.DictReader(open(DATA / "clubs.csv", encoding="utf-8"))}
    gem = {r["AGS"]: r for r in csv.DictReader(open(DATA / "gemeinden.csv", encoding="utf-8"))}
    # Eine PLZ kann mehrere Gemeinden berühren: es zählt der Kreis der einwohnerstärksten
    best = {}
    for r in csv.DictReader(open(DATA / "plz.csv", encoding="utf-8")):
        g = gem.get(r["AGS"])
        if g and (r["PLZ"] not in best or int(g["EWZ"]) > int(best[r["PLZ"]]["EWZ"])):
            best[r["PLZ"]] = g
    plz_kreis = {plz: g["KRS"] for plz, g in best.items()}
    topo = json.load(open(DATA / "kreise.topo.json", encoding="utf-8"))
    names = {g["properties"]["AGS"]: g["properties"]["GEN"] for g in topo["objects"]["kreise"]["geometries"]}
    return clubs | {ANDERE}, plz_kreis, names


CLUBS, PLZ_KREIS, KREIS_NAME = load_reference()


# ---------- Speicher ----------
class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("""CREATE TABLE IF NOT EXISTS stimmen (
            id INTEGER PRIMARY KEY, kreis TEXT NOT NULL, verein TEXT NOT NULL, stunde TEXT NOT NULL)""")
        self.lock = threading.Lock()
        self._cache = (0.0, b"")

    def add(self, kreis: str, verein: str):
        stunde = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:00Z")
        with self.lock:
            self.db.execute("INSERT INTO stimmen (kreis, verein, stunde) VALUES (?, ?, ?)", (kreis, verein, stunde))
            self._cache = (0.0, b"")

    def summary(self) -> bytes:
        with self.lock:
            ts, body = self._cache
            if time.time() - ts < CACHE_SECONDS and body:
                return body
            kreise = collections.defaultdict(dict)
            total = 0
            for kreis, verein, n in self.db.execute(
                    "SELECT kreis, verein, COUNT(*) FROM stimmen GROUP BY kreis, verein"):
                kreise[kreis][verein] = n
                total += n
            body = json.dumps({"stand": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                               "gesamt": total, "kreise": kreise}, ensure_ascii=False).encode()
            self._cache = (time.time(), body)
            return body


# ---------- Limit pro Absender (nur im Arbeitsspeicher) ----------
class RateLimit:
    def __init__(self):
        self.lock = threading.Lock()
        self.day, self.salt = None, b""
        self.hits = collections.defaultdict(list)

    def allow(self, ip: str) -> bool:
        now = time.time()
        today = time.strftime("%Y-%m-%d", time.gmtime(now))
        with self.lock:
            if today != self.day:  # neues Salz: gestrige Hashes lassen sich nicht mehr zuordnen
                self.day, self.salt = today, secrets.token_bytes(32)
                self.hits.clear()
            key = hmac.new(self.salt, ip.encode(), hashlib.sha256).hexdigest()
            hits = [t for t in self.hits[key] if now - t < 86400]
            if len(hits) >= LIMIT_DAY or sum(now - t < 3600 for t in hits) >= LIMIT_HOUR:
                self.hits[key] = hits
                return False
            hits.append(now)
            self.hits[key] = hits
            return True


def validate(payload):
    """Gibt (kreis, verein) zurück oder wirft ValueError mit deutscher Meldung."""
    if not isinstance(payload, dict):
        raise ValueError("Ungültige Anfrage.")
    if payload.get("hp"):
        raise PermissionError
    t = payload.get("t")
    if not isinstance(t, (int, float)) or t < MIN_FILL_MS:
        raise PermissionError
    plz = str(payload.get("plz", "")).strip()
    verein = str(payload.get("verein", "")).strip()
    if not (len(plz) == 5 and plz.isdigit()):
        raise ValueError("Bitte eine fünfstellige Postleitzahl angeben.")
    kreis = PLZ_KREIS.get(plz)
    if not kreis:
        raise ValueError("Diese Postleitzahl kennen wir nicht.")
    if verein not in CLUBS:
        raise ValueError("Bitte einen Verein aus der Liste wählen.")
    return kreis, verein


class Handler(SimpleHTTPRequestHandler):
    server_version = "fankarte"
    sys_version = ""
    store: Store
    limiter: RateLimit
    static: Path | None = None

    def log_message(self, fmt, *args):  # Zugriffslog ohne IP-Adressen
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def client_ip(self) -> str:
        if TRUST_PROXY and self.headers.get("X-Forwarded-For"):
            return self.headers["X-Forwarded-For"].split(",")[-1].strip()
        return self.client_address[0]

    def send_json(self, status: int, body: bytes | dict, extra=None):
        if isinstance(body, dict):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store" if status != 200 else f"public, max-age={CACHE_SECONDS}")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path.endswith("/api/stimmen"):
            return self.send_json(200, self.store.summary())
        if path.endswith("/api/health"):
            return self.send_json(200, {"ok": True})
        if not self.public(path):
            return self.send_json(404, {"fehler": "Nicht gefunden."})
        return super().do_GET()

    def do_HEAD(self):
        if not self.public(self.path.split("?")[0]):
            return self.send_json(404, {"fehler": "Nicht gefunden."})
        return super().do_HEAD()

    def public(self, path: str) -> bool:
        """Im Vorschau-Modus nur die Webseite ausliefern, nie server/, pipeline/ oder .git."""
        if self.static is None or ".." in path or "/." in path:
            return False
        return path == "/" or (path.count("/") == 1 and path.endswith(".html")) or path.startswith(("/web/", "/data/"))

    def do_POST(self):
        if not self.path.split("?")[0].endswith("/api/stimme"):
            return self.send_json(404, {"fehler": "Nicht gefunden."})
        if "application/json" not in self.headers.get("Content-Type", ""):
            return self.send_json(415, {"fehler": "Erwartet JSON."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if not 0 < length <= MAX_BODY:
            return self.send_json(413, {"fehler": "Anfrage zu groß."})
        try:
            kreis, verein = validate(json.loads(self.rfile.read(length)))
        except PermissionError:
            # Bots bekommen dieselbe Antwort wie Menschen, damit sie nichts lernen; gespeichert wird nichts
            return self.send_json(201, {"kreis": None})
        except json.JSONDecodeError:
            return self.send_json(400, {"fehler": "Ungültige Anfrage."})
        except ValueError as e:
            return self.send_json(400, {"fehler": str(e)})
        if not self.limiter.allow(self.client_ip()):
            return self.send_json(429, {"fehler": "Zu viele Stimmen von diesem Anschluss. Bitte später noch einmal."},
                                  {"Retry-After": "3600"})
        self.store.add(kreis, verein)
        return self.send_json(201, {"kreis": kreis, "name": KREIS_NAME.get(kreis, kreis)})


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--host", default=os.environ.get("FANKARTE_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("FANKARTE_PORT", "8787")))
    ap.add_argument("--static", help="Ordner der Webseite mitausliefern (lokale Vorschau)")
    args = ap.parse_args()
    Handler.store = Store(DB_PATH)
    Handler.limiter = RateLimit()
    if args.static:
        Handler.static = Path(args.static).resolve()
        os.chdir(Handler.static)
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Fankarte-Umfrage auf http://{args.host}:{args.port}/"
          + (" (mit Webseite)" if args.static else " (nur API)") + f", Datenbank {DB_PATH}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
