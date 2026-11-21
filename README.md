# NexusLife

A private inbox-review workspace. Read a message, prepare reply text, review the evidence, stay in control.

**Application:** https://nexuslife-dg8a.onrender.com/
**Status:** tested private beta, not a verified public Gmail product or a production availability promise.
**License:** all rights reserved. This is a private repository.

## What works now

- Google identity sign-in using a signed, verified identity token, PKCE, browser-bound state and nonce checks. Account login requests name and verified email only.
- A separate private workspace for each Google subject, server-side sessions, sign-out and a separate per-user encryption key. A typed email address alone is never accepted as proof of ownership.
- Optional Gmail connection, separate from login. The current hosted Gmail connection remains limited to the approved private trial account.
- Manual Gmail read-only sync of the newest 10 messages, message deduplication, heuristic extraction and template reply text, review cards and private account preferences.
- Server-side ownership checks on account APIs. PostgreSQL queries scope workspace reads by owner and use indexed JSON lookups.
- Light/dark theme independent of API loading, saved locally, with accessible labels, system preference fallback and responsive account controls.
- An append-only hash-chained audit record. Each account can see only its own entries. The account view is not a claim that a partial excerpt independently proves the whole chain.
- Durable PostgreSQL data with verified TLS, bounded connection pool and query timeouts. Existing working Gmail grants are preserved during identity-only login.

**Not connected in the hosted trial:** Calendar, Gmail draft writing, email sending, paid AI inference, background inbox automation, payments or other integrations. Sending is disabled at startup and the implementation cannot send mail. Reply text stays inside NexusLife. Do not rely on its unverified meeting availability or heuristic extraction without review.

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
| `ENABLE_DRAFTS=false`, `ENABLE_CALENDAR=false` | Remain false in this release |
| `LLM_PROVIDER=heuristic` | Deterministic trial extraction; no AI service key required |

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
| POST | `/api/sync` | Manual read-only inbox pull for signed-in connected account |
| GET | `/api/approvals`, `/api/events`, `/api/runs` | Current user's workspace records |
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

Synthetic OAuth tests simulate the provider and do not prove Google's current live consent behavior. Hosted acceptance must separately check actual sign-in, selected identity, persisted data and restricted feature flags. Browser acceptance checks cover phone/desktop layouts, both themes, theme persistence and theme operation when the status API fails. A passing test suite or dependency audit is not a security certification.

## Deployment and rollback

The existing service uses the **free Render web service** and free Neon PostgreSQL. No paid tier is enabled. Render deploys commits from this repository's `main` branch. `render.yaml` uses `npm ci` and exposes `/health` for process health.

Before a release:

1. Back up the database through the operator's supported export path and record restore instructions. Do not assume the free service provides continuous recovery.
2. Run the tests, dependency audit and browser acceptance.
3. Check environment flags, callback origin, stable keys and database TLS. Never rotate the encryption master key during an ordinary code deploy.
4. Deploy an atomic commit, then verify sign-in and retained private data after restart.
5. On a failed release, use Render's supported rollback for a recent prior deploy. Review database compatibility before reverting a migration. The changes in this release add indexes and optional identity metadata without deleting existing users or Gmail connections.

Do not roll back a working release merely to change the URL. The existing URL stays the same on redeployment.

## Gates before a public production launch

This is **not** a claim of unlimited users, tested high concurrency, production SLA, independent security review or completed Blueprint v2.0.

- Confirm the required login methods and choose a verified-email service if arbitrary-provider email login is required.
- Complete the applicable Google branding, privacy/domain and data-access review before broad Gmail onboarding. Do not bypass test-user or verification restrictions.
- Establish terms/privacy disclosures, consent/retention policy, user export/deletion, incident response, abuse handling and backup/restore drills.
- Add bounded pagination/quotas, distributed rate limits and job queues, load-test a stated traffic target and measure database plans. Current global audit appends serialize transactions; this is a known throughput limit, not a horizontal-scale architecture.
- Add observability and secret/key rotation procedures. Message payloads and audit snippets are not all application-level encrypted; per-user envelope encryption currently covers tokens and preferences. Database access remains sensitive.
- Resolve infrastructure availability. Render explicitly advises against Free instances for production applications. Free web services sleep after 15 idle minutes, take about a minute to wake and have monthly usage limits. Upgrading costs money and has not been authorized. Do not use synthetic traffic to evade sleep.
- Implement and separately authorize remaining Calendar, Gmail draft, AI and background-work features. The current app never automatically replies or commits calendar plans after sign-in.

## Sources

- Google OpenID Connect: https://developers.google.com/identity/openid-connect
- Google web-server OAuth: https://developers.google.com/identity/protocols/oauth2/web-server
- Gmail scope classification: https://developers.google.com/workspace/gmail/api/auth/scopes
- Restricted-scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Render free-instance limitations: https://render.com/docs/free

Copyright 2026 Ritesh. All rights reserved.

### Verified email/password login

Email/password signup uses Firebase Authentication Spark and its managed verification sender. The browser sends credentials directly to Firebase over HTTPS; NexusLife stores neither passwords nor refresh tokens. Set `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` (public Firebase web config), and `EMAIL_AUTH_ENABLED=true` only after enabling Email/Password in that same Firebase project. No Firebase service-account key is used.

The server verifies RS256 signatures against Google's fixed Secure Token certificate endpoint, issuer, project audience, expiration, issued/auth times, password provider and verified-email claim. It also checks the current Firebase account before opening a one-hour application session. Password changes do not terminate an already-open application session instantly; it expires within one hour or can be signed out. Provider outages fail closed. Certificate keys have bounded cache lifetimes.

Google and email/password identities are intentionally separate, even for the same address. There is no automatic email-based linking or inbox access. The existing 2804 Gmail trial requires its original Google identity; a new email/password workspace is empty. This avoids account-takeover through unsafe linking but is not a finished account-linking product.

Spark currently permits 1,000 verification emails/day and 150 password-reset emails/day. Email-link login is disabled. Quotas, anti-abuse checks and recipient deliverability can limit signup; free tiers do not provide an unrestricted production SLA. No billing account, custom domain, Analytics or paid upgrade is required by this integration.

Sources: https://firebase.google.com/docs/auth/limits , https://firebase.google.com/pricing , https://firebase.google.com/docs/reference/rest/auth , https://firebase.google.com/docs/auth/admin/verify-id-tokens .
