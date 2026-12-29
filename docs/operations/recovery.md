# Local PostgreSQL recovery

Use the repository's private Compose service on a trusted Linux machine. These scripts use Bash, OpenSSL, GnuPG 2.4 and the local Docker socket at `/var/run/docker.sock`. Set `POSTGRES_PASSWORD` and, if overridden, `COMPOSE_PROJECT_NAME` for the running service. Never pass credentials on a command line. Run from the repository root with a trusted checkout, isolated from workspace code.

## Exercise the recovery path

```sh
bash scripts/backup-drill.sh
```

The drill creates a uniquely named database from template0, loads the schema and inserts a suspended workspace with a UTF-8 file and a session. It generates disposable keys in a private directory, signs and encrypts a custom PostgreSQL archive, rejects a truncated archive and a mismatched signer, then restores to a new database. It compares owner and workspace IDs, path, content, revision and state, and checks that the restored scheduler is draining and sessions are empty. It cleans up only its own fixtures. Check the exit status and investigate any interrupted cleanup. The drill applies the SQL directly and does not test the migration ledger. Validate migrations separately.

## Back up and recover local data

1. Use independent, operator-controlled signing and recovery keys. Obtain both uppercase, 40-character OpenPGP fingerprints through a trusted channel. Set `BACKUP_SIGNER` to the exact signing key and `BACKUP_RECIPIENT` to the recovery certificate with an encryption subkey. The backup keyring needs signing access and the recipient's public key. The recovery keyring needs decryption access and the trusted signer's public key. Unlock hardware tokens or the agent separately. Never store private keys in this repository. The disposable drill shares a single certificate only for testing.
2. Run `bash scripts/backup.sh`. Record the resulting path, time, commit and migration version in a trusted inventory. The command streams a consistent dump into GnuPG and publishes the encrypted file under `.devora/backups` only on success. Protect and independently retain encrypted copies and recovery keys. Apply deletion requests and retention limits to copies as well as live data.
3. Stop any control plane targeting the recovery environment. Confirm the archive matches the expected inventory and recovery point. Trust only archives produced by an approved operator from a trusted database. A signed PostgreSQL dump can still contain executable SQL. Check free space for the plaintext dump, database and WAL.
4. Run `bash scripts/restore.sh path/to/backup.gpg`. Supply the trusted `BACKUP_SIGNER` independently of the archive. The script verifies decryption and signer identity before executing any SQL. It creates a fresh database, restores in one transaction, excludes ownership and grants, clears session and authorization data and sets the drain flag. It prints the database name on success. On failure, quarantine the new target if created. Never switch traffic based on a partial restore.
5. Verify checksummed migrations against the recovered database with `pnpm db:migrate` and a private `DATABASE_URL` pointing to the new name. Review account privileges, deletion history, quotas, file revisions and workspace states. Reconcile volumes and reservations on an isolated node before starting the API. Draining prevents new admissions but startup reconciliation can still affect existing compute instances. Test login, file reads, tenant denial and suspension with authorized fixtures. Keep the previous environment intact until a separately approved cutover. Roll back by stopping writes and retaining or restoring the previous consistent database and volume set together.

## Limits

The backup covers PostgreSQL metadata and storage-mode files. It excludes sessions, OAuth flows, GitHub repository grants and short-lived AI task data, including checkpoints. It omits Docker volumes, object storage, role definitions, embedded PGlite, device drafts and process memory. Local accounts cannot sign back in after session removal. A deployment needs a separate, approved account recovery mechanism. Use an encrypted filesystem for `.devora`. Restoration temporarily writes plaintext inside a private directory there. Inspect for remnants after a crash. A local drill gives no evidence of off-host durability, point-in-time recovery, production key custody, or a guaranteed recovery time.
