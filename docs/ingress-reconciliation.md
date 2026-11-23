# Read-only ingress reconciliation

The provider read window is unchanged: latest ten inbox message IDs in the past
seven days. This is not complete inbox history, push delivery or a Pub/Sub
implementation. No new account, scope, watch or background service is added.

A new message snapshot, its local processing job and ingestion audit entry now
commit in one PostgreSQL transaction. Duplicate provider IDs within an owner
produce one event, one job and one ingestion audit. A disconnected owner or
cancelled/expired sync queue claim cannot commit data after a read returns.
Synthetic tests force queue insertion failure and verify that neither the event
nor audit survives without its processing job.

Before the same bounded sync, reconciliation examines at most fifty already-saved
Gmail events that are not processed and recreates only absent jobs. It does not
refetch their messages, change source snapshots, reopen completed/failed/cancelled
jobs, or bypass the workflow's retry budget. Failed work remains a review/retry
choice. Historical duplicate or stranded records outside that bound are not
claimed repaired. The hourly schedule and awake-only/free-host limits remain.

This stage reduces local event-to-queue gaps. It does not prove exactly-once
provider delivery, automatic recovery from every historical failure or complete
mail coverage. JSON sample storage serializes but does not offer PostgreSQL
multi-record crash atomicity. No fake message was inserted into a real workspace
for acceptance; tests use isolated synthetic PostgreSQL data.
