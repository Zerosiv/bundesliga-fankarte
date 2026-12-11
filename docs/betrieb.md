# Betrieb auf dem eigenen Server (Stufe 5)

Ein Container liefert Webseite und Umfrage aus, nur auf `127.0.0.1:8787`. Davor steht ein
Reverse Proxy: erst `tailscale serve` (nur im Tailnet), später Caddy oder Tailscale Funnel
(öffentlich). Neue Versionen holt sich der Server per `git pull`. GitHub braucht keinen Zugang
zum Server.

## Lokale Vorschau (ohne Docker)

Im Repo-Ordner (Windows PowerShell genauso):

```
python server/app.py --static .
```

Dann `http://127.0.0.1:8787` öffnen. Die Stimmen landen in `server/stimmen.sqlite`
(nicht im Repo).

## Einrichtung auf dem Server

Voraussetzungen: Linux mit Docker samt Compose-Plugin, git, Tailscale.

1. Repo holen (privates Repo: vorher einen Read-only-Deploy-Key bei GitHub hinterlegen):
   ```
   sudo git clone https://github.com/Zerosiv/bundesliga-fankarte.git /srv/bundesliga-fankarte
   cd /srv/bundesliga-fankarte
   ```
2. Starten:
   ```
   sudo docker compose up -d --build
   curl -s http://127.0.0.1:8787/api/health
   ```
3. Im Tailnet freigeben (HTTPS mit `*.ts.net`-Zertifikat kommt von Tailscale):
   ```
   sudo tailscale serve --bg 8787
   ```
   Die Adresse zeigt `tailscale serve status`.
4. Automatisch aktualisieren (alle 5 Minuten):
   ```
   sudo cp deploy/fankarte-update.service deploy/fankarte-update.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now fankarte-update.timer
   ```
   Bei Änderungen an der Webseite ist sie sofort live. Bei Änderungen am Dienst oder an
   seinen Stammdaten baut das Skript den Container neu.

## Moderation und Sicherung

```
sudo docker compose exec fankarte python server/admin.py stats
sudo docker compose exec fankarte python server/admin.py stunden 2026-12-24
sudo docker compose exec fankarte python server/admin.py loeschen --von 2026-12-24T18:00Z --bis 2026-12-24T19:00Z --verein bvb
sudo docker compose exec fankarte python server/admin.py sicherung /var/lib/fankarte/sicherung.sqlite
sudo docker compose cp fankarte:/var/lib/fankarte/sicherung.sqlite ./
```

`loeschen` zeigt ohne `--ja` nur die Anzahl.

## Öffentlicher Start (Checkliste)

- [ ] `impressum.html` und `datenschutz.html` ausfüllen: alle gelb markierten Stellen,
      im Datenschutz Variante A oder B für Server-Logs wählen.
- [ ] Öffentlich machen, eine der beiden Varianten:
  - Eigene Domain: DNS-Eintrag auf den Server, `deploy/Caddyfile.example` übernehmen, Ports 80/443 öffnen.
  - Ohne Domain: `sudo tailscale funnel --bg 8787` (Adresse `*.ts.net`, keine offenen Ports).
- [ ] Limit pro Absender: Hinter Caddy `FANKARTE_TRUST_PROXY=1` in eine `.env` neben
      `docker-compose.yml` schreiben, dann `docker compose up -d`. Ob `tailscale serve`/`funnel`
      `X-Forwarded-For` setzt, ist ungeprüft. Ohne diesen Header teilen sich alle Besucher ein Limit
      (5 Stimmen pro Stunde), also vor dem Funnel-Start prüfen.
- [ ] Zugriffslogs des Proxys: ohne IP-Adressen oder mit kurzer Löschfrist, passend zum Datenschutztext.
- [ ] Sicherung einplanen (z. B. wöchentlich per Cron mit dem Befehl oben).

## Was der Dienst speichert

Nur Landkreis, Verein und volle Stunde je Stimme. Die PLZ wird beim Empfang in den Kreis
umgerechnet und verworfen. IP-Adressen werden nur für das Limit gehasht im Arbeitsspeicher
gehalten (Salz wechselt täglich). Das Zugriffslog des Dienstes enthält keine IP-Adressen.
Details im Kopf von `server/app.py`.
