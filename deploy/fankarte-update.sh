#!/bin/sh
# Holt neue Commits von GitHub. Webseite ist sofort live (read-only gemountet);
# bei Änderungen am Dienst oder an seinen Stammdaten wird der Container neu gebaut.
set -eu
cd "$(dirname "$0")/.."
old=$(git rev-parse HEAD)
git pull --ff-only --quiet
new=$(git rev-parse HEAD)
[ "$old" = "$new" ] && exit 0
echo "Fankarte: $old -> $new"
if git diff --name-only "$old" "$new" | grep -qE '^(server/|docker-compose\.yml|data/(clubs|gemeinden|plz)\.csv|data/kreise\.topo\.json)'; then
  docker compose up -d --build
fi
