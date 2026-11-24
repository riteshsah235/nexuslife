# Operator backup and restore drill

Status: drilled on synthetic data only.

## What was proven (24 November 2026, synthetic data)

`scripts/backup-drill.sh` runs everything below against a throwaway local PostgreSQL 16 cluster
(`SCRATCH_ADMIN_URL`), using the app's real `documents` schema. Last run: 8 of 8 PASS.

- backup written; restore into a scratch database matched the source (500 rows, md5 over all rows)
- wrong passphrase rejected
- archive modified AND sha256 sidecar recomputed: rejected, and the target database stayed untouched
- truncated archive with recomputed sidecar: rejected
- single-byte modifications at four offsets: all four rejected
- bad database URL: backup aborts and writes no file

Encryption is GnuPG 2.2 symmetric AES-256 (OpenPGP, integrity-protected with MDC, SHA-512 iterated S2K),
a vetted format. The sha256 sidecar is only a convenience check; integrity rests on the encryption format.
`backup.sh` also aborts on a failed dump, an empty dump or a dump without the `documents` table.

## Limits

- Integrity is bound to the passphrase: anyone who holds it can forge a valid archive. Keep it with the owner only.
- Replacement or rollback to an older valid backup is not detected. Keep a dated log of backups elsewhere.
- Use a pg_dump whose major version is at least the server's. The drill used 16; confirm Neon's version first.
- Dumps include app-level ciphertext. Restoring them also needs the app's own key, escrowed separately.
- Not run against the production Neon database. Not production-ready until a role, a destination and a
  passphrase exist and a restore drill into a Neon branch has passed.
- Neon Free keeps only 6 hours of instant restore history and 1 GB per project
  (neon.com/docs/introduction/plans), so it does not replace an off-host backup.

## Least-privilege plan (needs the owner's decisions)

1. A dedicated Neon role with SELECT only on the app tables; its connection string stored in the vault.
2. Encrypted dumps stored outside Render, Neon and git (owner-controlled storage).
3. A passphrase chosen by the owner. Saved vault secrets cannot be read back, so the owner must keep their own copy.
4. A restore drill into a free Neon branch before any encryption migration.
