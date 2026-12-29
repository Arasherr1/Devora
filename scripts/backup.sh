#!/usr/bin/env bash
# Local Compose only. Only a successful dump and encryption may publish a backup.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export COMPOSE_FILE="$PWD/infrastructure/compose/compose.yaml"
: "${BACKUP_SIGNER:?Set the full signing key fingerprint}"
: "${BACKUP_RECIPIENT:?Set the full recovery key fingerprint}"
[[ $BACKUP_SIGNER =~ ^[0-9A-F]{40}$ && $BACKUP_RECIPIENT =~ ^[0-9A-F]{40}$ ]] || exit 2
database=${1:-devora}
[[ $database =~ ^(devora|devora_drill_[0-9a-f]{24})$ ]] || exit 2

mkdir -p .devora/backups
scratch=$(mktemp -d .devora/backups/write.XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
archive=".devora/backups/${database}-$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 6).gpg"

docker --host=unix:///var/run/docker.sock compose exec -T db pg_dump -U devora \
  --format=custom --no-acl --no-owner --lock-wait-timeout=10s \
  --exclude-table-data=public.sessions --exclude-table-data=public.oauth_states \
  --exclude-table-data=public.github_repository_grants \
  --exclude-table-data=public.intelligence_tasks "$database" |
  gpg --no-options --batch --no-auto-key-retrieve --trust-model always \
    --local-user "$BACKUP_SIGNER!" --recipient "$BACKUP_RECIPIENT" \
    --output "$scratch/archive" --sign --encrypt
ln -- "$scratch/archive" "$archive"
printf '%s\n' "$archive"
