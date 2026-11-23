# Next local retrieval tranche: acceptance contract

This is a design, not implemented or activated. Existing exact and related-word
search remains the current behavior. Do not label the current small concept map
a general embedding model or its encrypted result cache a vector database.

## Required boundary

- Use only owner-filtered already-saved mail, editable memory, active owner-authored
  context/decision records and already-decrypted saved PDF pages. No automatic
  repository access, external research, provider retrieval or Calendar context.
- A local general embedding model needs a pinned reviewed artifact, license,
  tokenizer/runtime and measured memory/start time on the existing free host.
  Never download and execute arbitrary model repository code. Do not introduce a
  cloud embedding provider, paid service or new account without approval.
- The current process-wide retrieval cache has a fresh-input hash and encryption,
  but it does not remove fresh DB/decrypt work. Do not present reusing it as this
  outcome. Sparse term-vector persistence can be useful engineering, but does
  not complete general semantic embeddings.
- Persist no plaintext vector, extracted content, raw query or raw keyword list.
  Whole index payloads need owner-key authenticated encryption, format/model and
  content-snapshot versions, bounded source/chunk/token/vector counts and a
  hard storage cap. Embeddings can leak content and count as sensitive data.
- Always rebuild a fresh owner/source visibility snapshot before reuse. Changed,
  deleted, superseded, corrupted or newly quarantined sources must be unavailable
  immediately, even if invalidation cleanup fails. A saved vector is not proof
  that its source remains visible. Do not serve stale excerpts from the index.
- Source IDs, page and exact character offsets bind every chunk. UI excerpts
  come from current eligible originals, not model-generated claims. Similarity
  is ranking, never confidence, verified truth, user preference or tool authority.
- New collections require owner export/removal, count/size encryption-readiness
  inventory, corruption/cross-owner tests and migration compatibility. Data
  encryption staging must not silently omit a newly added collection.

## Context graph

Explicit owner record links remain explicit links. Automatically inferred
relationships must be labeled inferred, source-backed and editable/removable;
never turn an inferred edge into a preference, decision, task, deadline or grant.
Conflicting owner records/source dates remain separate. A derived graph can
support retrieval without persisting invented facts. No source can instruct a
later worker merely by being retrieved or by sharing a project keyword.

## Acceptance before integration

1. Independent synthetic retrieval cases for related phrasing, negation,
   contradictory dates, off-topic overlap and multilingual input. Report the
   tested boundary rather than a universal quality score.
2. Zero cross-owner result under identical IDs/queries and deliberate envelope
   swap, stale hashes, missing keys, source mutation, quarantine and deletion.
3. Key mismatch/corrupt index fails closed with a visible rebuild/unavailable
   state, not an empty successful search or a fabricated hit.
4. Exact citations after normalization/chunking; repeated text has stable
   positions and page boundaries, not guessed character offsets.
5. Reopen and concurrency tests: interrupted replacement leaves either the old
   source-bound valid index or no reusable index, never a half-updated payload.
6. Measured process peak memory, cold-start/download behavior and bounded DB
   size on a separate synthetic fixture. No real inbox sent to a new model.
7. Default-off hosted synthetic acceptance and payload cleanup, compatible
   pause fallback and no conversion/reprocessing of existing real review cards.

Public artifact/license/runtime and host capacity are unresolved checks, not
proof this requires a paid service. Investigate those before recommending a
provider/account change. Publication is independently blocked and v3 remains off.
