# Inference accounting and bounded allowances

Processing retains both ceilings: ten owner attempts and forty deployment-wide
attempts per UTC day. The fixed sample check has its existing separate two per
owner / ten global attempt limit. This stage adds a shared call-level allowance
for both routes, before every provider request. It does not enable AI or change
any workspace's consent.

Each request reserves 16,384 conservative units atomically. Owner/day allowance
is 131,072 units and deployment/day allowance is 524,288 units. A call sends at
most 12,000 UTF-8 bytes of JSON messages and asks for at most 2,500 completion
tokens. These bounds intentionally trade capacity for protection. Units are not
a proof of a provider tokenizer's exact token count and not a money cap.

On a valid provider usage result, settlement replaces the reservation with the
reported prompt plus completion tokens. Settlement is idempotent. A reported
amount above the reservation is recorded in full, not clamped away. Network
errors, timeouts, HTTP errors, missing usage or malformed usage keep the whole
reservation; an unknown result never frees capacity for another request.
A crash before settlement therefore consumes allowance conservatively.
The reserve/settle records contain counters, IDs and UTC day only, not private
mail, prompts, completions, provider credentials or costs. Owner export/deletion
includes those records under the existing budgets collection.

If input size or allowance rejects a call, the existing extraction/drafting
fallback remains rules/template with its honest label. Daily status shows the
owner's accounted units and provider-reported tokens, never global usage.
This is provider-reported usage plus unresolved allowances, not actual billing,
verified tokenisation, model accuracy, a pricing estimate or a paid-service
approval. There are no new inference calls in the release acceptance tests.

Future cost reporting needs current model prices, pricing revision, provider
billing reconciliation and the user's money authority. This stage does not
make those claims. Rules-only workflows consume no provider allowance.
