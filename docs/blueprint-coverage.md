# Original blueprint coverage

Reviewed against Ritesh's NexusLife Architecture Blueprint v2.0, sections3-15,
on 23 November 2026. This ledger separates a working private beta from the complete
blueprint. It is not a completion certificate. The original PDF remains the
scope source; implementation substitutions below are explicit.

## Implemented in the same private app

- Identity: verified Google subject login with PKCE/state/nonce, separate verified
  email/password identities through Firebase, per-owner sessions and ownership
  checks. Email and Google identities are not silently merged.
- Gmail/Calendar: optional approved 2804 trial Gmail read-only connection, newest 10
  messages in the current 7-day query, durable dedup/ingress/jobs, primary-calendar
  free/busy only, plus bounded calendar-file import. No event-detail read.
- Core flow: quarantined structured extraction, deterministic calendar checks,
  in-app reply preparation, verification/policy, local review card and source
  snapshot. V1 fixed durable graph checkpoints/retries, transactional review,
  claim/owner/source fencing, bounded attempts and explicit failed jobs.
- Controls: per-action autonomy UI, restrictive ceilings, fresh identity step-up
  before loosening rules, local cancellation/uncertain-action recovery. Disconnect
  requests Google revocation and removes credentials/jobs, but does not erase
  workspace keys/history. No real mail-send implementation or send permission.
- Privacy: encrypted credentials/memories/imported busy data, honest disclosures,
  pattern redaction, owner export/removal and retained-audit warning. Mail, runs,
  cards and audit are still not application-level encrypted in live storage.
- Breadth: task relevance/status, on-open Brief/evening counts, payment-message
  Ledger without verified totals, editable memory, keyword Knowledge retrieval,
  copied source checklists, manual bounded PDF text extraction, manual notes/
  repo/meeting preparation, study ordering, travel-text parser, on-open break
  suggestions. These are bounded rules, not researched facts or complete plans.
- Knowledge source briefs: up to 8 keyword-matching saved sources, excerpts,
  source-linked action lines and possible dated milestones. Conflicting dates
  and date-only precision preserved, no model or saved commitment. This expands
  Phase 3 synthesis but is not semantic retrieval or a complete project plan.
- Install/UI: responsive light/dark web app, install affordance where supported,
  no private offline cache/push. No app-store distribution promise.
- Reliability/evaluation: PostgreSQL/TLS/transactions, durable fair-owner queue,
  backoff/cancellation, six regression/eval paths, quota accounting, bounded
  inference and pattern-redacted untrusted model inputs. Synthetic metrics do
  not establish independent accuracy, real draft acceptance or production SLA.
- Maintenance: request/tick generation fencing, refresh/ingress/checkpoint
  fencing,503 pause behavior and deferred startup recovery are wired. No real
  production pause or restore drill has been run.

## Recent integrated features

- Live: a combined brief over saved mail, temporary pasted notes and bounded PDF pages,
  with copied opening summaries, excerpts, page/character locations and possible
  milestones. No new provider reads, model calls, saved documents or commitments.
  This closes the disconnected-input gap, not semantic retrieval or full planning.
- Live: graph-run/stage attribution for AI reservations, provider-reported tokens and
  measured provider request duration, exposed in Activity with daily quota alerts.
  Unknown usage keeps its full reservation. Older records are not backfilled;
  financial cost tracing remains incomplete; encrypted retrieval-cache invalidation is live and local opt-in queue batching is pending publication.

## Latest published attachment capability

- Live: on-demand saved-message PDF review plus default-off automatic review for newly
  synced messages, bounded to two PDFs per sync and500KB/10pages each. Provider
  metadata binding, bounded streamed download, isolated parsing and whole-document
  quarantine. Automatic reviews are encrypted with the workspace key and included
  in owner export/removal. No OCR, model input, links or automatic actions.
  Real trial switch remains off; only synthetic PDFs exercised. Reviews are saved
  snapshots, not fresh provider state.

