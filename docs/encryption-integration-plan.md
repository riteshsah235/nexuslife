# Encryption integration acceptance plan

This is an engineering plan, not a live migration instruction. The two staged
adapters remain disconnected. Existing live privacy statements still apply.

## Required integration shape

Do not stack the current wrappers as-is. They do not expose identical transaction
capabilities, and content updates require exact replacement on the underlying
transaction. Use one facade with an explicit underlying PgStore transaction and
shared routing dispatch for protected workspace content and retained audit.
Transaction callbacks must receive the same encryption-aware facade. Legacy
plain readers/writers cannot remain active once any ciphertext is written.

Credentials, memories and calendar windows retain their current workspace key
domain. Events, runs, approvals and actions join it. Audit uses its own retained
per-owner data keys, wrapped under a distinct retention master key. Do not put
that key in source code, logs, export files or ordinary user records. Prove that
workspace removal does not remove audit keys, and state that retained audit is
not erased. Account recreation must not accidentally inherit another owner's
retained key or grant access to deleted workspace data.

## Before a production maintenance window

- Inventory protected collections, plaintext/ciphertext counts and every required
  workspace/retained key by opaque identifier. Missing keys block affected rows.
  Inventory reports contain counts and statuses, never secrets or private bodies.
- Provision distinct retention-key custody through existing approved hosting,
  without new service/account or paid features. Keep a secured recovery copy
  separate from the database. Verify access, not merely variable presence.
- Make a host-supported consistent backup and restore into an isolated authorized
  database, then verify content round trips, key accessibility and audit chain.
  Local synthetic database copy tests are not evidence for this step.
- Stop scheduler, ingress, interactive mutations and stale workers across all
  instances. Retain compatible readers. Locks for individual batches do not
  establish a maintenance window across requests/processes.
- Benchmark largest actual row/count shapes using redacted size/count metadata.
  Decrypt/filter scans can be expensive. Current audit helper verifies the whole
  chain each batch and must not be mistaken for bounded total work.

## During and after migration

Migrate exact replacements with atomic checkpoints, explicit direction and fixed
collection set. Resume after failure only from a validated checkpoint, never an
in-memory counter. Verify all rows after the cursor pass, including rows inserted
after a completed collection, and verify the original hash chain without rewriting
hashes. Confirm no plaintext copies remain in the active protected documents.
Database backups/provider logs and existing external model processing have their
own retention; ciphertext in current rows cannot erase those copies.

Restart with compatible readers and writers, then verify owner isolation,
existing saved-source previews, source checklist, approvals, job retries,
calendar/free-busy behavior, exports, workspace removal and retained audit.
Rollback is pause plus compatible reader, or an explicit rehearsed restore with
its write-loss consequences. Decrypting rows to plaintext is a deliberate privacy
reversal, not an automatic rollback. Only update user-facing encryption claims
after these checks pass and retained-data caveats are accurate.

## Current blockers, engineering rather than user flag approval

A unified facade now exists as an isolated prototype (below). No production
retention key, production backup/restore exercise, maintenance coordination or
hosted encryption acceptance exists. Therefore no
live encryption enablement or rewrite is currently safe. Continue isolated
integration tests and size/performance review without changing real records.


## Unified facade prototype

`encryptedWorkspaceStore.js` routes content and audit codecs to one explicit
underlying PostgreSQL transaction. It rejects equal workspace/retention master
keys. It does not add a server import, flag or migration route. Six synthetic
PostgreSQL tests exercise v2 checkpoints/card/audit, ingress and queue dedup,
transaction rollback, owner export/removal, separate key persistence, mixed
migration and final verification, restart and isolated closed-backup restore.

`verifyEncryptedWorkspace` scans 25 rows per page, decrypts each protected row,
counts envelopes/plaintext and verifies the audit chain. It returns counts only,
not keys, IDs or message text. This is a full offline scan, not bounded total
work and not a consistent snapshot unless the caller supplies a coordinated
transaction/maintenance context. Late plaintext insertion after a completed
cursor pass is detected by a fresh verification pass in tests. Never interpret
its local success as live migration, backup erasure or independent security
acceptance.
