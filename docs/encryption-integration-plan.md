# Encryption integration acceptance plan

This is an engineering plan, not a live migration instruction. The two staged
encryption adapters remain disconnected. Existing live privacy statements still apply.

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
retention key, production backup/restore exercise, hosted maintenance acceptance or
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

## Maintenance generation prototype

`maintenanceGate.js` is isolated engineering only. It serializes a durable
running/maintenance state under the existing PostgreSQL mutation lock. A worker
acquires a generation ticket before compute and must check it again inside every
commit transaction. Pause and resume each advance generation, so pre-pause work
cannot wake after resume and commit stale results. Maintenance batches require
the exact paused generation. Failure rolls back the batch while leaving the
pause intact. Separate gate objects share persisted state.

Three PostgreSQL tests cover stale-worker fencing before/after resume, exact
maintenance generation, atomic rollback and malformed-state rejection. At its first staging revision this
prototype was NOT integrated with HTTP handlers, ingress, OAuth callbacks, queue
claims or graph checkpoints. The later local integration is described below. Until every writer uses it, it is not a maintenance
barrier. It does not stop provider reads already in flight, produce a consistent
backup, authorize recovery/write loss, or make the current codecs safe to enable.

## Verified hosting documentation, account state still unresolved

On23November2026 current Neon documentation describes Free history as at most
sixhours capped at1GB of change history. Restore overwrites all databases on the
branch and interrupts its connections; it is not a merge. Manual snapshots are
listed as available, but snapshot storage is also priced, so availability is not
proof of zero cost. Current project plan/history/quota must be checked directly.
The signed-in console reached its project-list shell but rows remained loading
placeholders; no project state was confirmed and no branch/snapshot was created.

Render supports environment variables/secrets, but Free has no shell, one-off
jobs or persistent disk. Its filesystem is unsuitable for recovery copies.
Existing service dashboard remained blank during the bounded inspection. A
secured runner and key-recovery custody must be verified before provisioning or
migrating. No paid upgrade or new account has been shown necessary, and neither
is authorized by this plan.

Sources:
- https://neon.com/docs/postgres/backup-restore/history-window
- https://neon.com/docs/guides/backup-restore
- https://neon.com/faqs/free-plan-limits-and-quotas
- https://render.com/docs/configure-environment-variables
- https://render.com/docs/free

## Request/worker scoped wrapper and writer coverage

`maintenanceStore.js` now applies one generation ticket to every mutation method
of a request/worker-scoped facade. Three additional PostgreSQL tests compose it
with the unified encryption facade: all mutation methods reject stale tickets,
late ingress cannot insert event/job/audit, and pause during both v2 siblings
prevents every late checkpoint/card. Reads may finish; no claim is made that an
already-started provider read can be stopped. These are isolated tests only.

Do not make one global ticket at startup. Every request, OAuth callback, queue
job and startup recovery needs a ticket acquired before its asynchronous work;
every resulting write must pass the same ticket. A fresh ticket after a provider
wait would incorrectly revive stale results. Long-lived processing objects need
per-job scoped stores, not a single captured ticket.

Concrete server writer inventory from source review:
- Identity/session/OAuth state creation, callback consumption, user/delegation
  provisioning, fresh-step-up updates and sign-out/session replacement.
- Provider credential refresh and connection creation/disconnect. A refresh
  started before pause must not save credentials under a new generation.
- Gmail ingress snapshot/dedup/job/audit and processing settings/hourly enqueue,
  queue claim/settle/retry/cancel plus every graph checkpoint/review transaction.
- Rejection/run completion, task states, pack settings, memory CRUD, calendar
  file import/removal, workspace removal and audit appends.
- Inference attempt/call reservation/settlement and synthetic-check quotas.
- Boot recovery/reconciliation, including event enqueue and action recovery.

At revision40b8423, `server.js` and `processing.js` still captured the ordinary
store. The later request/tick integration described below now adopts maintenance
scoping, but hosted acceptance and the operator workflow remain incomplete. Before any live switch, add endpoint/queue/refresh/boot
integration tests, a fail-closed503maintenance response, a controlled operator
maintenance runner, and hosted isolated acceptance. Keep read-only health/login
status behavior intentional, and never put a generic write bypass in an HTTP
parameter. Pausing user writes is an availability change, not a silent cleanup.

## Request/tick integration, local acceptance

The current engineering slice replaces the server's captured ordinary store with
an async-context facade. Every routed request except health acquires one ticket
before handler work. All helpers, OAuth callbacks, refreshes, inference meters,
audit writes and transaction callbacks share that ticket. Unscoped writes fail
closed. Background ticks deliberately start a separate scope, rather than
inheriting the request that called kick. Nested scopes do not refresh a stale
ticket. Each tick handles at most one job. Schema setup is outside the gate and
must remain schema-only, not a content migration path.

A paused server keeps health and static assets available; API handlers return
retryable503before reading private records. Startup recovery defers while paused
and is retried before normal processing. No operator pause/resume HTTP endpoint
exists. A separate authorized control and migration runner is still unbuilt.
The raw store export is for local fixture setup only, not an application path.

Local PostgreSQL and HTTP tests cover concurrent async owners/generations,
transaction/audit writes, escaped and nested scopes, late queue ingress and
settlement, paused API behavior, provider refresh fencing, background scope
separation and single-run deferred startup recovery. A real local Node process
starts while paused with health available and recovery untouched. The local
JSON store is single-process and caches documents; this test is not evidence of
multi-instance production pause/resume. No hosted pause or production recovery
exercise has been performed. The encryption adapters remain disconnected.
This slice does not provision keys, validate a backup or authorize a migration.

## Paused migration coordinator, isolated only

`encryptedMigrationCoordinator.js` is an unconnected offline coordinator, not an
operator CLI or HTTP route. Each bounded content/audit batch and its coordinator
checkpoint commit under the exact paused generation. It rejects equal master
keys and never automatically resumes writes. Final verification runs in the
same locked PostgreSQL transaction and returns counts/hash-chain status only.
Reopening a completed migration rechecks all protected rows, so a saved complete
marker does not conceal a later rogue plaintext write. No plaintext reversal is
an implicit fallback.

Synthetic tests cover batch failure rollback, missing keys, durable restart,
remaining paused and restoring an isolated closed pre-migration database copy.
These local copies are not provider backup/restore evidence. Full audit scans
still occur per audit batch and final verification; largest real-size timing and
hosting transaction limits remain to be checked before a production window.
There is no key provisioning, backup creation, live migration command, production
data copy, changed retention policy or automatic activation in this module.

## Count/size readiness inventory, isolated only

`encryptionReadiness.js` requires the exact paused generation and scans under
one locked transaction. It reports counts, JSON byte sizes, key unwrap validity,
envelope/plaintext/unreadable counts and audit-chain status. It includes current
credential/memory/calendar encrypted fields as well as staged content/audit.
Errors become unreadable counts, never exception messages or row identifiers.
Neither wrapped keys nor decoded content leaves the result. The helper remains
unconnected, and no real workspace has been scanned with it. A real scan itself
would require a coordinated maintenance window; do not pause users just to fill
a report. These counts do not prove recovery custody, free quota or latency.