## Source review and Ledger integration

- Live: Ledger reads raw saved body/subject/snippet rather than trusting generated amounts,
  preserves multiple exact amount spans, explicit ISO due/renewal/expiry dates and
  source-linked date checks on open. No guessed relative dates, transaction totals,
  payment authority or timely notification promise. Underlying mail remains unencrypted pending recovery. Explicit owner-saved encrypted evidence snapshots are now live; see the later section.
- Live: source review plans adapt a bounded review order to matching copied action lines
  and source dates, preserve conflicting dates and ask about missing outcomes/dates.
  No tasks, commitments, dependencies, model-selected tools or execution are created;
  the original open-ended model planner remains incomplete; default-off finite v3 DAG selection is published, with hosted acceptance pending.
- Live: owner-bound saved encrypted PDF pages join Knowledge source briefs, action lines
  and possible milestones with message/page/character proof. Read-only decrypt on
  request, no new Gmail read, model input or vector index.

## Published verification and tracing

- Explicit ISO deadline citations and new body email addresses get real deterministic
  checks; natural-language dates remain unverified rather than always passing.
  Source-request word overlap, multiple possible asks, decision-needed state,
  commitment/completed-action and rude-word patterns add transparent review hints
  to new cards in both fixed-graph and legacy paths. No semantic quality score,
  approval, promise of completeness or inference judge; older cards say unknown.

- Content-free Calendar free/busy timing and outcome under trusted workflow
  run/stage attribution, latest200 measurements per owner, export/removal covered.
  No URL, token, busy range or response stored. No cache added to verification.
  Missing/older measurements remain unknown, not zero.

## Staged engineering, not enabled for real owners

- Count/size encryption-readiness inventory, unconnected and not run on real data.

- V2 fixed calendar/checklist parallel graph, default-off. Hosted isolated
  synthetic acceptance passed, diagnostic removed, payload fixtures cleaned.
  Reconstruction of dispatcher objects was tested, not real process crash.
- Content encryption, separately retained audit encryption/key rewrap, unified
  transaction facade, resumable batch migration and paused coordinator with
  locked final verification. Local reopen/closed-copy restore tests passed.
  None is imported by the server; no production key or migration exists.

## Unbuilt engineering within current private read-only scope

These are remaining original outcomes, not permission blockers:

- Broader note/PDF/mail milestone synthesis beyond bounded excerpts and manual
  input; general semantic embeddings/persistent encrypted vector retrieval and
  automatic context graph. Owner-created encrypted context/decision records and
  request-local sparse related-source retrieval are live, not general embeddings.
- Broader network tracing and measured low-priority inference batching. Current graph stage timing, attributed AI usage and encrypted retrieval-cache invalidation are partial implementations. Local opt-in noon queue grouping is complete but unpublished, not combined inference requests, financial cost tracing or production latency proof.
- General adaptive/model planning beyond finite v3 graphs and independently evaluated semantic reply quality. V3 is published default-off with hosted acceptance pending. A category-only advisory judge is staged locally default-off, without real calls or accuracy proof. No tool-capable model is introduced implicitly.
- More complete finance/renewal parsing and timely linked due alerts. Explicit owner-saved encrypted Ledger evidence is live, with expanded amount-role/date templates; current matched amounts stay unconfirmed and are not transactions.
- Per-worker credential/capability boundary and egress restrictions beyond
  current modules/read-only service shape. Shared server process is not an
  isolated-worker or least-IAM proof.
- Secured operational execution for audit/secret rotation and incident/abuse handling. A local tracked-text secret scan and rotation/incident checklist are implemented but unpublished; no production drill, credential rotation or operator runner is complete. Passkeys now have optional existing-identity enrollment/login/removal;
  original provider sign-in remains recovery. Real-device recovery acceptance
  remains unverified; never lock out the working identity path.
- Hosted maintenance acceptance, secured operator runner, real-size performance
  acceptance and recovery/key-custody validation. These are prerequisites for
  encryption activation, not a reason to migrate first.

