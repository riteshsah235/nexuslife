# Parallel workflow stage: design, not enabled

The current v1 graph is deliberately serial. Do not change its definition or
interpret persisted completed/output arrays under a different graph. New
parallel behavior needs a versioned v2 definition and must leave v1 resumable.

A useful bounded fork is after structured extraction: source checklist and
calendar availability are independent. Drafting waits for calendar results;
review waits for checklist, draft, verification and current policy. This is not
an adaptive model planner. Code chooses a fixed graph, source/model fields
never select workers, capabilities, recipients or destinations.

Each run still has a single expiring fenced execution claim and at most two
concurrent pure read/compute handlers. A handler receives only immutable copies
of declared predecessor outputs. It cannot access sibling output or transaction
objects. Calendar gets the approved free/busy service only; checklist gets the
same single saved source; neither gets Gmail write/send. A rejected result must
not free another handler to bypass dependencies.

Each successful node commits its local effects, checkpoint and audit together
under the live run/queue claim. The transaction rereads source fingerprint,
owner, cancellation, lease and current completion set. Late workers after
cancellation or replacement cannot commit. Concurrent siblings merge against the
latest persisted output map, never a stale whole-run copy. Results are validated
before commit and again on restart. Retry skips completed validated siblings and
only repeats missing pure work, within the existing bounded attempts.

If one sibling fails while another runs, wait for both to settle before releasing
the claim. Persist valid successful siblings first if still fenced in; then mark
the run retryable. Do not let a floating rejected promise or stale worker survive
claim release. A provider timeout leaves its full inference allowance reserved.
No worker may start an external write. Policy and calendar are rechecked at the
approval boundary as in v1. A changed source or unknown graph version fails closed.

Required acceptance before integration:

- Fixed definition validation: unique IDs, existing dependencies, no cycles,
  exactly one terminal boundary, version and maximum node/concurrency bounds.
- Scheduler runs independent siblings together and never runs dependents early.
- Two sibling commits preserve both outputs and exactly one audit per checkpoint.
- Crash/reopen after only one sibling checkpoint resumes the other, not both.
- Expired claim, queue cancellation and changed source fence both late siblings.
- One failure plus one slow sibling leaves no unhandled promise or late effect.
- Malformed persisted sibling results block downstream review.
- Both legacy and v1 runs preserve their existing dispatcher and flag behavior.
- Real PostgreSQL transaction tests, independent synthetic load, and a staged
  default-off deployment with no migration/replay of the real workspace.

This document does not claim parallel execution exists. The current deployment
remains v1 serial. It also does not solve external event ingress, distributed
execution, independent security review or production latency acceptance.
