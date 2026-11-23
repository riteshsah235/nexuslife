# Workflow v1 rollout and recovery

This is a fixed, bounded read-only graph, not a model-generated planner. Code
chooses extract → calendar → draft → verify → policy → review. The graph supports
dependencies but executes serially. It does not add parallel workers, arbitrary
tools, accounts, scheduled delivery, or Google permissions.

## Data and effects

New runs opt in with `ENABLE_WORKFLOW_GRAPH=true`. Existing legacy runs remain
legacy. No schema migration or rewrite is required: v1 fields live in the run
document. Source text is quarantined through the existing extraction schema;
raw source text never chooses nodes or handlers. Each saved structured output
is checked again before reuse. Outputs are private but not encrypted at rest by
the application, matching existing mail/card storage. Export and workspace
removal include these run documents. Audit retention is unchanged.

Owner/event IDs and a fingerprint bind outputs to their source. Changing a
source stops resume and requires manual review, rather than silently mixing
versions. Three claim attempts bound a run. The durable queue adds exponential
backoff and a failed-job record. A run that hits its own attempt limit requires
operator investigation; the queue retry button does not reset that limit.

Only one current expiring claim can commit. A stale worker, cancelled queue job,
or cancelled run cannot checkpoint late output. Lease expiry can repeat pure
compute/provider reads, never a Google write. PostgreSQL makes local effects,
checkpoint and audit append atomic. JSON demo storage serializes mutations but
is not a transactional crash-safe substitute for PostgreSQL.

The read-only adapter rejects draft/sending flags. It always makes a local
pending review, never calls `createDraft` or `executeApproval`. Existing approval
execution has its own durable idempotency and uncertain-result reconciliation;
this change does not weaken or replace it. Calendar and policy are read again
at the review boundary, including after a pause. Stale time suggestions fail a
verification check. An approval card is still proposed text, not permission to
write to Gmail.

## Staged rollout

1. Run full tests, synthetic evaluations, database interruption/reopen tests,
   concurrent/expired-claim fencing, owner/source validation and cancellation.
2. Deploy code with flag false. Confirm health, signed-in account, data still
   present, and sending/drafts false. Record the revision.
3. Enable flag only for read-only deployment. No old run conversion, replay of
   completed mail, or fake records in a real workspace. Verify health and flags.
4. Observe new legitimately synced events as they arrive. Synthetic tests are
   evidence about implementation, not production/model accuracy.

## Rollback / pause

Set `ENABLE_WORKFLOW_GRAPH=false` and deploy the current code to the same URL.
Unfinished v1 runs remain persisted and are paused, not handed to the old
pipeline. New work uses the legacy pipeline. Re-enable to resume within the
attempt budget. Do not delete run documents or replay any uncertain external
action. Unknown graph versions fail closed. No database downgrade is needed.
The prior release reference is f15906cd4868a42d6a3a9c730c3289b3d2d525f5.

For a kill switch, cancel queue jobs and unfinished workflows; in-flight reads
may finish but their late local results cannot commit. Workspace removal uses
the existing job/connection checks and removes run checkpoints with other local
data. Provider revocation, identities and backup retention keep their existing
limits.