## External constraints or explicit user gates

- Gmail drafts/sending, Calendar writes, automatic repository access and new
  event-detail reads need approval through the existing decision gates. Broad
  OAuth capability or general build scope is not permission to activate them.
- Public Google audience/verification, new accounts/scopes and paid services are
  gated. Existing free-only requirement stands. No paid capacity is assumed.
- Exact-time morning/evening cycles, timely wellness nudges, continuous event mesh
  and push delivery are not implemented on sleeping free Render. A reliable
  scheduler/delivery design and any new service/cost approval remain unresolved.
  An awake-only hourly queue is not continuous automation.
- Automatic researched Scout briefs and connected repo digests require the
  missing permitted sources/connectors. Manual pasted-context packs are not a
  substitute for connected/researched outcomes.
- Production encryption recovery is unverified. Neon account console stayed in a
  loading shell/spinner through bounded checks; Render recovery dashboard was
  blank. Free history/quota and safe restore destination not confirmed. Official
  docs describe branch-wide overwrite and potentially billed snapshots. Do not
  retry Neon on a timer without a new availability/access signal. Existing
  allowed alternatives are private local synthetic restore tests and continued
  compatible code, neither proves a production restore path.
- Cloud KMS, no-standing-admin-access and Mode C attested enclaves are not achieved
  by environment-key encryption. Their service/cost/operational design remains
  unresolved; do not claim Mode A blueprint security in full.
- Independent 150-200 message quality study, draft acceptance, under-60-second real latency,
  five-to-ten-person beta daily cycles, pen test, Google/CASA and legal/compliance
  review require independent evidence/humans. Author-written fixtures cannot
  complete those outcomes.

## Current publication boundary, 24 November 2026

Live revision e6a34c7 includes v3 code with activation off. Local descendants
53e8c78 (temporary hosted acceptance), b289f18 (noon queue grouping), 2d35d51
(advisory judge), a78a151 (callback capabilities) and the secret hygiene tranche
are not published. A tested local feature is not a live feature. Scoped GitHub
publication access is currently blocked; do not activate v3 or repeat the
exhausted token UI without a new signal.

## Completion boundary

The original blueprint remains the delivery scope, subject to existing restrictions.
The improved private read-only beta is current progress, not completion. Continue
remaining authorized engineering above and keep staged/blocked outcomes separate.
Closeout must preserve the same URL/data and disabled external effects, and never
present external approval, independent review or a production recovery drill as
code tasks already done. Do not expand into unrelated hardening work.

Local connector hardening: Gmail/Calendar disallow redirects, bounded streamed
provider response reads fail closed before whole-response allocation, provider
errors omit response payload, and PDF workers inherit no process environment.
These are resource/module defenses, not isolated IAM or complete egress security.

Bounded read-route selection now adapts new read-only runs to validated extraction:
source-only and reply-only routes skip Calendar entirely; scheduling retains fresh
primary free/busy at compute, verification and review. Each processing attempt is
limited to one draft stage and at most three Calendar stages, within the existing
three-attempt replay fence. No replan loop, model-chosen tool, new scope or effect.
Activity records the branch/reason and availability skipped is not a passed check.
This is finite branch planning, not general adaptive task/dependency execution.

Related-source retrieval: optional request-local sparse TF/IDF word vectors with a
small English concept map over owner-filtered saved mail, decrypted memory and
already-decrypted saved PDF pages. Separate from exact all-word keyword search;
returns literal redacted excerpts/source links and similarity, not confidence.
Every request rebuilds from current saved inputs, so changed/deleted sources leave
no retained vectors. No model/provider, persistent index or new stored data.
This is bounded local related-word retrieval, not general semantic embeddings,
an encrypted vector database or completed semantic/context-decision architecture.

