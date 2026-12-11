"""Moderation der Umfrage: Überblick und Löschen von Spam-Wellen.

  python server/admin.py stats                      Stimmen je Tag und die größten Kreise
  python server/admin.py stunden 2026-12-11         Stimmen je Stunde an einem Tag
  python server/admin.py sicherung /pfad/stimmen-backup.sqlite   konsistente Kopie im laufenden Betrieb
  python server/admin.py loeschen --von 2026-12-11T20:00Z --bis 2026-12-11T21:00Z [--kreis 05513] [--verein bvb] [--ja]

Ohne --ja zeigt "loeschen" nur, wie viele Stimmen betroffen wären.
Datenbank: FANKARTE_DB oder server/stimmen.sqlite
"""
import argparse
import os
import sqlite3
from pathlib import Path

DB = Path(os.environ.get("FANKARTE_DB", Path(__file__).resolve().parent / "stimmen.sqlite"))


def main():
    ap = argparse.ArgumentParser(description="Moderation der Fankarten-Umfrage")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("stats")
    s = sub.add_parser("stunden")
    s.add_argument("tag", help="JJJJ-MM-TT (UTC)")
    b = sub.add_parser("sicherung")
    b.add_argument("ziel")
    d = sub.add_parser("loeschen")
    d.add_argument("--von", required=True, help="erste Stunde, z. B. 2026-12-11T20:00Z")
    d.add_argument("--bis", required=True, help="letzte Stunde (einschließlich)")
    d.add_argument("--kreis")
    d.add_argument("--verein")
    d.add_argument("--ja", action="store_true", help="wirklich löschen")
    a = ap.parse_args()
    db = sqlite3.connect(DB)

    if a.cmd == "stats":
        print("Gesamt:", db.execute("SELECT COUNT(*) FROM stimmen").fetchone()[0])
        print("\nJe Tag:")
        for tag, n in db.execute("SELECT substr(stunde,1,10), COUNT(*) FROM stimmen GROUP BY 1 ORDER BY 1 DESC LIMIT 14"):
            print(f"  {tag}  {n}")
        print("\nGrößte Kreis/Verein-Paare:")
        for k, v, n in db.execute("SELECT kreis, verein, COUNT(*) FROM stimmen GROUP BY 1,2 ORDER BY 3 DESC LIMIT 15"):
            print(f"  {k}  {v:<14} {n}")
    elif a.cmd == "sicherung":
        with sqlite3.connect(a.ziel) as dst:
            db.backup(dst)
        print("Gesichert nach", a.ziel)
    elif a.cmd == "stunden":
        for st, k, v, n in db.execute("""SELECT stunde, kreis, verein, COUNT(*) FROM stimmen WHERE stunde LIKE ?
                                         GROUP BY 1,2,3 ORDER BY 1, 4 DESC""", (a.tag + "%",)):
            print(f"  {st}  {k}  {v:<14} {n}")
    else:
        where, args = "stunde BETWEEN ? AND ?", [a.von, a.bis]
        if a.kreis:
            where += " AND kreis = ?"
            args.append(a.kreis)
        if a.verein:
            where += " AND verein = ?"
            args.append(a.verein)
        n = db.execute(f"SELECT COUNT(*) FROM stimmen WHERE {where}", args).fetchone()[0]
        if not a.ja:
            print(f"{n} Stimmen würden gelöscht. Zum Löschen --ja anhängen.")
            return
        db.execute(f"DELETE FROM stimmen WHERE {where}", args)
        db.commit()
        print(f"{n} Stimmen gelöscht.")


if __name__ == "__main__":
    main()
