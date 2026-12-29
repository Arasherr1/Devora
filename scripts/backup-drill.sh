#!/usr/bin/env bash
# Deterministic contents and unique resource names. Only our own fixtures are removed.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export COMPOSE_FILE="$PWD/infrastructure/compose/compose.yaml"
compose_db=(docker --host=unix:///var/run/docker.sock compose exec -T db)
mkdir -p .devora
scratch=$(mktemp -d "$PWD/.devora/drill.XXXXXXXX")
export GNUPGHOME="$scratch"
source_db="devora_drill_$(openssl rand -hex 12)"
created=no
restored=''
archive=''
cleanup() {
  if [[ $restored =~ ^devora_restore_[0-9a-f]{24}$ ]]; then
    "${compose_db[@]}" dropdb -U devora "$restored"
  fi
  if [[ $created == yes ]]; then "${compose_db[@]}" dropdb -U devora "$source_db"; fi
  if [[ $archive == ".devora/backups/$source_db-"*.gpg ]]; then rm -f -- "$archive"; fi
  gpgconf --kill gpg-agent || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
gpg --batch --passphrase '' --quick-generate-key 'Disposable drill' ed25519 sign 1d
BACKUP_SIGNER=$(gpg --batch --with-colons --list-keys | awk -F: '$1 == "fpr" {print $10; exit}')
export BACKUP_SIGNER BACKUP_RECIPIENT="$BACKUP_SIGNER"
gpg --batch --passphrase '' --quick-add-key "$BACKUP_SIGNER" cv25519 encr 1d

"${compose_db[@]}" createdb -U devora -T template0 "$source_db"
created=yes
psql_cmd=("${compose_db[@]}" psql -X -qAt -v ON_ERROR_STOP=1 -U devora)
cat database/migrations/001_core.sql services/intelligence/schema.sql services/github/schema.sql \
  database/migrations/002_snapshots.sql database/migrations/003_run_grants.sql |
  "${psql_cmd[@]}" -d "$source_db" -1 -f -
"${psql_cmd[@]}" -d "$source_db" <<'SQL'
INSERT INTO users(name) VALUES ('Recovery fixture');
INSERT INTO sessions(user_id,digest,device,expires_at)
  SELECT id, 'test-only', 'fixture', now()+interval '1 hour' FROM users;
INSERT INTO workspaces(user_id,name,profile,runtime,template,state,initialized)
  SELECT id,'Fixture','small','storage','blank','suspended',true FROM users;
INSERT INTO files(workspace_id,path,content)
  SELECT id,'src.txt','Verified ✓' FROM workspaces;
SQL
archive=$(bash scripts/backup.sh "$source_db")
head -c 64 "$archive" > "$scratch/truncated.gpg"
if bash scripts/restore.sh "$scratch/truncated.gpg" > /dev/null 2>&1; then
  echo 'Invalid archive accepted' >&2; exit 1
fi
if BACKUP_SIGNER=0000000000000000000000000000000000000000 \
    bash scripts/restore.sh "$archive" > /dev/null 2>&1; then
  echo 'Wrong signer accepted' >&2; exit 1
fi
restored=$(bash scripts/restore.sh "$archive")
[[ $restored =~ ^devora_restore_[0-9a-f]{24}$ ]]
check='SELECT w.id, w.user_id, w.state, f.path, f.content, f.revision FROM workspaces w JOIN files f ON f.workspace_id=w.id'
original=$("${psql_cmd[@]}" -d "$source_db" -c "$check")
[[ $original == *'|suspended|src.txt|Verified ✓|'* ]]
[[ $original == "$("${psql_cmd[@]}" -d "$restored" -c "$check")" ]]
[[ $("${psql_cmd[@]}" -d "$restored" -c 'SELECT draining, (SELECT count(*) FROM sessions) FROM settings') == 't|0' ]]
echo 'Recovery drill passed. File and owner IDs, content, revision, suspended state, draining and session purge checked. Truncated data and wrong signer rejected.'
