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

## Encryption migration rehearsal on a scratch copy, 24 November 2026

Run on the restored real backup in a network-less scratch PostgreSQL (TLS, verify-full), not live. Script: `scripts/migrationRehearsal.mjs`. A throwaway retention key was used; nothing was kept.

- Paused the maintenance gate, inventoried: 3 workspace keys and 3 retained keys valid, 124 audit rows chain-valid, all content plaintext and readable.
- Migration finished in 10 batches. Afterwards events 20, runs 20, approvals 7, actions 1, audit 124 were all encrypted with 0 plaintext and 0 unreadable. Connections stayed encrypted.
- Decrypting through the encrypted store gave rows identical to the originals, for all five collections. Audit chain still valid (124). A second run changed nothing. A wrong key failed. Row counts were unchanged across all collections. The gate resumed to running.

Not proven: a live migration on Neon, production key custody, or the time it takes on larger data. Live migration stays unauthorized until the owner decides key custody.

## Scheduled summaries

`src/cycles.js` runs a morning and an evening summary once per local day per owner, with a 12 hour catch-up, 3 attempts and a 10 minute retry delay. It is off unless `ENABLE_CYCLES=true`, each owner also has to switch it on, and only in-app delivery exists. A tick endpoint (`POST /api/internal/cycles/tick`, bearer `CYCLE_TICK_SECRET` of 32+ characters) is for a future outside timer; without both it returns 404. Visiting `/api/notifications` also runs what is due for that owner. No email, push or timer is configured. Activation needs a timer choice and the two settings.

## What is and is not encrypted at rest (read before any migration decision)

Live today, as of d5efbe0:
- Encrypted per owner (workspace key, AES-GCM, in the app): Gmail connection tokens, saved memories, calendar busy windows, attachment reviews, context records, ledger snapshots, semantic indexes, and the new scheduled-summary notifications.
- Plaintext in the database today, and covered by the migration code that was rehearsed on a scratch copy: events (synced mail, including subject, sender and body text), runs, approvals (the draft cards), actions, and the audit log (the audit log uses a separate retained key).
- Plaintext and covered by neither: account email and name, task states (task ID and done or dismissed mark only, no titles), pack settings, scheduled-summary settings and run records (times and statuses only), jobs, delegation levels, processing settings, budgets, network metrics, passkey public records, sessions and OAuth state. Some of these hold metadata the owner would consider private. A decision on whether to extend coverage to them is open.
- The database host's own disk encryption is not something this app controls or verifies.

Scheduled summaries: when `ENABLE_CYCLES` is off (the live setting now) none are prepared and the settings card says so. When it is on, a summary is prepared only for an owner who has switched it on, and only when that owner opens the app (or an outside timer calls the tick endpoint, which is not set up).

Scheduled-summary claims were also tested against real PostgreSQL 18 (scratch, TLS, no network) with 12 concurrent calls over the 5-connection pool, three runs: always exactly one run record and one notification per owner and day (`test/cyclesPostgres.test.js`, skipped unless `CYCLES_PG_URL` is set, so it is one skipped test in the normal suite).
