#!/usr/bin/env bash
set -euo pipefail

# Daily PostgreSQL backup script for PrintGo production Compose stack.
# Example crontab (02:30 AM daily):
#   30 2 * * * /opt/printgo/deploy/scripts/backup-db.sh >> /var/log/printgo-backup.log 2>&1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/.env}"
BACKUP_DIR="${BACKUP_DIR:-/opt/printgo/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date -u +%Y%m%d_%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/printgo_${TIMESTAMP}.sql.gz"

echo "[$TIMESTAMP] Creating PostgreSQL backup -> $OUT_FILE"
docker compose --env-file "$ENV_FILE" -f "$DEPLOY_DIR/docker-compose.prod.yml" exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-printgo}" "${POSTGRES_DB:-printgo_prod}" | gzip > "$OUT_FILE"

if [ ! -s "$OUT_FILE" ]; then
  echo "Backup failed: empty output file." >&2
  exit 1
fi

# Optional offsite sync to S3 / Cloudflare R2 if AWS CLI and BACKUP_S3_URI are configured
if [ -n "${BACKUP_S3_URI:-}" ] && command -v aws >/dev/null 2>&1; then
  ENDPOINT_ARGS=()
  if [ -n "${S3_ENDPOINT:-}" ]; then
    ENDPOINT_ARGS=(--endpoint-url "$S3_ENDPOINT")
  fi
  aws s3 cp "$OUT_FILE" "$BACKUP_S3_URI/" "${ENDPOINT_ARGS[@]}"
  echo "[$TIMESTAMP] Uploaded backup to $BACKUP_S3_URI"
fi

# Prune local backups older than RETENTION_DAYS
find "$BACKUP_DIR" -name 'printgo_*.sql.gz' -type f -mtime +"$RETENTION_DAYS" -delete
echo "[$TIMESTAMP] Backup completed cleanly."
