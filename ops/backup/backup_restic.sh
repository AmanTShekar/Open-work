#!/usr/bin/env bash
# Encrypted Daily Backup Script for Nexus Workspace (PostgreSQL + Gitea) via Restic.
# Schedule via cron on your VM (e.g. daily 02:30 UTC):
#   30 2 * * * /opt/nexus/ops/backup/backup_restic.sh >> /var/log/nexus-backup.log 2>&1

set -euo pipefail

: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY (e.g. b2:my-bucket:nexus or s3:https://.../nexus-backups)}"
: "${RESTIC_PASSWORD:?Set RESTIC_PASSWORD before running backups}"

PG_CONTAINER="${PG_CONTAINER:-nexus-postgres}"
PG_USER="${POSTGRES_USER:-nexus}"
PG_DB="${POSTGRES_DB:-nexus}"
GITEA_CONTAINER="${GITEA_CONTAINER:-nexus-gitea}"

STAGE_DIR="$(mktemp -d /tmp/nexus-backup.XXXXXX)"
cleanup() {
  rm -rf "${STAGE_DIR}"
}
trap cleanup EXIT

echo "[$(date -u +%FT%TZ)] Dumping PostgreSQL database (${PG_DB})..."
if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -q "^${PG_CONTAINER}$"; then
  docker exec "${PG_CONTAINER}" pg_dump -U "${PG_USER}" -Fc "${PG_DB}" > "${STAGE_DIR}/nexus.pgdump"
elif [[ -n "${DATABASE_URL:-}" ]]; then
  pg_dump "${DATABASE_URL}" -Fc -f "${STAGE_DIR}/nexus.pgdump"
else
  echo "ERROR: Neither running docker container '${PG_CONTAINER}' nor DATABASE_URL found." >&2
  exit 1
fi

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -q "^${GITEA_CONTAINER}$"; then
  echo "[$(date -u +%FT%TZ)] Dumping Gitea repositories & config..."
  docker exec -u git "${GITEA_CONTAINER}" sh -c 'gitea dump -c /etc/gitea/app.ini -f /tmp/gitea-dump.zip || gitea dump -f /tmp/gitea-dump.zip' >/dev/null
  docker cp "${GITEA_CONTAINER}:/tmp/gitea-dump.zip" "${STAGE_DIR}/gitea-dump.zip"
  docker exec -u git "${GITEA_CONTAINER}" rm -f /tmp/gitea-dump.zip
fi

# Initialize repository once if not yet created
if ! restic snapshots >/dev/null 2>&1; then
  echo "[$(date -u +%FT%TZ)] Initializing new restic repository..."
  restic init
fi

echo "[$(date -u +%FT%TZ)] Uploading encrypted snapshot via restic..."
restic backup "${STAGE_DIR}" --tag nexus-daily

echo "[$(date -u +%FT%TZ)] Pruning old snapshots (keep 7d / 4w / 6m)..."
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune

echo "[$(date -u +%FT%TZ)] Encrypted backup complete."