Structured context/decision records: owner-created kind/status/title/notes with up
to five same-owner saved message references. Entire record is workspace-DEK
encrypted in contextRecords; list/edit/supersede/delete, unavailable-reference
labels, owner export and workspace removal supported. Audit contains record IDs,
not note contents. Explicit owner input only; no inferred decisions, tool grants,
automatic tasks, model input or external action. This supplies a small editable
context/decision structure, not automatic memory consolidation or a full knowledge
graph. Any later staged encryption inventory must include this new collection.

Active encrypted owner context/decisions now join exact/related retrieval and
source briefs after decryption. Superseded records are excluded on the next
request. Their words remain context only, never action lines or dated milestones,
permissions or model instructions. No automatic inference or permanent index.

PDF parsing now runs in a separate bounded Node process rather than a worker in
the application process. Empty environment, fixed parser/dependency read allowlist,
no filesystem write/child-process/worker permission, 64MB heap, five-second timeout,
200KB output cap and parent schema validation. Synthetic probes confirm unrelated
file reads/writes/child spawning are denied and application environment is absent.
PDF fetch remains disabled in parser code. Node permissions do not provide a
complete OS or network egress sandbox; dependency files remain readable. This
narrows PDF credential/data access, not the whole per-agent IAM/egress blueprint.


## Optional existing-identity passkeys

WebAuthn registration/login using pinned SimpleWebAuthn dependencies. No new
account, email merge or automatic enrollment. Fresh verified identity is required
to add/remove a credential; browser-bound five-minute single-use challenges,
required user verification, exact origin/RP validation, discoverable user handle,
verified signatures/counters and transactional session creation. Sample mode is
server-blocked. At most five credentials, public-key metadata only, excluded from
portable exports and removed with workspace deletion. Removal revokes other app
sessions. Provider Google/verified-email login remains independent recovery; no
recovery codes or provider identity changes. Private keys never reach the app.
Local Chrome virtual-authenticator enrollment, cryptographic sign-in and removal
passed with synthetic identity. This is not a real-device compatibility/recovery
study or independent authentication security review. No real owner enrolled.
Official implementation reference: https://simplewebauthn.dev/docs/packages/server

Encrypted Ledger evidence snapshots: explicit owner save/replace/delete of up to
100 payment-evidence snapshots, one per saved source message. Whole derived entry
and captured-source digest are workspace-DEK encrypted; audit has snapshot ID
only. Read compares against current saved message (matches/changed/unavailable),
never claims fresh Gmail state. Dates refresh on open, no push alerts. Amounts
remain unconfirmed text, never transactions, totals, paid/unpaid state or payment
authority. Corrupt, cross-owner and newly quarantined sources are held back.
Owner export/removal and staged encryption inventory include the collection.
No automatic backfill or real user snapshot creation during development.
This supplies a user-saved encrypted evidence ledger, not bank reconciliation,
complete finance parsing or confirmed due-date notifications.

Knowledge exact/related retrieval cache: up to64 entries/2MB process-wide, encrypted
result payload with each workspace key, one-minute TTL. A fresh read of owner-filtered
saved source rows and decrypted context state is hashed with owner/query/mode before
any reuse, so changes/deletion/quarantine invalidate on the next lookup. No plaintext
result cache, disk cache, vectors, external provider or Calendar caching. Database
read/decrypt work still occurs; only matching/vector/ranking result work is reused.
No claim of model-summary caching, batching or measured production latency gain.

Ledger templates now support currency suffixes (for example 499 INR), nearby
subtotal/tax/GST/VAT/total/balance/refund/discount labels and English month dates
with an explicit year. Every span keeps exact source offsets. Labels are unconfirmed
nearby wording, never a selected payable total; source conflicts remain separate.
Ambiguous numeric dates, missing years, relative dates, recurring schedule inference,
overprecision and embedded currency-code substrings are not guessed or clipped.

