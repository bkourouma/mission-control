#!/usr/bin/env bash
# Restauration de controle isolee : derniere sauvegarde SQLite et etat du superviseur.
# Execute sur le VPS ; aucun conteneur de production n'est arrete ni modifie.
set -euo pipefail
backup_dir="${MC_BACKUP_DIR:-/home/deployer/backups}"
state_volume=superviseur-seo-etat
backup="$(find "$backup_dir" -maxdepth 1 -type f -name 'mission-control-????-??-??.db' -printf '%f\n' | sort | tail -n 1)"
test -n "$backup" || { echo 'Aucune sauvegarde SQLite disponible.' >&2; exit 1; }
dashboard_image="$(docker inspect --format '{{.Image}}' mission-control)"
supervisor_image="$(docker inspect --format '{{.Image}}' superviseur-seo)"
docker volume inspect "$state_volume" >/dev/null
work="$(mktemp -d /tmp/mc-restauration-XXXXXX)"
case "$work" in /tmp/mc-restauration-*) ;; *) exit 1 ;; esac
trap 'rm -rf -- "$work"' EXIT
chmod 700 "$work"
cp -- "$backup_dir/$backup" "$work/restored.db"
chmod 600 "$work/restored.db"
cmp -- "$backup_dir/$backup" "$work/restored.db"
run=(docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true -u "$(id -u):$(id -g)")
# Copie figee issue de l'API .backup : immutable evite la creation de -wal/-shm sur le montage en lecture seule.
# https://www.sqlite.org/wal.html#read_only_databases
db_uri='file:/restore/restored.db?immutable=1'
integrity="$("${run[@]}" -v "$work:/restore:ro" --entrypoint sqlite3 "$dashboard_image" -readonly "$db_uri" 'PRAGMA integrity_check;')"
test "$integrity" = ok || { echo 'Integrite SQLite invalide.' >&2; exit 1; }
foreign_keys="$("${run[@]}" -v "$work:/restore:ro" --entrypoint sqlite3 "$dashboard_image" -readonly "$db_uri" 'PRAGMA foreign_key_check;')"
test -z "$foreign_keys" || { echo 'References SQLite invalides.' >&2; exit 1; }
echo "SQLite restauree depuis $backup : integrite et references OK."
"${run[@]}" -v "$work:/restore:ro" --entrypoint sqlite3 "$dashboard_image" -readonly "$db_uri" \
  'SELECT "migrations_appliquees", count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL; SELECT "sites", count(*) FROM Site; SELECT "recommandations", count(*) FROM SeoRecommendation;'
docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  -u 1000:1000 --tmpfs /tmp:rw,nosuid,nodev,size=256m \
  -v "$state_volume:/state:ro" --entrypoint bash "$supervisor_image" -euo pipefail -c '
  count="$(find /state -type f | wc -l)"
  test "$count" -gt 0 || { echo "Volume etat vide : recette non concluante." >&2; exit 1; }
  tar -C /state -czf /tmp/etat.tar.gz .
  mkdir /tmp/etat
  tar -C /tmp/etat -xzf /tmp/etat.tar.gz
  tar -C /tmp/etat -dzf /tmp/etat.tar.gz
  echo "Etat superviseur restaure et compare a son archive : $count fichiers."
'
echo 'Recette isolee terminee ; copies temporaires supprimees a la sortie.'
echo 'Perimetre : donnees SQLite et etat des lots. Ne valide ni dechiffrement des comptes, ni connexion Claude, ni PostgreSQL Umami.'
