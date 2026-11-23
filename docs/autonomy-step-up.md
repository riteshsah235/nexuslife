# Autonomy changes and recent identity verification

Loosening a rule now requires explicit identity verification within five minutes.
Never (L4) is the most restrictive setting, not the highest permission. Moving
from L4 to another level therefore requires verification. Restricting a rule
continues to work without it. Partial updates preserve other rules instead of
silently resetting omitted settings to defaults. Unsupported levels still fail
the existing per-action ceiling. The save and audit happen atomically against
current session and settings in a store transaction.

Google has a separate identity-only verification route. It uses the existing
PKCE/nonce/browser binding, a state bound to the current session/owner, max_age0,
and requires a signed ID token whose auth_time is within five minutes. A new
ID token's issued-at alone is not accepted as proof of recent authentication.
The callback must return the same Google subject; it cannot connect Gmail,
change account, merge tenants or add a Gmail/Calendar scope. A cancelled or
failed verification changes no autonomy rule.

Email-password sign-in already requires a fresh signed Firebase auth_time and
current account lookup. A newly verified email session can therefore use that
authentication time. Existing sessions have no inferred step-up timestamp.
Google's normal account chooser or an old app cookie does not count. Signing
in normally remains available without loosening a rule. Five-minute freshness
is not a passkey, MFA or independent proof of account security.

This changes the app's control surface, not Instinct's permission to change the
owner's settings. No real user's delegation settings or session verification
are changed during release testing. Sending and draft writing stay disabled.
Passkeys/WebAuthn are not implemented by this release.