V3 bounded adaptive read-only DAG is implemented behind default-off
ENABLE_ADAPTIVE_WORKFLOW. After validated quarantine extraction, trusted rules
persist the selected node/dependency set: source-only terminates, reply-review
omits Calendar, scheduling includes Calendar and downstream fresh verification.
Checklist is a dependency for reply review. Checkpoint ownership/source/queue
fencing, three-attempt bound, transaction/audit and prior-version preservation
apply. Saved nodes and plan are recomputed/validated on resume before provider
work. No model-selected tool, arbitrary DAG, external effect or replan loop.
PostgreSQL reopen acceptance is synthetic, not a production crash drill. This
extends branch hints into actual persisted adaptive dependency execution, not
an open-ended LLM planner. Default-off until hosted acceptance and activation.

Locally implemented, pending publication: optional low-priority noon queue batching.
Only newly queued saved mail with bulk-reading wording, no attachments, no explicit
ask/deadline/calendar or risk pattern is deferred. Default off per workspace;
source already saved remains visible. No provider/API or model request batching,
new service or punctual delivery promise. Uses configured fixed offset; sleeping
hosting catches up late. Rules can miss urgency. Disable releases only untouched
unclaimed batch jobs atomically with preference save; retry backoff is preserved.
No real workspace switch was changed. This is local job grouping, not completed
continuous event mesh, a guaranteed midday cycle or measured token savings.

Local default-off advisory reply judge (ENABLE_REPLY_JUDGE), not published or
activated. One extra tool-free call on the existing Groq route, with existing
workspace consent, reservation, token allowance, timeout and response-size limits.
Only pre-Calendar drafting facts and suggestion are supplied; no appended private
availability, original raw source/PDF, memory or tools. Strict category-only
output becomes fixed review hints, never model-written instructions, score,
approval or factual verification. Errors/quota limits are unavailable, not passed.
Deterministic checks and pattern warnings remain authoritative. No claim of a
stronger/different model, semantic accuracy study or independent quality proof.
Any activation needs separate scope/hosted review; no real provider call was made.

Local workflow read-capability broker pending publication: trusted adapter issues
only fixed owner/source Calendar status/free-busy callbacks, maximum three calls
each per processing attempt, five-minute monotonic expiry, clone-in/out and
revocation on success/failure. Results arriving after expiry are rejected. No
Gmail, token, write or arbitrary connector method reaches graph handlers. Gmail
query/id and Calendar range guards fail before network I/O. This narrows callback
capabilities, not process/OS isolation, independent IAM or egress enforcement:
trusted modules still share the server process and OAuth grant. No token can be
unread or provider request recalled by a callback revocation.

Local secret hygiene/operations tranche pending publication: tracked-text
heuristic secret scan with value-free findings and explicit skipped-file report,
plus incident/credential-specific rotation checklist. Scanner tests use synthetic
strings assembled in memory; no real secrets, provider changes, CI account,
workflow execution or key rotation. Clean scan is not a full secret audit or
history scan. Operator runner, real recovery/key custody, incident drill,
external notification/legal review and independent IAM remain unverified.

Local semantic tranche3793864/4b8a8aa pending publication: whole encrypted
owner/model/source-bound persistent vectors with offline actual MiniLM feasibility,
exact current-source excerpts, precommit/postquery source fencing, corruption/
owner/orphan-PDF guards, portability/removal/inventory and PostgreSQL reopen.
Separate pinned runtime/model manifest and bounded empty-environment subprocess
are not imported by the server. No main runtime dependency, automatic artifact
download, real index, HTTP route, live feature or pgvector is present. Local
synthetic peak RSS168-188MB does not prove combined512MB host capacity. Model
similarity can rank negated text highly; no truth or independent quality claim.

Local source relationships pending publication: source briefs show request-local
inferred links only when two non-common words occur in displayed eligible source
excerpts. Exact excerpt spans support each word; owner-added context references
are separate explicit links. Up to16 nodes/20 edges, no persistence, merged facts,
automatic decisions, source-derived grants or tools. Conflicting dates remain
separate. This is a bounded relationship view, not the completed automatic
semantic context graph or model synthesis. Mobile/desktop synthetic pixels were
inspected; no real user data or settings changed.
