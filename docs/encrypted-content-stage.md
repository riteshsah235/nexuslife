# Staged encrypted-content storage

Status: library and isolated synthetic tests only. Not imported by the server,
not enabled by an environment flag, and no online migration endpoint. The live
privacy disclosure remains unchanged. This does not mean existing mail is
field-encrypted, nor does it deliver KMS, confidential compute or zero knowledge.

## Coverage

The adapter encrypts whole event, run, approval and action documents with the
owner's existing wrapped data key. AES-256-GCM uses a fresh random 96-bit nonce
for each write. Additional authenticated data binds version, collection,
record ID, owner and routing identifiers. It leaves only record/owner and
external/event/run/approval IDs in plaintext for routing and deduplication.
IDs, row counts, relationships, timing at the database level and access
patterns remain visible. Users, jobs, processing settings, delegation settings,
and audit history are deliberately not covered by this stage. Memory, tokens
and imported busy windows keep their existing encryption.

Missing keys, authentication failure, unknown envelope versions, owner changes,
and relocated records fail closed. No plaintext fallback is used after an
envelope is detected. Legacy plaintext remains readable for a controlled mixed
migration. Do not wrap the store twice. The compatibility-write default is not
a rollback plan: encrypted records still require this reader.

The existing application master key is server-managed, not a cloud KMS key.
The application and anyone with both database and key access can decrypt.
No external provider, paid service or new account is introduced here.

## Exact replacements, not JSON merges

PgStore's transaction-only replacement replaces the entire JSON document.
Using a merge would retain old plaintext fields next to ciphertext. This is
regression tested against the actual embedded PostgreSQL engine. Matching a
non-routing field happens after decryption, not against nonexistent plaintext
columns. This keeps correctness but can be expensive; it is not an indexed
semantic or full-text search solution.

## Offline migration and reversal

`rewriteContent` is a library call with an explicit boolean direction. It is
not a command-line tool, HTTP endpoint or scheduled task. One PostgreSQL
transaction rewrites the selected protected collections and validates each
candidate. A missing key or invalid envelope aborts the entire transaction.
Decrypting back to legacy documents is an explicit reversal and restores
plaintext, so it is not a privacy-preserving rollback.

The full-transaction helper scans the selected collections and holds the existing
exclusive mutation lock. It is appropriate for small isolated acceptance data,
not an approved production migration procedure. Do not run it against live
records at this stage. A live rollout still needs a secured backup/restore
exercise, complete key inventory, maintenance/write coordination, performance checks, and an audited
server integration. A revert to older code cannot read ciphertext. Preserve a
compatible reader throughout any future rollback. Do not alter live claims
before migration and restart checks pass.

Audit rows are not rewritten. Their existing hash chain is verified before and
after synthetic migrations and deletion tests. Encrypting audit history will
need a separate design: deleting user keys while retaining audit verification
cannot be claimed solved by this adapter.

## Evidence and limits

Synthetic tests cover exact round trips, ciphertext inspection, nonce variation,
route/owner/ciphertext/version tampering, wrong/missing master and user keys,
legacy/encrypted mixtures, transactional migration reversal and rollback,
functional updates/upserts/deduplication, owner-filtered export/deletion, audit
continuity, the fixed graph adapter, and database close/reopen.

These tests do not prove production migration safety, independent security
review, distributed throughput, backup erasure, provider retention or any
regulatory compliance target. No real private message is copied into fixtures.

## Bounded migration prototype

`rewriteContentBatch` adds a maximum 50-record batch with PostgreSQL ordinal
cursor and durable definition-bound checkpoint. Records and checkpoint commit
in the same transaction. Repeating a completed migration returns its checkpoint;
a changed direction or invalid checkpoint fails closed. A reversal uses a new
migration ID. No private message text or encryption key goes into checkpoints.
It is still offline library code, not wired into a live route or startup.

This does not coordinate concurrent writers. Stop all legacy plaintext writers
and use a compatible reader/writer during the whole maintenance window. Records
inserted into a collection after its cursor has completed are outside that pass.
The caller must check all protected rows after completion before claiming that
migration finished. Crash-resume tests establish checkpoint behavior, not a
production backup, maintenance or independent acceptance procedure.

A separate retained-audit prototype now exists in `retainedAuditStore.js` (see
`audit-encryption-stage.md`). It remains independent and disconnected too. The
content and retained-audit wrappers have not been composed or integrated with
the server; their individual tests do not establish combined adapter/transaction
compatibility. A future unified integration must preserve PgStore transaction
identity, exact replacement, bounded scanning and both key domains together.
