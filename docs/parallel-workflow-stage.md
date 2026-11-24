# Parallel workflow stage: implemented, not enabled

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

The versioned implementation described below exists but remains disabled.
The current deployment runs v1 serial. It also does not solve external event ingress, distributed
execution, independent security review or production latency acceptance.

## Versioned integration, staged default off

The dispatcher now implements version2 behind `ENABLE_PARALLEL_WORKFLOW=false`
by default. This flag requires the existing graph flag too. Existing version1
runs still use the serial definition even if the v2 flag is enabled. Existing
legacy runs remain legacy. Turning v2 off pauses unfinished v2 runs, never
replays them under v1. Keep current code deployed to pause, do not deploy old
code that cannot decode v2 documents.

V2 forks only checklist and calendar, then joins both at review. It is a bounded
wave scheduler, not a distributed scheduler or model-selected plan. It does not
parallelize provider drafting before calendar output is available. Run/queue
leases, source fingerprint, owner binding, three attempts and read-only adapter
restrictions still apply. The local source checklist joins the approval record;
no external action is added.

Embedded PostgreSQL acceptance now covers sibling merge/audit continuity,
close/reopen after only one sibling completed, expiry/replacement fencing,
queue/run cancellation, source changes, review rollback, corrupt completion
sets, legacy/version1 routing and quarantine/no-reply terminal paths. The helper
scheduler is no longer isolated from workflow.js; it remains accessed only via
the trusted versioned dispatcher, not an HTTP handler of its own.

Deployment plan: publish with the new flag absent/false, check health and
signed-in status/data and disabled sending/drafts, verify v1 stays active. Only
after acceptance review should a separate enablement use v2 for genuinely new
synced events. Never convert stored runs or add fake mail to a real workspace.
No production-model, independent security or new-mail acceptance is implied by
the synthetic database tests. This stage must not be described as live v2
execution while the flag is false.

## Recovery review: feature pause and hosted acceptance

A recovery review found that a disabled graph version would throw at dispatch,
then spend the queue's bounded failure attempts. Queue eligibility now checks
trusted graph flags before claiming unfinished graph work. A pause does not
reserve inference quota, increment attempts, change checkpoints or stop other
owners' sync jobs. Terminal runs still settle normally. An expired running job
can remain visibly expired/running while paused; it is eligible after enablement,
not silently cancelled or converted. Explicit user cancellation still wins.
Embedded PostgreSQL tests exercise repeated disabled checks, v1/v2 flag changes,
unchanged run/checkpoint/quota state, unrelated work and resumed claiming.

Recommendation remains to keep v2 off. Hosted health/configuration confirms code
presence and a disabled flag, not v2 execution. Before activation, a secured
synthetic acceptance path should exercise the hosted PostgreSQL queue/dispatcher,
with a fixed fixture, separate synthetic owner, no model/provider calls and no
mail/calendar/write connectors. It must verify exactly one terminal review card,
checkpoint/audit continuity, controlled partial restart, pause/resume, and cleanup
of fixture payloads. An authenticated bounded diagnostic is an engineering change
that needs review; no such route exists today. Never replay real mail or insert
fake sources into the trial workspace to fill this gap.

Rollback is a configuration pause on the current compatible release, followed by
verification that unfinished v2 jobs do not spend attempts. Re-enable resumes
validated missing nodes. Deploying pre-v2 code or converting stored v2 records is
not a safe rollback. Already-created local review cards stay as review records;
no email or calendar action is created by v2.

## Hosted isolated acceptance, 23 November2026

Temporary authenticated fixed-fixture route at revision072a17e passed against
hosted PostgreSQL. A collection namespace distinct from every app collection
was hardcoded, with a single synthetic owner and marker. The diagnostic accepted
no parameters, denied foreign owners/collections, used heuristic-only inference
and an unavailable synthetic calendar, and never used provider adapters.

Phase1 persisted extract/checklist, forced calendar failure and confirmed four
paused queue checks left the job attempt unchanged. A separate request built a
new processing/dispatcher object and resumed the same stored run. Result: seven
completed nodes, one local review card, zero actions, seven valid hash-linked
synthetic audit rows. Cleanup removed only namespace records matching the fixed
owner and marker; remaining fixture payload count was zero. One content-free
completion receipt remains to prevent repeated fixture creation during removal.
Temporary route, module, page and script were removed immediately afterward.

This is hosted queue/dispatcher/database synthetic acceptance, not a real process
restart, real-mail/model quality, live-calendar acceptance, capacity or independent
security review. Real owners stayed on v1 with parallelflagfalse throughout.
Recommendation: retain default-off until a reviewed activation plan includes a
new genuine-event observation and compatible pause fallback. No user approval
of a technical flag is implied or needed by this recommendation itself.

## Hosted isolated acceptance of the fixed v3 diagnostic, 24 November 2026

Revision 6ae80a0 ran the temporary authenticated fixed-fixture diagnostic against
hosted PostgreSQL through its page: phase 1 persisted a partial v3 run (extract
completed, paused attempts unchanged), phase 2 resumed the same stored run through
a rebuilt dispatcher (seven completed nodes, one review card, zero actions, seven
valid synthetic audit rows, reply path omitted the calendar), phase 3 cleaned the
fixed namespace (remaining 0, one content-free receipt kept). No provider adapters,
mail or calendar. Not a real process restart. The route, page, module and test
were removed in the next commit. Real owners stayed on v1; v3 and the reply judge
remain off, and activation is a separate reviewed step.
