# Private-beta incident and rotation checklist

This is an operator preparation checklist, not a completed incident drill,
legal determination, recovery proof or permission to access an account.
No keys have been changed by writing this document. No automated operator
endpoint is exposed. Execution requires the owner's approved scope and a working
provider account, secure secret entry and verified recovery path.

## Stop and preserve

1. Record UTC time, observed symptom, affected account/workspace IDs and last
   known revision. Keep tokens, message bodies and backup URLs out of tickets,
   chat, screenshots and committed files. Preserve minimal private evidence in
   an approved restricted destination. Do not export production data for a drill.
2. For a suspected stolen Google grant, use the user's provider controls to
   revoke that specific grant and verify revocation. App disconnect requests
   revocation and cancels queued work, but a provider failure is not proof of
   revocation. A request already sent cannot be recalled.
3. For an app-session compromise, invalidate the affected app sessions. If a
   session-signing secret may be exposed, arrange a deployment-wide session
   reset with the owner first. Changing it signs everyone out. Keep independent
   Google/verified-email recovery working; do not remove the last login path.
4. For broader compromise, stop new provider work and fence writes using the
   reviewed maintenance workflow. The generation-fencing implementation exists,
   but a secured production operator runner and real pause acceptance are not
   established. If those are unavailable, use the host's approved service stop
   control, expect downtime and verify the state instead of assuming pause.
5. Do not delete audit history or overwrite the database as a containment step.
   Audit history may itself contain private identifiers. Restrict access and
   preserve it without publishing it.

## Match the secret, not a blanket rotation

| Item | Consequence | Safe preparation before an authorized change |
| --- | --- | --- |
| Groq API key | New inference requests fail with old key | Disable AI, create/replace through provider's secure flow, update protected host secret, test only fixed synthetic request with the owner-approved route, then revoke old key and verify |
| Google OAuth client secret | Token refresh/exchange may fail | Keep client ID, redirect origin and scopes unchanged, use provider-supported overlap only if verified, test the owner's expected sign-in/refresh route, revoke old secret after confirmation |
| App session signing secret | Existing app sessions no longer validate | Warn about sign-out, verify independent login recovery and save new secret only through secure host/vault controls |
| Database connection credential | App reads/writes can fail during change | Verify current provider rotation procedure, TLS destination and least access, arrange protected host update, verify synthetic writes and normal private status before revoking old credential |
| Encryption master key | Existing wrapped workspace keys become unreadable | Never replace directly. Verified backup/key custody, paused generation fence, dual-key rewrap, complete validation and tested recovery are required. Current production recovery is unverified, so this change is blocked |
| Retained audit key | Older retained audit can become unreadable | Separate custody/retention and audited rewrap workflow, never ordinary workspace deletion or direct environment replacement |

No row authorizes execution. Verify current provider mechanics at execution time.
Never paste a secret into chat or logs. Failed validation means stop, not proceed
on the assumption that a future retry will work. Keep the old valid recovery
material until the new path is verified, subject to provider compromise policy.

## Recovery and communication

- Identify affected owner accounts and actual disclosures from evidence. Do not
  infer compromise from a timeout or claim safety from absence of a log.
- Provider calls, revoked credentials and database restores need explicit result
  checks. A successful deployment alone does not prove all wrapped keys decrypt.
- Any restore must establish destination, overwrite behavior, retention, cost and
  key availability first. Current Neon/Render recovery paths remain unverified.
- Notification, breach-reporting deadlines and audience depend on applicable law
  and the actual incident. Seek qualified review, do not invent a universal
  deadline or claim compliance from this checklist.
- Owner communication should state what is known, unknown, contained and still
  being checked, without private evidence or credentials. No outgoing messages
  or regulator reports are automatically sent.
- Resume only after the affected credential path and owner/data boundary pass,
  pending queues are reconciled, and the compatible pause fallback is known.

## Abuse and local checks

The app has bounded requests, auth/API rate limits, per-owner inference quotas,
read-only provider adapters and quarantine rules. These are partial defenses,
not an abuse operations team or independent penetration test. Do not send a
suspicious source a detection notice. Repeated abuse needs a scoped operator
review; never grant broader credentials to make a failed request work.

`npm run security:scan` scans current tracked text for selected token/private-key,
credentialed PostgreSQL URL and JWT-like patterns. It reports file, category and
line, never matched values. Binary/oversize/nonregular files are reported as
skipped. It does not scan history, ignored files, environment or dependencies,
and a clean scan is not proof of no secrets. Before enabling hosted CI, verify
repository workflow permission, account limits, secret access and any billing.
No GitHub Actions execution or new service is configured by this tranche.
