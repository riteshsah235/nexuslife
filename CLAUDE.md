# CLAUDE.md

Guidance for Claude Code sessions working on NexusLife. Read this first, then
`README.md` and `docs/blueprint-coverage.md` before changing behaviour.

## What this is

NexusLife is a private-beta AI email and calendar assistant. It reads synced mail,
extracts requests and deadlines, checks calendar free/busy, and prepares reply
suggestions as review cards. **It sends nothing.** Target user: students and
early-career people who miss deadlines buried in email.

- Live: https://nexuslife-dg8a.onrender.com/ (Render free web service, deploys from `main`)
- Owner: Ritesh (GitHub `riteshsah235`). He is a student: explain decisions simply.

## Hard rules (from the owner, do not relax without his explicit approval)

1. **Free tiers only.** No paid services, plan upgrades or new accounts without asking.
2. **No sending.** Email sending, Gmail drafts and Calendar writes stay OFF:
   `SEND_ENABLED=false`, `ENABLE_DRAFTS=false`. Live startup rejects `SEND_ENABLED=true`;
   keep that guard. Calendar access stays read-only (free/busy + .ics import).
3. **No secrets anywhere.** Never write keys, tokens, passwords, passphrases or
   connection strings into code, commits, tests, logs, issues or chat. Env vars only.
   Tests use obviously synthetic values (`synthetic-...`). Run `npm run security:scan`
   before committing. Never ask for the backup passphrase.
4. **Be genuine.** No fake users, activity, metrics, testimonials or claims in the
   README or UI. Label unconfirmed values as unconfirmed. Synthetic eval results must
   be called synthetic.
5. **UI style.** Clean and aligned, lots of white space, large black type, soft cards,
   green action buttons. Must not look generic or "AI-generated". Footer text stays
   exactly `@2026 NexusLife, All Right Reserved`.
6. **Test before pushing.** `npm test` must pass. Show the owner a preview before large
   UI changes. Push small, clear commits straight to `main`. The owner asked for no
   extra branches or pull requests (6 Dec 2026). Render deploys `main` to the live link.
7. **Ask the owner only for decisions or access.** Keep the README professional and
   keep the production link in it.

## Commands

```sh
npm ci                 # install (Node 22+)
npm test               # node --test test/*.test.js  (~1 min, embedded Postgres via pglite)
npm start              # http://localhost:3000; no Google creds = shared sample-data demo
npm run dev            # same with --watch
npm run eval           # rules eval on 30 labelled synthetic messages (no AI, no network)
npm run eval:triage    # triage eval
npm run eval:workflow  # synthetic workflow load check
npm run security:scan  # heuristic secret scan of tracked files (not history)
npm audit --omit=dev
```

Baseline on 6 Dec 2026: 527 tests, 526 pass, 1 skipped, 0 fail.

## Architecture

- Plain Node.js HTTP server (`src/server.js`), ES modules, no framework, no build step.
  Static multi-page UI in `public/` (home, login/signup, workspace, about, source).
- Storage: PostgreSQL document store (`src/pgStore.js`, verified TLS, bounded pool) on
  Neon free. `src/store.js` is the local synthetic-demo store only.
- Durable job queue in Postgres (`src/workQueue.js`): transactional claims, 5-minute
  leases, backoff, 3-attempt ceiling. Hourly checks only run while the host is awake.
- Identity: Google sign-in (verified ID token, PKCE, state, nonce) and verified
  email/password via Firebase (`src/firebaseAuth.js`). Passkeys (`src/passkeys.js`).
  Server-side sessions, per-user workspace and encryption key (`src/cryptoBox.js`).
  Google and email logins are separate workspaces (no identity merging).
- Gmail (`src/google/`): optional, read-only, separate from login, limited to
  `ALLOWED_GOOGLE_EMAIL`, newest 10 messages. Calendar: read-only primary free/busy.
- AI: Groq `openai/gpt-oss-20b` via `src/llm/provider.js`, tool-free, strict output
  schema, injection checks before inference, redaction of emails/URLs/keys/long
  numbers, daily quotas. Calendar times are added by code after the AI step and are
  never sent to Groq. Default `LLM_PROVIDER=heuristic` uses no external AI.
- Core flow: `src/orchestrator.js` (policy, extraction, verification, review card),
  `src/tasks.js`, `src/triage.js`, `src/ledger.js`, `src/packs.js`, `src/audit.js`
  (hash-chained audit log).

## Environment variables (names only; values live in Render, never in git)

PORT, BASE_URL, NODE_ENV, TRUST_PROXY, SESSION_SECRET, MASTER_KEY, DATABASE_URL, DATA_DIR,
GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ALLOWED_GOOGLE_EMAIL, SEND_ENABLED (false),
ENABLE_DRAFTS (false), ENABLE_CALENDAR, USER_TIMEZONE (Asia/Kolkata),
EMAIL_AUTH_ENABLED, FIREBASE_PROJECT_ID, FIREBASE_API_KEY, LLM_PROVIDER, GROQ_API_KEY,
GROQ_MODEL, GROQ_ZDR_CONFIRMED, UNDO_WINDOW_MINUTES, TZ_OFFSET_MINUTES,
ENABLE_WORKFLOW_GRAPH, ENABLE_ADAPTIVE_WORKFLOW, ENABLE_REPLY_JUDGE.

`.env.example` lists them with empty values. **Never rotate or regenerate
`MASTER_KEY`**: changing it makes stored encrypted data unreadable.

## Known limits

- Render free sleeps after 15 idle minutes (about a minute to wake). The README says
  not to use synthetic traffic to dodge sleep; prefer a friendly "waking up" state.
- Google OAuth client is External/Testing: "unverified app" warning, refresh tokens
  can expire after 7 days. Removing it needs Google verification (possible paid
  security assessment for restricted Gmail scopes). Ask before anything paid.
- Unproven end to end on real devices: signup, password reset, Google login, passkeys.
- Deferred by the owner: live encryption migration, scheduled morning/evening summaries.

## Roadmap order (from the owner's handoff, Dec 2026)

1. Public-repo safety (secret scan, .env handling, LICENSE, README top, screenshots).
2. Prove untested auth flows end to end and add tests.
3. Reliability on free Render: waking-up state, health checks, error logging.
4. Core loop quality with a small labelled eval set, reported honestly.
5. Cancellable approval queue design, sending still off.
6. Google OAuth verification material; report cost and time before anything paid.
7. Onboarding, in-app feedback, waitlist page, changelog for 5 to 10 real beta users.
