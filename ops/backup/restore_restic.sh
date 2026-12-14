#!/usr/bin/env bash
# Encrypted Snapshot Restore & Verification Drill Script for Nexus Workspace.
# Usage: ./restore_restic.sh [snapshot_id|latest] [target_postgres_db]

set -euo pipefail

: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY}"
: "${RESTIC_PASSWORD:?Set RESTIC_PASSWORD}"

SNAPSHOT="${1:-latest}"
PG_CONTAINER="${PG_CONTAINER:-nexus-postgres}"
PG_USER="${POSTGRES_USER:-nexus}"
TARGET_DB="${2:-nexus_restore_test}"

if ! [[ "${TARGET_DB}" =~ ^[a-zA-Z0-9_]+$ ]]; then
  echo "ERROR: Invalid target database name '${TARGET_DB}' (alphanumeric and underscore only)." >&2
  exit 1
fi

RESTORE_DIR="$(mktemp -d /tmp/nexus-restore.XXXXXX)"
cleanup() {
  rm -rf "${RESTORE_DIR}"
}
trap cleanup EXIT

echo "[$(date -u +%FT%TZ)] Restoring restic snapshot '${SNAPSHOT}' into ${RESTORE_DIR}..."
restic restore "${SNAPSHOT}" --target "${RESTORE_DIR}"

PG_DUMP_FILE="$(find "${RESTORE_DIR}" -name "nexus.pgdump" -type f | head -n 1)"
if [[ -z "${PG_DUMP_FILE}" ]]; then
  echo "ERROR: nexus.pgdump not found inside restored snapshot." >&2
  exit 1
fi

echo "[$(date -u +%FT%TZ)] Restoring dump into test DB '${TARGET_DB}'..."
docker exec -i "${PG_CONTAINER}" psql -U "${PG_USER}" -d postgres -c "DROP DATABASE IF EXISTS ${TARGET_DB};"
docker exec -i "${PG_CONTAINER}" psql -U "${PG_USER}" -d postgres -c "CREATE DATABASE ${TARGET_DB};"
docker exec -i "${PG_CONTAINER}" pg_restore -U "${PG_USER}" -d "${TARGET_DB}" --no-owner --no-acl < "${PG_DUMP_FILE}"

echo "[$(date -u +%FT%TZ)] Running row-count sanity check..."
docker exec -i "${PG_CONTAINER}" psql -U "${PG_USER}" -d "${TARGET_DB}" -c \
  "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM work_groups) AS work_groups, (SELECT COUNT(*) FROM tasks) AS tasks, (SELECT COUNT(*) FROM assets) AS assets;"

echo "[$(date -u +%FT%TZ)] Backup restore verification succeeded cleanly!"
