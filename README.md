# NexusLife

**Never miss a deadline hidden in your inbox.**

NexusLife reads your email, finds the requests and deadlines inside, checks them against your calendar, and prepares a suggested reply. You review everything. It never sends anything on its own.

**Live app:** https://nexuslife-dg8a.onrender.com/ (free hosting, so the first load can take about a minute while the server wakes up)

**Source:** this repository is public so the code can be read. It is not open source: no license to copy or reuse it has been granted (see [License](#status)).

## How it works

1. **Sign in** with Google or email and password, then optionally connect Gmail (read-only).
2. **NexusLife reads your newest messages** and pulls out what each one asks for and by when. Every date is shown next to the email it came from and labelled *unconfirmed* until you check it.
3. **It checks your calendar** (read-only free/busy, or a calendar file you import) and suggests open time slots.
4. **It drafts a reply** inside the app. You edit it, copy it and send it yourself.

## Screenshots

These come from the built-in sample-data demo (run `npm start` with no Google credentials). The emails are invented examples, not real users or real mail.

![NexusLife home page](docs/screenshots/home.png)

**Today:** deadlines found in your email, replies waiting for you, and free time this week. Every date is marked "check it" and links to its email.

![Today view](docs/screenshots/workspace-today.png)

**Replies:** what the email says, free times you could offer, and a suggested reply you can edit, approve and copy. Nothing is sent.

![Suggested replies](docs/screenshots/review-card.png)

**Deadlines:** everything your email asked you to do, sorted by date.

![Deadlines view](docs/screenshots/tasks.png)

**On a phone:** Today, Replies, Deadlines and the login page, with a bottom tab bar.

![Phone screens](docs/screenshots/phone.png)

## Why you can trust it

- **Read-only.** Gmail and Calendar access are read-only. Sending, Gmail drafts and Calendar writes are switched off in code.
- **Nothing invented.** Dates and amounts are quoted from the email and marked unconfirmed. Suspicious emails are held back, not acted on.
- **Private by design.** Each user gets a separate workspace and encryption key. Calendar times never go to the AI model. The optional AI (Groq) runs with zero data retention and only after you opt in.
- **Auditable.** Every action is recorded in a tamper-evident audit log you can see.

## Status

A tested private beta built by one student developer. Gmail connection is currently limited to an approved trial account because the Google app is not yet verified. It is not a production service and makes no uptime promise. See [blueprint coverage](docs/blueprint-coverage.md) for what is built, staged and not yet built.

**License:** all rights reserved. The code is public to read, but it may not be copied, reused or deployed without permission. See [LICENSE](LICENSE).

## What works now
 
- Google identity sign-in using a signed, verified identity token, PKCE, browser-bound state and nonce checks. Account login requests name and verified email only.
- A separate private workspace for each Google subject, server-side sessions, sign-out and a separate per-user encryption key. A typed email address alone is never accepted as proof of ownership.
- Optional Gmail connection, separate from login. The current hosted Gmail connection remains limited to the approved private trial account.
- Queued Gmail read-only sync of the newest 10 messages, message deduplication, private review cards and account preferences. Optional hourly checks run while the host is awake.
- Server-side ownership checks on account APIs. PostgreSQL queries scope workspace reads by owner and use indexed JSON lookups.
- Light/dark theme independent of API loading, saved locally, with accessible labels, system preference fallback and responsive account controls.
- An append-only hash-chained audit record. Each account can see only its own entries. The account view is not a claim that a partial excerpt independently proves the whole chain.
- A **Tasks** view read from messages the workspace already synced: the request line, an optional date found in the message text, and the source message. A parsed date is labelled **unconfirmed** until the user checks the source; no date is ever invented, and messages held back as suspicious never become tasks. A message becomes a task only when it asks for something: reply/schedule intent, a date found in text, or a direct ask (confirm, submit, pay, review the attached) in the content. Informational mail, newsletters and \"no action needed\" notices stay out, while genuine actionable alerts (verify, confirm, reset) are kept. Bulk and automated mail (footer boilerplate or machine sender addresses like no-reply@ or @mail.*) is demoted unless it carries a transactional ask or a date; no sender is ever blocked outright. Marking done or dismissed only changes this list. Task states are per-workspace; the shared sample workspace cannot store them.
- An on-open **Brief** page: pending review cards, open tasks with the count of actual extracted dates kept separate (a date-less task never appears under "dates found"), today's busy and free windows when a calendar source is connected, and the last background job. It is generated when the page is opened and shows that timestamp. It is **not** a scheduled morning delivery, and it commits to nothing.
- A **Ledger** view of payment-related messages in synced mail. An amount shown is the exact text found in the message, labelled **unconfirmed**, never a parsed or verified figure. No totals are computed: synced mail is not a complete record of spending. Payment-looking mail held back as suspicious is counted, not listed.
- An **Evening review** card on the Brief page: today's processed, completed, still-open and held-back counts for the workspace. It updates when the page is opened and is **not** a scheduled delivery.
- **Skill packs** (Blueprint Phase 4): switchable per-workspace bundles that read only mail and tasks already synced. Built: **Study planner** (open tasks ordered by the date found in each message) and **Travel parser** (possible bookings collected from message text, reference and route shown as matched text). Pack results label message-text details unconfirmed and never read quarantined mail. The shared sample workspace previews all packs and cannot save toggles. Still pending, with the reason shown in the app: pre-meeting briefs (not implemented under the primary-free/busy-only design), timely wellness nudges (not implemented on a sleeping host) and a repo digest (no code-hosting connector). The calendar.readonly grant is technically broader than the busy-window data used by this app; it is not permission to fetch event details.
- Durable PostgreSQL data with verified TLS, bounded connection pool and query timeouts. Existing working Gmail grants are preserved during identity-only login.

**Still disconnected:** Calendar writes, Gmail draft writing, email sending, payments and other integrations. Sending is disabled at startup and there is no mail-send implementation. Reply suggestions stay inside NexusLife. Live Google Calendar free/busy is optional (below) and read-only. Without it, availability is checked only against a calendar file you import, when you provide one. No public Google-audience change or identity merging is included.

## Home-screen installation

A web manifest and icons support browser home-screen installation where available. The install button appears only when the browser offers it; Safari users use Share, Add to Home Screen. Internet and sign-in remain required. The service worker has no fetch handler or cache storage, no private offline cache, no push permission and no scheduled background work. Offline status is an advisory; previously visible content may be stale. This is not guaranteed App Store distribution or continuous automation.

## Knowledge search

Knowledge offers private keyword retrieval across at most the latest 500 saved messages and 200 editable memories, with up to 20 matches. Every query word must match. Mail results link to saved source snapshots; memories can be edited in Memory. Suspicious messages are excluded. Search runs on the app server, queries are not saved or sent to a model, and excerpts use pattern redaction rather than full anonymisation. It is not semantic/pgvector search, web research, a complete inbox index, or proof a fact is current.

Knowledge also builds an on-demand source brief from up to eight keyword-matching
saved messages and memories. It groups source excerpts, copied action lines and
possible dated milestones, preserving conflicting dates and date-only values.
Each message item links to the saved source; all remain unconfirmed. Memory is
context, never task authority. No model, new sync, web research or saved plan.
This is rule-based synthesis, not semantic retrieval or a complete project plan.

## Four-class inbox triage

Inbox triage assigns read-only rules suggestions to already-synced processed mail: Urgent, Actionable, Noise or Archive. Urgency is inferred from wording or a near timestamp, not verified importance. Date-only values stay date-only. Archive never moves a message. Suspicious messages are held back without showing their contents in triage. Open the saved source before acting, especially for security or payment asks. Existing task relevance and triage may differ for completed receipts.

`npm run eval:triage` reports a four-class confusion matrix on 160 synthetic cases derived from 40 labelled messages and four cosmetic variants. The labels were written alongside the code; this is a regression set, not a held-out accuracy study or proof of the blueprint production target.

## AI and background processing

- Optional real Groq inference through `openai/gpt-oss-20b`, for selected message excerpts and reply suggestions. The model has **no tools**. It cannot send, browse, read other messages, add recipients, or run an action.
- The operator must enable **Global Zero Data Retention** in the actual Groq organization, verify the free plan, and set `GROQ_ZDR_CONFIRMED=true`. This flag is an operator assertion, not a live detector of later Groq setting changes. Never disable the provider's ZDR while this app uses it.
- Each workspace separately opts in to the Groq disclosure in Settings. New workspaces start with AI and hourly checks off. Processing rechecks that workspace's settings when work starts. Turning AI off affects future requests; it cannot recall a request already sent.
- Excerpts are bounded to 8,000 characters before inference. Email addresses, URLs, common API keys, long numbers and likely verification codes are redacted. This is **not full anonymisation**. Names and message content may remain. Do not put highly sensitive content into this beta.
- Extraction output must pass a strict schema. Missing user preferences or decisions appear as a question **for the user**, rather than an invented answer. The reply recipient always comes from the stored original thread, never model output.
- Simple deterministic injection checks run before inference. Flagged messages are quarantined without a cloud request or draft. This reduces known attacks; it is not proof that all malicious mail is detectable. Remaining model output is always untrusted and needs review.
- Cards explicitly label Groq AI suggestions versus deterministic template replies. On rate limits, malformed output, timeout or missing consent, rules/templates remain available with the non-AI label. There is no paid fallback or automatic provider switch.
- The beta reserves at most **40 AI message-processing attempts per UTC day across the deployment, with at most 10 per workspace**. One queue item is processed per worker tick (about a minute), not an unlimited parallel batch. Free provider token/rate limits can still cause earlier fallback. This app's quota does not override provider limits.
- A fixed synthetic AI check in Settings verifies real extraction and reply generation without reading Gmail or altering existing cards. It is limited to two checks per workspace and ten per deployment per UTC day. Failed checks count toward these limits.

### Checkpointed workflow graph

The hosted read-only deployment can opt new runs into `ENABLE_WORKFLOW_GRAPH=true`. A fixed versioned graph checkpoints structured outputs and resumes after interruption, with owner/source checks, lease fencing, queue cancellation and a three-claim budget. Local approval creation and its checkpoint commit together in PostgreSQL. Calendar and policy are refreshed at the review boundary. It does not enable Gmail drafts or sending. Legacy history is not migrated. Disabling the flag pauses unfinished graph runs without deleting them. See [rollout and recovery](docs/workflow-v1.md) for limits and the pause procedure. This is not an adaptive planner. Optional v2 fixed parallelism (calendar/checklist only) is implemented behind default-off `ENABLE_PARALLEL_WORKFLOW`; the current release keeps v1 active. V1 runs are never converted. See [v2 staging and pause procedure](docs/parallel-workflow-stage.md).

### Maintenance fencing

Requests and background ticks use a durable generation ticket. A coordinated
pause invalidates earlier work, including late provider-refresh and graph writes,
even after resume. Unscoped application writes fail closed. Health and static
assets stay available while API handlers return retryable503responses. Recovery
is deferred until a fresh worker tick can run. There is no HTTP pause/migration
control endpoint, no production pause exercise, and no encryption migration.
See [the integration plan](docs/encryption-integration-plan.md) for acceptance
limits and remaining recovery/key-custody work.

### Durable read-only jobs

`POST /api/sync` returns **202 Accepted** and a job identifier. It does not mean mail has finished processing. Activity shows queued, running, completed, cancelled and failed work, attempts, and a manual refresh/retry control.

Jobs live in the existing PostgreSQL document store. Transactional claims, five-minute leases, ownership checks, persisted attempts, backoff and a three-attempt ceiling protect restart recovery and concurrency. A stale worker cannot settle another worker's claim. Only one unexpired job per owner is claimed at once; eligible owners rotate by persisted claim order. This is fair selection, not a production throughput guarantee. Processing has no write-capable service. Disconnecting Gmail turns off both switches and cancels outstanding claims; an already in-flight request cannot be recalled. Existing cards are not regenerated or overwritten merely by enabling AI.

**Free hosting is not continuous automation.** Render sleeps after 15 minutes without inbound traffic. The worker does not keep the service awake, and no paid cron/worker or external scheduler is provisioned. An enabled hourly check becomes due while the app sleeps and catches up after a normal request wakes the host. Exact-time reminders, 24/7 monitoring, inbox push/history sync, PDF attachment understanding and guaranteed delivery remain out of scope. The connector checks only the newest ten messages in its current query window, so it can miss older mail in busy inboxes.

## Live Google Calendar free/busy (optional, read-only)

With `ENABLE_CALENDAR=true`, the Gmail connection also requests `calendar.readonly`, and Settings offers an **Add live Google Calendar free/busy** link for the approved trial account. It calls Google's `freeBusy` endpoint for the primary calendar over the next 7 days, which returns busy time ranges only. Titles, attendees, locations and notes are never requested. The app cannot create or change events. Live data is used only when the operator flag is on **and** that workspace's stored grant really includes the scope; if the user unticks Calendar on Google's consent screen, the app falls back to the file below or reports availability as not checked. If Google returns an error for the calendar, availability is treated as unknown rather than free. Calendar-derived times are added to replies by code after inference and are never sent to Groq. The Google Cloud project needs the Calendar API enabled and `calendar.readonly` on its consent screen; it remains in private Testing. Only the primary calendar is read, and all-day items follow Google's own free/busy rules.

## Calendar availability from a file (no Calendar permission)

Settings has an **Import busy times** control that takes an `.ics` export from any calendar app. It needs no Google Calendar access and adds no OAuth scope.

- Only busy start/end times are kept. Titles, attendees, locations and notes are dropped while the file is read, and the file itself is not stored. Busy times are merged, encrypted with the workspace key, and kept for the next 14 days. **Remove calendar data** deletes them, as does Disconnect Gmail.
- It is a snapshot, not live. Results are used for 3 days after import, then the app reports that availability was not checked until you import again.
- Reads UTC, named-timezone and floating times; weekly/daily/monthly recurrences (interval, count, until, weekdays, exceptions, moved instances); skips cancelled and "free" events; all-day events are ignored and counted. Anything it cannot interpret exactly (other recurrence rules, unknown timezone names, malformed events) marks the import **incomplete**, and the review card's availability check then fails instead of claiming verification.
- Reply suggestions use it to flag clashes with times proposed in a message and to offer free slots (working hours 09:00 to 21:00 in the configured offset). The slots and clash text are added by code **after** inference. Calendar-derived times are never sent to Groq.
- Times found in email text are read by simple rules. Bare times ("3pm", "5 Dec at 15:00") are read in the timezone set by `USER_TIMEZONE` (default `UTC`; set it to the operator's zone, e.g. `Asia/Kolkata`). ISO dates with an explicit `Z` or `+05:30`-style offset keep their own zone. An invalid `USER_TIMEZONE` falls back to UTC. Check any suggested time against your calendar before replying.
- File limits: about 500 KB, 5,000 events. The shared sample workspace refuses imports.

## Sign-in versus inbox access

1. **Sign in with Google** requests only `openid email profile` and creates/opens your workspace. It does not request Gmail scopes or need a refresh token.
2. **Connect Gmail read-only**, shown only for the approved trial account, requests explicit inbox consent and offline access. It checks that the Google subject matches the signed-in workspace and that Gmail read-only was actually granted.
3. **Sign out** ends the current application session without revoking Gmail or deleting workspace data. **Disconnect Gmail** removes only that account's connection and queued actions. Provider revocation failures are reported honestly, not treated as confirmed revocation.

The Google Cloud client is still External/Testing. The deployment has not been switched to a public audience. Google testing eligibility still controls who can complete its authorization flow. Basic login for everyone and Gmail data access for everyone are separate release decisions. This version does not implement arbitrary-provider email/password or magic-link verification. That needs a chosen auth/email service and real sender verification, not a dummy email form.

The private Gmail trial can show Google's unverified-app warning and its testing refresh token may expire after seven days. Publishing an unverified restricted-scope app does not make it verified or remove every warning. Broader server-side Gmail access requires the applicable Google review and may require an independent security assessment. No such launch or expense is included in this deployment.

## Run locally

Requires Node.js 22 or later.

```sh
npm ci
npm test
npm start
```

Open http://localhost:3000. With no Google credentials, local startup uses a shared **sample-data demo**, not email authentication. Do not enter personal information in demo mode. Production live mode refuses to start without its required stable keys, approved Gmail account and durable database.

### Configuration

Copy `.env.example` into your deployment's secure environment settings. Do not commit secret values.

| Variable | Purpose |
| --- | --- |
| `PORT`, `BASE_URL` | Listener and exact application origin used for callback/CSRF checks |
| `NODE_ENV=production` | HTTPS and secure-cookie requirements |
| `SESSION_SECRET` | Stable secret, at least 32 characters |
| `MASTER_KEY` | Stable 32-byte key encoded as 64 hexadecimal characters; losing/changing it makes stored encrypted data unreadable |
| `DATABASE_URL` | PostgreSQL connection with `sslmode=verify-full`; never use ephemeral files for live data |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Web OAuth client from the operator's own Google project |
| `ALLOWED_GOOGLE_EMAIL` | Approved **Gmail connection** account, not an identity-login account filter |
| `SEND_ENABLED=false` | Must remain false; live startup rejects true |
| `ENABLE_WORKFLOW_GRAPH=false` | Default off; opt new runs into the read-only checkpointed fixed graph |
| `ENABLE_DRAFTS=false` | Must remain false in this release |
| `USER_TIMEZONE` | IANA zone used for bare times found in email text, e.g. `Asia/Kolkata`; default `UTC`, invalid values fall back to UTC |
| `ENABLE_CALENDAR` | `true` adds the read-only Calendar scope to the Gmail connection; default false |
| `LLM_PROVIDER=heuristic` | Default deterministic extraction; no external AI |
| `LLM_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL` | Optional fixed-endpoint Groq inference; keep key only in the server environment |
| `GROQ_ZDR_CONFIRMED=true` | Operator confirms actual Groq Global ZDR; per-workspace consent is also required |

The registered Google web-client callback is exactly:

```text
https://nexuslife-dg8a.onrender.com/api/auth/google/callback
```

Identity-only and optional Gmail flows use the same callback, distinguished by one-time server-side state. Never remove the subject/session binding to make a mismatched account work.

## Structure

```text
public/               Responsive UI, theme controller and API client
src/server.js         HTTP routes, sessions, auth, ownership checks
src/security.js       Signed identity verification, state/nonce/CSRF checks
src/google/           OAuth, Gmail and optional Calendar adapters
src/pgStore.js        Transactional durable store and indexed tenant reads
src/store.js          Local synthetic-demo store only
src/cryptoBox.js      Envelope encryption helpers
src/audit.js          Hash-chained audit records
src/orchestrator.js   Policy, extraction, verification and review workflow
src/tasks.js          Read-only task derivation and on-open briefing, with unconfirmed-date rules
src/ledger.js         Read-only ledger of payment mentions, unconfirmed amounts, no totals
src/packs.js          Skill-pack registry, study/travel derivations and the on-open evening review
src/workQueue.js      Durable owner-scoped claims, leases, retries and cancellation
src/processing.js     Read-only handlers, workspace consent and awake-only scheduling
src/llm/provider.js   Fixed-endpoint, tool-free Groq requests and redaction
test/                 Unit, HTTP isolation, OAuth fixture and Postgres tests
```

## API summary

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/health` | Minimal process health |
| GET | `/api/status` | Session-scoped status, no public account or global audit statistics |
| GET | `/api/auth/google/start` | Identity-only Google login |
| GET | `/api/integrations/google/start` | Session-bound optional Gmail consent |
| GET | `/api/auth/google/callback` | One-time callback verification and safe error redirects |
| POST | `/api/logout` | Revoke current server-side session |
| POST | `/api/sync` | Queue read-only inbox pull, return 202 plus job ID |
| GET/PUT | `/api/processing` | Owner-scoped jobs, hourly/AI switches and disclosure consent |
| POST | `/api/processing/:id/retry` | Retry only an owned failed read-only job |
| POST | `/api/processing/test` | Bounded, fixed synthetic real-AI check; no inbox input |
| GET | `/api/approvals`, `/api/events`, `/api/runs` | Current user's workspace records |
| GET | `/api/tasks` | Tasks derived from the current user's synced messages |
| GET | `/api/ledger` | Payment-related entries derived from the current user's synced messages |
| POST | `/api/tasks/:id/state` | Mark an owned task open, done or dismissed; refused in the shared sample workspace |
| GET | `/api/brief` | On-open briefing for the current user: pending cards, upcoming extracted dates, availability, last job, evening review |
| GET, PUT | `/api/packs` | Skill-pack registry and per-workspace toggles; writes refused in the shared sample workspace |
| GET | `/api/packs/output` | Derived results for the workspace's enabled packs |
| POST | `/api/approvals/:id/approve` | Disabled for Gmail writes in this read-only trial |
| POST | `/api/approvals/:id/reject` | Reject an owned pending card |
| GET | `/api/audit` | Only current user's most recent 200 audit entries |
| GET/PUT | `/api/delegations` | Current user's policy settings |
| GET/POST | `/api/memories` | Current user's encrypted preferences |
| DELETE | `/api/memories/:id` | Remove an owned preference |
| POST | `/api/killswitch` | Disconnect only caller's Gmail and pending connection state |

Mutating application API calls require the same-origin `x-nexuslife-request: 1` header. Cookies are HttpOnly, SameSite=Lax and Secure in production. Static responses block framing and foreign scripts. Request-body limits, timeouts and an in-process request limiter provide basic resource bounds. The limiter is not distributed abuse protection; anonymous clients behind a shared proxy can share its fallback bucket.

## Verification

```sh
npm test
npm audit --omit=dev
```

Tests cover calendar math, policy decisions, reader/injection examples, draft checks, audit hashing, embedded PostgreSQL persistence/rollback, concurrent action claims, session/logout, unauthenticated API denial, cross-tenant access denial, signed Google identity fixtures, OAuth replay/nonce rejection and preservation of an existing Gmail grant during identity login.

`npm run eval` runs the rules eval harness: thirty labelled synthetic messages (asks, deadlines, newsletters, security notices, bounces, invoices, injection attempts) are checked against the deterministic extractor and the Tasks/Ledger gates, with per-case failures reported. It measures the rules path only - no real mail and no AI calls. The injection suite covers six attack classes (instruction-override, fake system text, forwarding, concealment, disregard, AI impersonation) at three layers: heuristic quarantine, the tainted short-circuit that keeps flagged text off the model route, and end-to-end runs that must end blocked, cardless and audited - plus the guarantee that an unflagged polite ask can never add a recipient from message text. Queue tests include actual PostgreSQL transactional claims, persisted restart recovery, stale claims, backoff, owner boundaries, cancellation and hourly opt-in. Inference tests cover consent/ZDR gating, fixed endpoints, redaction, strict schemas, template fallback and recipient preservation. HTTP tests cover private processing controls, synthetic-check limits and cross-tenant jobs. Task tests cover stable IDs, quarantine exclusion, unconfirmed-date labelling, no invented dates, the relevance gate (informational security notices, delivery-failure mail and newsletters excluded; direct verify/confirm asks and plain requests kept), owner-scoped state changes, the shared-workspace refusal and briefing aggregation.

Synthetic OAuth tests simulate the provider and do not prove Google's current live consent behavior. Hosted acceptance must separately check actual sign-in, selected identity, persisted data and restricted feature flags. Browser acceptance checks cover phone/desktop layouts, both themes, theme persistence and theme operation when the status API fails. A passing test suite or dependency audit is not a security certification.

`npm run eval:workflow` runs 32 fixed synthetic events across four owners on an embedded PostgreSQL engine, checks owner rotation, graph/card counts, no external actions and the audit chain, and reports local handler median/p95/max latency. It rebuilds the processing object halfway, not the database/process. No real model/Google/network latency or production traffic is measured; database reopen/interruption is covered in separate tests. Do not read this as a capacity or under-60-second SLA.

## Deployment and rollback

The existing service uses the **free Render web service** and free Neon PostgreSQL. No paid tier is enabled. Render deploys commits from this repository's `main` branch. `render.yaml` uses `npm ci` and exposes `/health` for process health.

Before a release:

1. Back up the database through the operator's supported export path and record restore instructions. Do not assume the free service provides continuous recovery.
2. Run the tests, dependency audit and browser acceptance.
3. Check environment flags, callback origin, stable keys and database TLS. Never rotate the encryption master key during an ordinary code deploy.
4. Deploy an atomic commit, then verify sign-in and retained private data after restart.
5. To pause a failed optional workflow stage, redeploy the current compatible code to the same URL with that feature flag off. Do not downgrade the code reader across persisted workflow or encryption versions. No live encryption migration is part of this release. Preserve records and investigate before any data change.

Do not roll back a working release merely to change the URL. The existing URL stays the same on redeployment.

## Gates before a public production launch

This is **not** a claim of unlimited users, tested high concurrency, production SLA, independent security review or completed Blueprint v2.0.

- Verify account recovery and real-user onboarding for the existing Google and verified Firebase email/password methods. Passkeys and multi-user acceptance remain engineering/validation gaps, not completed features.
- Complete the applicable Google branding, privacy/domain and data-access review before broad Gmail onboarding. Do not bypass test-user or verification restrictions.
- Establish terms/privacy disclosures, consent/retention policy, user export/deletion, incident response, abuse handling and backup/restore drills.
- Add bounded pagination/quotas, distributed rate limits and job queues, load-test a stated traffic target and measure database plans. Current audit appends and job claims serialize transactions; this is a known throughput limit, not a horizontal-scale architecture.
- Add observability and secret/key rotation procedures. Message payloads and audit snippets are not all application-level encrypted; per-user envelope encryption currently covers tokens and preferences. Database access remains sensitive.
- Resolve infrastructure availability. Render explicitly advises against Free instances for production applications. Free web services sleep after 15 idle minutes, take about a minute to wake and have monthly usage limits. Upgrading costs money and has not been authorized. Do not use synthetic traffic to evade sleep.
- Separately authorize remaining Calendar and Gmail-write features, broaden the inbox connector beyond the newest-ten query, and choose appropriate infrastructure before promising continuous background work. The current app never automatically replies or commits calendar plans after sign-in.

## Sources

- Groq data controls: https://console.groq.com/docs/your-data
- Groq service terms and no-training restriction: https://console.groq.com/docs/legal/services-agreement
- Groq current models and rate limits: https://console.groq.com/docs/models and https://console.groq.com/docs/rate-limits
- Free Render sleep limits: https://render.com/docs/free

- Google OpenID Connect: https://developers.google.com/identity/openid-connect
- Google web-server OAuth: https://developers.google.com/identity/protocols/oauth2/web-server
- Gmail scope classification: https://developers.google.com/workspace/gmail/api/auth/scopes
- Restricted-scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Render free-instance limitations: https://render.com/docs/free

@2026 NexusLife, All Right Reserved

### Verified email/password login

Email/password signup uses Firebase Authentication Spark and its managed verification sender. The browser sends credentials directly to Firebase over HTTPS; NexusLife stores neither passwords nor refresh tokens. Set `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` (public Firebase web config), and `EMAIL_AUTH_ENABLED=true` only after enabling Email/Password in that same Firebase project. No Firebase service-account key is used.

The server verifies RS256 signatures against Google's fixed Secure Token certificate endpoint, issuer, project audience, expiration, issued/auth times, password provider and verified-email claim. It also checks the current Firebase account before opening a one-hour application session. Password changes do not terminate an already-open application session instantly; it expires within one hour or can be signed out. Provider outages fail closed. Certificate keys have bounded cache lifetimes.

Google and email/password identities are intentionally separate, even for the same address. There is no automatic email-based linking or inbox access. The existing 2804 Gmail trial requires its original Google identity; a new email/password workspace is empty. This avoids account-takeover through unsafe linking but is not a finished account-linking product.

Spark currently permits 1,000 verification emails/day and 150 password-reset emails/day. Email-link login is disabled. Quotas, anti-abuse checks and recipient deliverability can limit signup; free tiers do not provide an unrestricted production SLA. No billing account, custom domain, Analytics or paid upgrade is required by this integration.

Sources: https://firebase.google.com/docs/auth/limits , https://firebase.google.com/pricing , https://firebase.google.com/docs/reference/rest/auth , https://firebase.google.com/docs/auth/admin/verify-id-tokens .


## Privacy and portability (private beta)

The Privacy tab states the actual managed Mode A trust boundary. OAuth credentials, memory text and imported busy ranges are envelope-encrypted under a server-managed master key. Synced mail, extracted facts, runs and approval cards are not field-encrypted. Database operators can read them. This is neither zero-knowledge nor enclave computing.

- `GET /api/workspace/export` downloads only the signed-in workspace's data, including decrypted memories and imported busy ranges. Credentials, keys and sessions are excluded. The file contains private mail and must be protected. It is not a restore format.
- `DELETE /api/workspace` requires a sign-in within ten minutes, the matching email and the exact confirmation phrase shown in Privacy. It refuses while a job is running. Active user records, sessions, saved connector credentials, events, cards, preferences and queued work are removed transactionally in PostgreSQL.
- This is **workspace removal, not complete account erasure**: the hash-linked audit chain is retained (including any subjects/identifiers it recorded). Google authorization is not revoked by deletion; use Disconnect first or Google's connected-app controls. Firebase identity is not deleted. Source Gmail/Calendar records are untouched. Signing in again creates an empty workspace.
- No automatic expiry is configured. Provider-managed backup/log retention has not been independently verified. Full audit erasure and backup-purge guarantees remain unfinished. Do not present this as completed DPDP/GDPR compliance.
- `/source.html?id=...` opens an owner-scoped saved source snapshot for a derived item, not a verified live booking or trusted sender identity. Source text is rendered as text, never HTML.

### Blueprint status, not a public-launch claim

This implementation covers the private read-only core, deterministic policy/review flow, queue/retries, task/brief/ledger views, user memory create/view/edit/delete, per-workspace study/travel packs, rules evaluations, injection tests and basic portability controls. It does not complete every blueprint milestone: scheduled daily deliveries, multi-user beta validation, automatic Gmail attachment retrieval, passkeys, production KMS, enclaves, independent penetration testing, measured model-quality KPIs, Google verification/CASA and legal compliance review remain incomplete. Sending and Gmail draft creation remain intentionally disabled. The displayed on-open evening review is not the scheduled evening cycle.


Date precision: date-only deadlines remain `YYYY-MM-DD`, without a default hour. Explicit ISO offsets and RFC-style GMT/UTC/IST times preserve their instant; displayed timed values name their timezone. Common code/secret patterns are redacted from new extraction output and derived Task/Ledger summaries. Provider-transmission redaction is a separate step; saved source snapshots remain readable private mail and can contain sensitive text. Pattern matching is not a complete credential detector.


### Additional local-only preparation

- Memory entries can be edited in place. Owner checks and envelope encryption apply to updates.
- Manual Study/Repo/Meeting checklists use pasted context only, with no network, AI call or persistent storage. They do not research meetings or connect to GitHub. Study items remain unconfirmed, not time-blocked commitments.
- Brief includes optional on-open break suggestions from already-read busy windows. No health claims, timed reminders or calendar changes.
- Study PDF input accepts a manually supplied text PDF up to 500 KB, 10 pages and 12000 extracted characters. A worker has a five-second timeout and bounded V8 heap, evaluation and network fetch disabled. This is parser isolation, not an OS security sandbox or proof against every malicious PDF. Scanned, encrypted, malformed or oversized PDFs fail closed; no OCR, external fonts/resources, automatic Gmail attachment downloads, saving or AI transmission. Extracted instructions are quarantined and possible checklist lines/dates remain unconfirmed. Dependency audit reported no known production-package vulnerabilities at build time, not an independent security review.
- The rules eval now reports task precision/recall and confusion counts, plus recall on labelled injection cases. On the fixed synthetic 30-message set: TP13/TN17/FP0/FN0; 7/7 labelled injection cases held. This is a small developer-authored corpus, not production accuracy, independent red teaming or a live-model KPI result.


`npm run eval:benchmark` adds 150 templated synthetic deadline/conflict cases. It reports exact date recall, conflict classification and local rules-extraction median time. Repeated templates are not independent evidence of 150-message triage accuracy. Live-model triage, beta draft acceptance, full mail-to-card latency and independent red-team targets remain unmeasured.

## Recent private-beta engineering stages

- [Conservative inference allowance](docs/inference-allowance.md): per-call
  reservation plus provider-reported usage. Unknown outcomes retain the full
  allowance; no pricing, exact-tokenizer or cost guarantee. Existing attempt
  ceilings and workspace consent remain.
- [Autonomy step-up](docs/autonomy-step-up.md): loosening requires fresh
  identity verification; restricting does not. Never remains most restrictive,
  and deletion/payment cannot become auto. This does not implement passkeys.
- [Atomic ingress/reconciliation](docs/ingress-reconciliation.md): snapshot,
  local queue and audit commit together. Latest-ten/7-day read window remains;
  no Pub/Sub, broader retrieval or continuous-host promise.
- Saved-source pages now show optional pattern-based possible action lines with
  source character offsets. They remain unconfirmed and may miss requests.
  Quarantined sources are excluded. Exact saved text is not rewritten.
- [Encrypted-content adapter](docs/encrypted-content-stage.md) is code and
  synthetic migration/restore acceptance only, not connected to live startup.
  Mail/cards/runs remain unencrypted by field in the live database. Audit has a
  separate [retained-audit encryption prototype](docs/audit-encryption-stage.md),
  not connected to live records and not an erasure feature. Nested audit secret fields are
  redacted for new entries only, not retroactively scrubbed.

Run `node eval/workflowLoad.mjs --parallel` for the isolated v2 synthetic path.
Both graph versions have embedded PostgreSQL crash/reopen, fencing, cancellation
and rollback tests. These do not certify production security, model accuracy,
independent beta acceptance or external retention/compliance.

Optional v3 bounded adaptive read-only dependency execution is implemented behind
`ENABLE_ADAPTIVE_WORKFLOW=false`. New runs persist a trusted node/dependency set
after validated extraction; no model-selected tools or open-ended replanning.
Existing v1/v2 histories stay pinned. Still default-off pending hosted acceptance.

Optional low-priority batching (local implementation pending publication): an
owner may opt in under Settings to defer newly queued likely bulk-reading saved
mail until the next noon at the configured fixed timezone offset. Explicit asks,
security/payment patterns, dates and attachments stay immediate. Classification
is fallible; saved sources remain visible and turning off releases untouched
batch jobs. Free hosting may process late. This does not combine provider requests,
add a service or promise reduced cost. Default off, no real preference changed.

`ENABLE_REPLY_JUDGE=false` stages an optional tool-free advisory review of a
provider-written suggestion against the same pre-Calendar drafting facts. It
costs an additional existing-budget inference call when separately enabled and
workspace AI consent applies. Category-only output maps to fixed warnings;
missing findings never approves completeness or tone. Fresh Calendar data is
not sent. No live activation or real semantic-quality acceptance is implied.

`npm run security:scan` checks current tracked text for selected persistent-secret
patterns and reports category/line without matched values. See
[incident and rotation preparation](docs/incident-and-rotation.md) for staged
operator steps and blocked master-key prerequisites. No real key rotation,
production incident drill or CI workflow activation has been performed.
