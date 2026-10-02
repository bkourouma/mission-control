#!/usr/bin/env bash
# Sauvegarde à chaud de la base SQLite de Mission Control (cron : tous les jours à 03:17). Garde 14 jours.
# ⚠ Ne sauvegarde PAS ENCRYPTION_KEY (dans .env) : conserve-la ailleurs, sans elle les comptes email enregistrés sont illisibles.
set -euo pipefail
DEST="${MC_BACKUP_DIR:-/home/deployer/backups}"
mkdir -p "$DEST"
stamp="$(date +%F)"
docker exec mission-control sqlite3 /app/data/mission-control.db ".backup /app/data/backup.tmp"
docker cp mission-control:/app/data/backup.tmp "$DEST/mission-control-$stamp.db"
docker exec mission-control rm -f /app/data/backup.tmp
chmod 600 "$DEST/mission-control-$stamp.db"
find "$DEST" -name 'mission-control-*.db' -mtime +14 -delete
echo "$(date -Is) sauvegarde : $DEST/mission-control-$stamp.db ($(du -h "$DEST/mission-control-$stamp.db" | cut -f1))"
