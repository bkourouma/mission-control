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

# Historique des visites (Umami, PostgreSQL) : export SQL compressé. Écrit dans un fichier temporaire pour ne jamais garder une sauvegarde tronquée.
if docker ps --format '{{.Names}}' | grep -qx umami-db; then
  umami_dump="$DEST/umami-$stamp.sql.gz"
  if docker exec umami-db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' | gzip > "$umami_dump.tmp"; then
    mv "$umami_dump.tmp" "$umami_dump"
    chmod 600 "$umami_dump"
    find "$DEST" -name 'umami-*.sql.gz' -mtime +14 -delete
    echo "$(date -Is) sauvegarde : $umami_dump ($(du -h "$umami_dump" | cut -f1))"
  else
    rm -f "$umami_dump.tmp"
    echo "$(date -Is) ✗ sauvegarde d'Umami échouée" >&2
    exit 1
  fi
fi
