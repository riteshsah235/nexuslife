# Operator backup and restore drill

Status: scripts exercised against a throwaway local PostgreSQL 16 cluster with synthetic rows. Not yet run
against the production Neon database. No backup destination, role or key has been created.

## What was proven (24 November 2026, synthetic data)

- `scripts/backup.sh`: pg_dump custom format to a temp file, abort on connection failure, empty dump or missing
  `documents` table, then AES-256 (openssl, PBKDF2 600000) and a sha256 sidecar. Secrets come from files, not argv.
- `scripts/restore-check.sh`: verifies sha256, decrypts, lists the archive, optionally restores into a scratch database.
- Round trip: 500 synthetic rows restored; row count and an md5 over all rows matched the source.
- Failure paths: wrong passphrase fails (exit 1); a flipped byte fails the checksum; a truncated file with a
  recomputed checksum fails decryption; a bad database URL now aborts without writing a file.

## Limits

- The sha256 sidecar detects accidental damage only. Someone who can edit both files can replace them. AES-CBC
  has no built-in authentication. Keep the checksum separate from the dump if tamper evidence matters.
- Use a pg_dump whose major version is at least the server's. The drill used 16; confirm Neon's version first.
- Dumps include app-level ciphertext. Restoring them also needs the app's own key, which must be escrowed
  separately from the dump and the passphrase.
- Neon Free keeps only 6 hours of instant restore history and 1 GB of storage per project
  (neon.com/docs/introduction/plans), so it does not replace an off-host backup.

## Least-privilege plan (needs the owner's decisions)

1. A dedicated Neon role with SELECT only on the app tables; its connection string stored in the vault.
2. Encrypted dumps stored outside Render, Neon and git (owner-controlled storage).
3. A passphrase chosen by the owner. Saved vault secrets cannot be read back, so the owner must keep their own copy.
4. A restore drill into a free Neon branch before any encryption migration.
