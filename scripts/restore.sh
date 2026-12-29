#!/usr/bin/env bash
# Restore into a new isolated database. Never overwrite an existing target.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export COMPOSE_FILE="$PWD/infrastructure/compose/compose.yaml"
: "${BACKUP_SIGNER:?Set the trusted signing key fingerprint independently of the archive}"
[[ $BACKUP_SIGNER =~ ^[0-9A-F]{40}$ && $# == 1 && -f $1 ]] || exit 2
mkdir -p .devora
scratch=$(mktemp -d .devora/restore.XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT

# Verify the entire message before letting PostgreSQL interpret any SQL.
gpg --no-options --batch --no-auto-key-retrieve --status-fd 3 --output "$scratch/dump" \
  --decrypt -- "$1" 3>"$scratch/status"
awk -v signer="$BACKUP_SIGNER" '
  $1 == "[GNUPG:]" && $2 == "DECRYPTION_OKAY" { decrypted++ }
  $1 == "[GNUPG:]" && $2 == "VALIDSIG" { signatures++; valid = ($3 == signer) }
  $1 == "[GNUPG:]" && $2 ~ /^(REVKEYSIG|EXPKEYSIG|EXPSIG|BADSIG|ERRSIG)$/ { rejected=1 }
  END { exit !(decrypted == 1 && signatures == 1 && valid && !rejected) }
' "$scratch/status" || { echo "Rejected backup identity or encryption" >&2; exit 1; }

compose_db=(docker --host=unix:///var/run/docker.sock compose exec -T db)
target="devora_restore_$(openssl rand -hex 12)"
"${compose_db[@]}" createdb -U devora -T template0 "$target"
printf 'New isolated target %s\n' "$target" >&2
"${compose_db[@]}" pg_restore -U devora -d "$target" --no-owner --no-acl \
  --single-transaction --exit-on-error < "$scratch/dump"
"${compose_db[@]}" psql -X -q -v ON_ERROR_STOP=1 -U devora -d "$target" <<'SQL'
BEGIN;
UPDATE settings SET draining=true;
TRUNCATE sessions, oauth_states, github_repository_grants, intelligence_tasks;
COMMIT;
SQL
printf '%s\n' "$target"
