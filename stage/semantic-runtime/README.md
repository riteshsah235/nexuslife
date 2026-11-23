# Isolated local embedding feasibility stage

Not imported by the app or installed by its ordinary build. No HTTP route,
background job or account access. It is not a completed semantic feature.

Pinned runtime4.3.2 was verified against the npm registry on24 November2026.
Documentation still labels3.8.1 as stable; an isolated3.8.1 dependency audit found
high-severity sharp/libvips advisories, so it was rejected. The4.3.2 locked
installation reported zero advisories at review time, not a security guarantee.
Install scripts were disabled during the probe. Package dependencies/license and
native runtime are still subject to independent review before activation.

The fixed model revision and six artifact hashes are in model-manifest.json.
No model weights are committed. Obtain only those exact data artifacts from the
named model revision, place under models/minilm preserving paths, and verify
license obligations. The explicit probe verifies byte sizes and SHA256 before
loading. It disables remote models, FS cache and fetch, fixes CPU execution and
one intra/inter-op thread, and accepts no user input. Neither it nor the app
automatically fetches model files. Do not execute arbitrary model repository code.

The development probe4.3.2 used zero fetches, returned384-dimensional vectors,
and about168MB peak RSS for three short synthetic English sentences. The staged
index integration probe used about178MB with four synthetic sources. These are
local-machine observations, not a bound for the free Render host. Concurrent
HTTP/PDF/model load, token limits, chunk throughput and worst-case native memory
must be measured before embedding is considered for the512MB free instance.
A negated cycling source ranked second in the index probe, illustrating that
similarity does not establish a fact or handle negation reliably.

Sources checked:
- https://huggingface.co/Xenova/all-MiniLM-L6-v2/blob/main/README.md
- https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/main/onnx
- https://huggingface.co/docs/transformers.js/en/tutorials/node
- https://huggingface.co/docs/transformers.js/custom_usage
- https://render.com/docs/compute-plans

Do not activate, upload real mail, add an external provider or change host capacity
because this local probe works. License notice, model integrity, source fencing,
owner export/removal, recovery, capacity and hosted synthetic acceptance remain
separate checks. Current app publication is blocked independently.

Additional local bounded stress:128 sequential400-character synthetic English
chunks used about178MB peak RSS; actual staged subprocess with empty environment
returned two valid384-dimensional vectors. A fresh pinned integrity probe peaked
about188MB. Parent serializes one child, caps input/output and120-second runtime,
kills on failure/timeout and waits for child closure before releasing the slot.
The96MB V8 limit does not cap native ONNX allocations. This is not OS network
isolation; fetch is blocked and remote model loading disabled, but native runtime
still shares the host security boundary. A memory/cgroup acceptance and combined
app/PDF load are still required. The tokenizer caps256 word pieces, which can
truncate some400-character inputs; exact excerpt spans show supplied chunks, not
a guarantee every character influenced the vector.

Combined synthetic sample: HTTP demo server plus staged128-chunk subprocess and
ten small PDF parses sampled about445,000KiB process-tree RSS. All finished, but
this is too close to512MB for activation evidence, especially without Postgres,
adversarial allocation, allocator peaks or actual0.1CPU throttling. A shared
process-local heavy-compute admission now denies simultaneous PDF/model children
and waits for process close before releasing. This reduces overlap, not a native
memory bound, host capacity proof or permission to activate. It does not govern
other processes/instances. Keep the semantic stage disconnected.
