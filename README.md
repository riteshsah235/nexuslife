# NexusLife

**An AI chief of staff you can audit, and switch off in one tap.**

![Version](https://img.shields.io/badge/version-0.1.0-6d5cff)
![Node](https://img.shields.io/badge/node-%3E%3D22-43d3a0)
![Dependencies](https://img.shields.io/badge/runtime%20dependencies-pg-43d3a0)
![Tests](https://img.shields.io/badge/tests-56%20passing-43d3a0)
![License](https://img.shields.io/badge/license-all%20rights%20reserved-f2b04e)

**Live demo (Render free tier): https://nexuslife-dg8a.onrender.com**

Runs in demo mode on bundled sample mail — no real account is touched. Free
tier sleeps when idle, so the first load can take ~30 seconds to wake.

NexusLife is a personal AI operating layer. It reads your inbox, extracts what
each message actually asks for, checks requests against your real calendar,
drafts a reply, and puts everything on a single approval card. The current release cannot send email. Approval creates a draft only. Every step lands in a tamper-evident audit trail.

This repository is the **private MVP (vertical slice)** described in the
NexusLife Architecture Blueprint v2.0: one flow, built end to end, with the
safety rails as real code instead of promises.

---

## Table of contents

- [What it does](#what-it-does)
- [Demo mode](#demo-mode)
- [How the pipeline works](#how-the-pipeline-works)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Connecting real Gmail and Calendar](#connecting-real-gmail-and-calendar)
- [Autonomy ladder](#autonomy-ladder)
- [Security model](#security-model)
- [API reference](#api-reference)
- [Data schemas](#data-schemas)
- [Testing](#testing)
- [Deployment](#deployment)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)

---

## What it does

- **Inbox triage** - ingests mail (Gmail API in live mode, bundled sample mail
  in demo mode) and classifies what each message needs: reply, schedule,
  review, or nothing.
- **Quarantined reading** - untrusted email/PDF text is processed by an
  isolated extraction step that returns structured fields only. Instructions
  embedded in mail are data, never commands (see
  [Security model](#security-model)).
- **Deadline and slot extraction** - finds deadlines and sender-proposed
  meeting times. LLM-powered when a model API key is configured, with a
  deterministic heuristic fallback that keeps the whole pipeline working
  with zero keys.
- **Calendar conflict detection** - pure calendar math (no LLM): checks
  proposed times against live busy ranges and finds verified free slots
  inside your working hours.
- **Verified drafts** - every draft is re-checked in code before it reaches
  you: recipient is an original thread participant, offered slots are still
  free, no unexpected links, deadline consistent with the extraction.
- **One-tap approval cards** - the product's signature UI. Each card shows the
  source excerpt, summary, conflicts, free slots, policy reasons, verification
  checks and an editable draft. Approving **creates a Gmail draft** in live
  mode; in demo mode it records the exact payload locally instead. Sending is
  disabled in this release: the send implementation is absent and live startup
  rejects `SEND_ENABLED=true`. Note that `gmail.compose` itself permits sending;
  scope selection alone is not the safety boundary.
- **Autonomy ladder** - per-action-type control from L0 (observe) to L4
  (never), with hard ceilings: money, deletion and first-time external
  recipients can never run unattended.
- **Tamper-evident audit trail** - append-only, hash-chained log of every
  pipeline step, approval and policy decision. The UI verifies the chain live.
- **Editable memory** - preferences and decisions you can see, edit and
  delete. Encrypted at rest with a per-user data key.
- **Kill switch** - one action revokes the Google grant at the provider,
  removes the connection and cancels all queued work.

## Demo mode

With no Google credentials configured, the app runs on five bundled sample
emails (including a prompt-injection attempt) plus sample calendar busy data,
so the complete pipeline - triage, conflict detection, verification, approval,
audit - is reviewable immediately. Demo records are flagged `demo: true` and
labeled **sample data** in the UI; they are never presented as live inbox
state.

## How the pipeline works

The reference flow (the blueprint's "8:15 AM email"), as implemented in
`src/orchestrator.js`:

| Step | Code | Safety property |
| --- | --- | --- |
| 1. Ingest | `server.js` / `google/gmail.js` | Idempotent by message ID; one run per email |
| 2. Quarantined read | `reader.js` + `llm/provider.js` | Tool-free call; structured, schema-validated output only |
| 3. Calendar | `chronos.js` | Deterministic conflict + free-slot math |
| 4. Draft | `drafter.js` | Recipient comes from thread metadata, never from extracted text |
| 5. Verify | `verify.js` | Re-checks slots against fresh busy data; recipient and link guards |
| 6. Policy | `policy.js` | Rules engine decides auto / approve / blocked; LLM has no veto |
| 7. Approval | `orchestrator.js` + `public/` | Human taps approve; execution is idempotent by approval ID |
| 8. Audit | `audit.js` | Hash-chained append-only entries for every step |

Crashes are recoverable: interrupted runs are resumed on boot
(`resumeRuns`), and every side effect carries an idempotency key so a retry
can never double-execute.

## Architecture

The blueprint's six layers, mapped to this codebase:

| Layer | Blueprint role | Implementation |
| --- | --- | --- |
| L1 Client | PWA, approval queue | `public/` - zero-dependency SPA, mobile-friendly |
| L2 Identity & vault | OAuth, envelope keys | `google/oauth.js` (PKCE), `cryptoBox.js` (per-user DEK wrapped by master key) |
| L3 Event mesh | Webhooks, queue, idempotency | Polling sync + `Store.insertOnce` idempotency keys |
| L4 Orchestrator | Durable DAG planner | `orchestrator.js` - recorded steps, resume-on-boot |
| L5 Workers | Inbox, Chronos, Knowledge, Ledger | `reader.js`, `chronos.js`, `drafter.js` |
| L6 Verification & policy | Verifier, Policy Guard, audit | `verify.js`, `policy.js`, `audit.js` |

## Project structure

```
nexuslife/
├── public/
│   ├── index.html          # Approval queue, activity, audit, memory, settings
│   ├── app.js              # UI client (fetch-based, no framework)
│   └── styles.css          # Dark theme, responsive
├── src/
│   ├── server.js           # HTTP server, routes, sessions, static files
│   ├── config.js           # Environment configuration
│   ├── store.js            # Atomic JSON document store (one file per collection)
│   ├── cryptoBox.js        # AES-256-GCM envelope encryption (per-user DEK)
│   ├── audit.js            # Hash-chained, tamper-evident audit log
│   ├── policy.js           # Autonomy ladder, taint rules, PII minimization
│   ├── chronos.js          # Conflict detection and free-slot search (pure)
│   ├── reader.js           # Quarantined extraction + schema validation + heuristic fallback
│   ├── drafter.js          # Reply drafting (LLM or template)
│   ├── verify.js           # Deterministic pre-approval re-checks
│   ├── orchestrator.js     # Pipeline DAG, approvals, resume, idempotency
│   ├── demoData.js         # Bundled sample mail + busy ranges for demo mode
│   ├── llm/
│   │   └── provider.js     # Anthropic / OpenAI / heuristic provider abstraction
│   └── google/
│       ├── oauth.js        # OAuth 2.0 with PKCE, refresh, revocation
│       ├── gmail.js        # Read-only mail fetch + draft creation (+ gated send)
│       └── calendar.js     # Read-only busy lookup
├── test/                   # 49 tests: unit + red-team corpus + end-to-end pipeline
├── .env.example
├── render.yaml             # Render Blueprint (free plan)
├── LICENSE                 # All rights reserved
└── README.md
```

## Getting started

Requires **Node.js 22+**. There are no runtime dependencies - `npm install`
is a no-op and the app boots offline.

```bash
git clone https://github.com/riteshsah235/nexuslife.git
cd nexuslife
npm install
npm start
```

Open http://localhost:3000 - demo mode signs you in automatically with the
sample workspace. Press **Run the sample inbox** to watch the pipeline build
approval cards.

```bash
npm test     # 49 tests, including the prompt-injection corpus
npm run dev  # auto-restart on file changes
```

## Configuration

Copy `.env.example` to `.env` (or set these on your host). Everything has a
safe default; with no variables set the app runs in demo mode.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `BASE_URL` | `http://localhost:3000` | Public URL, used for the OAuth redirect |
| `SESSION_SECRET` | ephemeral | Signs session cookies. Set in production |
| `MASTER_KEY` | ephemeral | Wraps per-user data keys (64 hex chars or any strong random string) |
| `DATA_DIR` | `./data` | JSON store location |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty | Your own Google OAuth client; empty = demo mode |
| `ENABLE_DRAFTS` | `false` | Opt in to Gmail draft writing with `gmail.compose`; initial trial is read-only |
| `ENABLE_CALENDAR` | `false` | Opt in to Calendar read-only access; otherwise availability checks are unavailable |
| `SEND_ENABLED` | `false` | Must remain false. No send implementation is included; live startup rejects true |
| `LLM_PROVIDER` | `heuristic` | `anthropic`, `openai`, or `heuristic` (deterministic, key-free) |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | - / `claude-haiku-4-5` | Quarantined reader + drafter via Claude |
| `OPENAI_API_KEY` / `OPENAI_MODEL` / `OPENAI_BASE_URL` | - / `gpt-4.1-mini` / default | Any OpenAI-compatible endpoint |
| `UNDO_WINDOW_MINUTES` | `10` | Cancellable hold before a queued send (only relevant when sending is enabled) |
| `TZ_OFFSET_MINUTES` | `330` | User timezone offset for working-hours math (330 = IST) |

## Connecting real Gmail and Calendar

**Not enabled in this release.** Connector code is implemented, but the
server deliberately refuses live mode until the asynchronous Postgres store,
transactional audit/action handling, restart recovery, and live acceptance
tests are complete. Do not enter personal information into the shared demo.

The following setup describes the later connection step, not a switch that
is safe to flip today:

NexusLife uses **your own Google Cloud OAuth client** - none is bundled.

1. Create a project at <https://console.cloud.google.com>, enable the
   **Gmail API** and **Google Calendar API**.
2. Create an OAuth 2.0 client (type *Web application*) with redirect URI
   `https://YOUR_HOST/api/auth/google/callback`.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `BASE_URL`, `SESSION_SECRET`
   and `MASTER_KEY`, plus `ALLOWED_GOOGLE_EMAIL` bound to the approved account.
   Live startup remains blocked until the durable-store integration is complete.

Scope minimization is real in this build: the app requests
`gmail.readonly`, `calendar.readonly` and (optionally) `gmail.compose`.
The `gmail.compose` scope itself permits sending as well as managing drafts.
Absence of `gmail.send` is not a send barrier. This release has no send
implementation or send endpoint; live startup rejects `SEND_ENABLED=true`.

While the OAuth client is unverified, Google runs it in *testing mode*:
only listed test users can connect and refresh tokens expire quickly. That
is expected for a private MVP - see
<https://developers.google.com/workspace/gmail/api/auth/scopes> and plan
verification before any public launch.

## Autonomy ladder

Set per action type in **Settings**, enforced by `policy.js` in code:

| Level | Behavior | Example |
| --- | --- | --- |
| L0 Observe | Read-only insights | Morning brief |
| L1 Suggest | Show drafts, execute nothing | Draft reply for review |
| L2 Approve | Executes after one-tap approval (default for anything external) | Create Gmail draft |
| L3 Auto + undo | Executes with a 10-minute cancellable window | Archive newsletters |
| L4 Never | Blocked | Delete mail, payments |

Hard ceilings: payments and first-time external recipients can never exceed
L2; deletion is capped at L4. A recipient extracted from untrusted mail can
never become a destination - replies stay inside the original thread unless
you explicitly approve a new recipient on the card.

## Security model

Honest claims only (blueprint Section 4, trust **Mode A - privacy-first
managed**):

- **Envelope encryption**: every user gets a random AES-256-GCM data key,
  wrapped by the deployment master key. Refresh tokens, access tokens and
  memories are stored encrypted. Swap the master key for a cloud KMS before
  any public launch.
- **Prompt-injection defense**: mail is read by a tool-free quarantined
  reader returning schema-validated JSON; all extracted values are tainted;
  Policy Guard (code, not a model) blocks tainted recipients, new links and
  any action above its autonomy level. A red-team corpus of injection emails
  runs in CI (`test/reader.test.js`) and must always pass. This reduces the
  attack surface - it is not claimed to make injection impossible.
- **Deterministic verification**: the Verifier re-queries the calendar in
  code before a draft is shown; a hallucinated slot fails the card.
- **Tamper-evident audit**: every step, approval and policy decision is a
  hash-chained log entry; the UI shows live chain verification.
- **Kill switch**: revokes the OAuth grant at Google, deletes the connection
  and cancels queued actions. The audit trail is preserved.
- **Transport headers**: CSP, `nosniff`, no-referrer and a permissions
  policy disabling camera, microphone and geolocation.
- The model provider (when configured) sees the text it is asked to process;
  card numbers and OTPs are redacted first (`minimizePII`). Use provider
  terms with zero retention for anything sensitive.

## API reference

Session-cookie auth. All JSON.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness probe (used by Render) |
| GET | `/api/status` | Mode, connection, flags, warnings, audit verification |
| GET | `/api/auth/google/start` | Begin Google OAuth (PKCE) |
| GET | `/api/auth/google/callback` | OAuth redirect target |
| POST | `/api/demo/start` | Start the demo session (demo mode only) |
| POST | `/api/demo/ingest` | Run the pipeline on bundled sample mail |
| POST | `/api/sync` | Pull new Gmail and run the pipeline (live mode) |
| GET | `/api/approvals` | List approval cards |
| POST | `/api/approvals/:id/approve` | Approve (optional edited draft) → creates the Gmail draft |
| POST | `/api/approvals/:id/reject` | Reject; nothing executes |
| GET | `/api/events` / `/api/runs` | Ingested mail and pipeline runs |
| GET | `/api/audit` | Audit entries + live chain verification |
| GET/PUT | `/api/delegations` | Autonomy levels (validated against ceilings) |
| GET/POST/DELETE | `/api/memories[/:id]` | Editable, encrypted memory |
| POST | `/api/killswitch` | Revoke Google access, cancel queued work |
| POST | `/api/logout` | End the session |

## Data schemas

Demo storage uses JSON collections under `DATA_DIR` (one file per collection).
With `DATABASE_URL`, collections are documents in PostgreSQL.

**Event** (one per ingested message; `externalId` is the idempotency key)

```json
{
  "id": "evt-...", "userId": "user-...", "source": "gmail|demo",
  "externalId": "gmail-message-id", "threadId": "...",
  "from": "sender@example.com", "fromName": "Sender",
  "participants": ["sender@example.com"],
  "subject": "...", "snippet": "...", "bodyText": "...",
  "attachments": [{ "filename": "...", "mimeType": "...", "size": 0 }],
  "receivedAt": "ISO-8601", "status": "new",
  "extraction": { "see below": "..." }
}
```

**Extraction** (the quarantined reader's validated output; every field is tainted)

```json
{
  "summary": "...", "senderEmail": "...", "senderName": "...",
  "request": "...", "deadline": "ISO-8601|null",
  "proposedTimes": [{ "start": "ISO-8601", "end": "ISO-8601" }],
  "requestedAction": "reply|schedule|review|none|other",
  "attachmentSummary": "...|null", "injectionSuspected": false
}
```

**Run** (one pipeline execution; steps are recorded for audit and resume)

```json
{
  "id": "run-...", "eventId": "evt-...", "userId": "...",
  "state": "extract|calendar|draft|verify|policy|approval_pending|done|failed|blocked",
  "steps": [{ "name": "extract", "at": "ISO-8601", "ok": true }],
  "createdAt": "ISO-8601", "costTokens": 0
}
```

**Approval card**

```json
{
  "id": "appr-...", "runId": "run-...", "status": "pending|executed|rejected|approved_auto",
  "actionType": "draft.create",
  "draft": { "to": ["..."], "subject": "...", "bodyText": "...", "generator": "template|anthropic|openai" },
  "verification": { "ok": true, "checks": [{ "name": "...", "ok": true, "detail": "..." }] },
  "policy": { "verdict": "approval", "reasons": ["..."] },
  "conflicts": [], "freeSlots": [{ "start": "...", "end": "..." }],
  "sourceEvent": { "id": "...", "from": "...", "subject": "...", "snippet": "...", "demo": false }
}
```

**Action** (the executed side effect; `idempotencyKey = approve:<approvalId>`)

```json
{ "id": "act-...", "tool": "draft.create", "payload": { "draft": "..." },
  "idempotencyKey": "approve:appr-...", "status": "queued|done", "approvedBy": "user-..." }
```

**Audit entry** (append-only, hash-chained)

```json
{ "id": "audit-42", "seq": 42, "userId": "...", "type": "run.verify",
  "details": {}, "at": "ISO-8601", "prevHash": "sha256-hex", "hash": "sha256-hex" }
```

**Connection** (Google grant; tokens always encrypted)

```json
{ "id": "conn-...", "provider": "google", "email": "...",
  "scopes": ["..."], "encRefreshToken": "v1:...", "status": "active" }
```

## Testing

```bash
npm test
```

56 tests including HTTP access-control, OAuth signature/nonce validation, and an embedded PostgreSQL adapter suite:

- `chronos.test.js` - conflict detection, slot finding across IST working
  hours, fully-busy windows, busy-range merging
- `policy.test.js` - autonomy ladder, L4 blocks, ceiling clamping, tainted
  recipients, first-time-recipient approvals, PII redaction
- `audit.test.js` - chain verification, tamper and deletion detection,
  secret redaction
- `reader.test.js` - schema enforcement, heuristic extraction, and a
  **5-email prompt-injection corpus** whose output must stay structured and
  flagged, with the hostile address never becoming a recipient
- `verify.test.js` - busy-slot detection, recipient guard, link guard
- `pipeline.test.js` - the full vertical slice on sample data: card creation,
  verified slots, idempotent approval execution, injection containment and
  audit coverage

Before calling a deployment ready, verify on the live URL: load the page,
run the sample inbox, approve a card, reject one, check the audit chain chip
reads *chain intact*, and exercise the kill switch.

## Deployment

Deployed on **Render** as a free Web Service. The current manual deployment
uses Oregon; the included `render.yaml` template selects Singapore:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Region | Oregon |
| Plan | Free |
| Build command | `npm install` |
| Start command | `node src/server.js` |
| Health check | `GET /health` |

Notes:

- The free plan sleeps after inactivity; the first visit after sleep waits
  while the instance wakes. A sleeping instance is not running background
  sync - live Gmail polling is best-effort on this plan, not an always-on
  guarantee.
- The free plan's disk is ephemeral: the JSON store resets on redeploy or
  restart. Do not use the JSON store for real mail on this host. The prepared
  `pgStore.js` adapter is selected when `DATABASE_URL` is configured, but
  live mode remains deliberately disabled pending real-provider acceptance. A free external Postgres
  service is the planned route; no paid disk or plan is needed for the demo.
- Set `SESSION_SECRET` and `MASTER_KEY` as environment variables
  (`render.yaml` can generate them). Without a stable `MASTER_KEY`,
  encrypted tokens cannot survive restarts.
- Keep the instance count at one; the store is per-process.

## Known limitations

- Single-user MVP. The session model, JSON store and one-instance
  assumption are not multi-tenant.
- Demo mode data is bundled sample content, clearly labeled; it is not a
  live inbox.
- Live Gmail sync is pull-based (`/api/sync`), not push; Pub/Sub webhooks
  are on the roadmap. On Render's free plan the app sleeps when idle.
- The heuristic extractor is a transparent fallback, not a substitute for a
  model: it handles common date/sender patterns and flags injection attempts,
  but nuanced mail benefits from configuring an LLM provider.
- Semantic memory (embeddings) is intentionally deferred - encrypted vector
  search needs a design that honest encryption supports first.
- Unverified Google OAuth clients run in testing mode (test users only,
  short-lived refresh tokens) until Google verification and a CASA assessment
  are completed.

## Roadmap

- Pub/Sub push ingestion and durable background cycles (morning brief)
- Ledger worker: receipt/invoice extraction into an encrypted ledger
- Knowledge & tasks: PDFs and notes to checklists and milestones
- Undo-window UI for L3 auto actions
- Postgres + KMS migration, then attested enclaves (trust Mode C)
- Study-planner skill pack
- Google OAuth verification and CASA assessment for public launch

---

Built by [riteshsah235](https://github.com/riteshsah235). Private repository;
&copy; 2026 Ritesh. All rights reserved.

## Current hardening and database migration status

Local tests cover signed session forgery and expiry, cross-user read/write
rejection, explicit same-origin write checks, browser-bound expiring OAuth
state, PKCE, and Google ID-token signature, issuer, audience, nonce and expiry
validation. Reconnection preserves the existing per-user encryption key.
Live mode requires a stable master key, stable session secret and explicit
approved Google email. These checks are tested locally, not a security audit.

The asynchronous Postgres adapter has parameterized queries and transactional
read-modify-write operations. Its SQL tests run against embedded PostgreSQL
(PGlite), not Neon. Server and audit access now use async calls. Audit append and approval claims
are transactional; an interrupted or timed-out Gmail write becomes uncertain
and cannot be retried automatically. Local tests include concurrent approval
claims, concurrent audit append, transaction rollback and interrupted-action
recovery. The installed `pg` driver requires verified TLS (`sslmode=verify-full`).
Remaining: a real database connection, provider restart/key-recovery acceptance,
and end-to-end acceptance on free hosting. The live-mode startup guard remains
closed until those checks pass. PGlite is a development-only test dependency. No database account has been created by this release.


### Initial private Gmail trial

The first live connection is restricted to the selected test account and requests only sign-in identity and Gmail read-only access. Reply text is prepared inside NexusLife; it is not a Gmail draft. Gmail draft-writing, Calendar access and sending are not connected in this trial. Availability checks explicitly report unavailable, and the app cannot approve a Gmail write while draft writing is disabled. The broader calendar-check and reviewable Gmail-draft goals remain unfinished until their separate access and acceptance checks are completed.

The PostgreSQL live-storage gate is enabled only after successful database initialization. The deployed provider restart was tested using synthetic data before enabling live mode. This is a private trial, not a public launch or an independent security audit.
