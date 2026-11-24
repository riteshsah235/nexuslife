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
- Use a pg_dump whose major version is at least the server's. Neon runs PostgreSQL 18.7, so the real backup used pg_dump 18.7.
- Dumps include app-level ciphertext. Restoring them also needs the app's own key, escrowed separately.
- The real backup was taken with a SELECT-only Neon role. Restore was proven only into a scratch local database, never into Neon, Render or Firebase.
- Neon Free keeps only 6 hours of instant restore history and 1 GB per project
  (neon.com/docs/introduction/plans), so it does not replace an off-host backup.

## Least-privilege plan (needs the owner's decisions)

1. A dedicated Neon role with SELECT only on the app tables; its connection string stored in the vault.
2. Encrypted dumps stored outside Render, Neon and git (owner-controlled storage).
3. A passphrase chosen by the owner. Saved vault secrets cannot be read back, so the owner must keep their own copy.
4. A restore drill into a free Neon branch before any encryption migration.

## Real backup and scratch restore, 24 November 2026

What exists: an encrypted dump of the production database (242 documents), the encrypted Render settings (19
variables, including the app key), the encrypted Firebase password-hash settings and the encrypted Firebase user
export (1 account). All are in an owner-controlled private Drive folder, with checksums.

What was proven, on a local scratch copy with no internet access:

- `pg_restore` of the dump into PostgreSQL 18.7 exited 0. 242 rows, the sequence at 345, 3 indexes, no null ids.
- The saved app key unwrapped all 3 users' data keys and decrypted the stored Gmail connection tokens. A wrong key
  failed for all 3 (`scripts/recoveryCheck.mjs`, tested in `test/recoveryCheck.test.js`).
- The exported Firebase user id and email match a restored application user record.
- The application started against the restored database over a TLS connection with full certificate checks.

What was not proven:

- That the exported Firebase password hash would let the user sign in again after an import. The Firebase Auth
  emulator does not do real hashing and cannot use production hash settings
  (github.com/firebase/firebase-tools/issues/3750). A real import needs the live project, and an offline check needs
  the account password. The owner declined the offline check. Neither is planned.
- A Render redeploy from the saved settings, and a restore into Neon.
- The live login path, because the scratch run had Firebase and Google switched off.

Keep your own copy of the backup passphrase. The restore needs it, and nobody can read it back from storage.
