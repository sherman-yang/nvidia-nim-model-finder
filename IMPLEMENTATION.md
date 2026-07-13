# Implementation

## Architecture

The project is a Node.js and Express server with a vanilla HTML, CSS, and JavaScript frontend.

- Backend entrypoint: [nvidia-model-server-info.js](nvidia-model-server-info.js)
- Model-card populate script: [populate_specs.js](populate_specs.js) (also exposed as `npm run populate-specs`)
- Persisted spec data: [model_specs.json](model_specs.json) — committed to the repo, read at runtime
- Frontend files: [public/index.html](public/index.html), [public/app.js](public/app.js), [public/styles.css](public/styles.css)
- Startup wrapper: [start.sh](start.sh)
- Model-card fetching design notes: [docs/MODEL_CARD_FETCH.md](docs/MODEL_CARD_FETCH.md)

## Backend Responsibilities

The backend:

- serves the static frontend
- reads the API key from `process.env.NVIDIA_API_KEY`
- fetches the NVIDIA model list
- fetches metadata for each model
- filters out rows that appear inactive, deprecated, retired, disabled, or otherwise unusable
- merges publisher-stated `contextLength`, `maxOutputTokens`, and plain `labels` from `model_specs.json` into matching rows
- merges persisted live test results back into the row set
- exposes endpoints for loading models, testing one model, populating specs from build.nvidia.com, and clearing caches

## Data Loading Flow

1. `GET /api/models-with-metadata` calls NVIDIA `GET /v1/models`.
2. The raw catalog is de-duplicated by `modelId`.
3. For each remaining model, the server calls the per-model metadata endpoint.
4. Metadata is flattened into a single row object.
5. The row set is de-duplicated again by `modelId` as a protective final pass.
6. Active and usable rows are kept.
7. Spec data from `model_specs.json` is injected into matching rows: `contextLength`, `maxOutputTokens`, and `labels` (plain tags only, colon-prefixed system labels are stripped at injection time).
8. Cached live test results from `model_limits_cache.json` are merged in. Spec values win over probed values — the probe cache only fills in gaps when the spec did not provide a number.
9. The final response returns:
   - `columns`
   - `rows`
   - `fetchedAt`
   - `modelCount`
   - `totalModelCount`
   - `filteredOutCount`
   - `duplicateModelCount`
   - `apiKeyConfigured`

`model_specs.json` is hot-reloaded on `mtime` change, so editing the file (or a `populate-specs` run) takes effect on the next list request without a server restart.

## Flattened Row Model

Each row begins with stable fields such as:

- `liveTest`
- `modelId`
- `publisher`
- `labels`
- `contextLength` (publisher-stated, shown as `Context (Card)`)
- `deployedContextLength` (probed, shown as `Context (Deployed)`)
- `maxOutputTokens`
- `latencyMs`
- `toolSupport`
- `reasoningExposure` (default-response observation, shown as `Reasoning (default)`)
- `reasoningSupport` (capability probe, shown as `Reasoning Probe`)
- `structuredOutput`
- `parallelToolCalls`
- `toolChoiceRequired`
- `visionSupport`
- `testedAt`

All remaining metadata keys are flattened and appended as sortable columns.

`toolSupportChecked`, `toolSupportReason`, `toolSupportSummary`, `rateLimited`,
`capsChecked`, `deployedContextDetail`, and the per-capability `*Detail` fields
are stored internally and persisted in cache, but hidden from the table
(details surface as cell tooltips).

## Live Test Flow

`GET /api/test-model?model=...` performs up to three probes; adding `&caps=1`
appends the capability probes. When `caps=1` arrives for a model whose current
cache entry already proves availability, the base probes are skipped and only
the capability probes run, merged into the existing entry.

All probe requests are sent with `stream: true` and the Server-Sent-Events
response is consumed incrementally, with the streamed deltas aggregated back
into a normal chat-completion shape before classification. Because of this,
every per-attempt timeout below (`*_INITIAL_TIMEOUT_MS` / `*_FALLBACK_TIMEOUT_MS`)
is an **idle timeout** — the maximum time-to-first-byte and the maximum gap
between streamed chunks — rather than a total wall-clock budget. A slow but
steadily-streaming reasoning model therefore is not falsely timed out, while a
stalled connection still aborts promptly. `PROBE_STREAM_HARD_TIMEOUT_MS`
(`300000` by default) caps the total duration of any single streamed attempt so
a stream that trickles forever cannot hang a probe indefinitely. Error
responses (including `429`) arrive as ordinary JSON rather than SSE and are read
directly; if an endpoint ignores `stream: true` and returns a complete JSON
body, the consumer falls back to parsing it as a non-streaming completion.

1. Availability and latency probe
   - first sends a chat completion request without `max_tokens`
   - if that attempt fails, retries exactly once with `AVAILABILITY_FALLBACK_MAX_TOKENS` (`4096` by default) — a bigger budget can only fix a "max_tokens is required" rejection, so there is no larger ladder
   - asks the model to reply with exactly `OK` so successful models stop quickly
   - both attempts use `AVAILABILITY_INITIAL_TIMEOUT_MS` (`30000` by default) as the idle timeout
   - `200` means HTTP-callable, but the backend also records whether the response was a normal final answer, length-limited, reasoning-only, or missing final content
   - HTTP `202` is classified `available_async` — some hosted catalog models answer long-running requests with a polling handle instead of an inline completion
   - records `reasoningExposure`: `reasoning_content` (dedicated field), `think_tags` (`<think>` inside `content`), or `none`
   - latency is measured around all availability attempts for that model
   - all model-invocation probe requests pass through a shared rate limiter before the request is sent

2. Deployed-limits probe
   - sends one oversized `max_tokens` request (`OUTPUT_LIMIT_MAX_TOKENS`, `99999999` by default). vLLM rejects it during request validation — before inference — so the error is instant, generates no tokens, and its text discloses the deployed context window (`max_model_len`)
   - parses every observed hosted error shape: `max_model_len=max_total_tokens=N` (with and without the missing-space variant), `maximum context length is N tokens`, `context length is only N tokens`, and the embedding-NIM `exceeds maximum allowed token size N`
   - the parsed value fills `deployedContextLength` (status `deployed_context`); the probe also captures the request's input-token count when the error reports it
   - `maxOutputTokens` semantics: hosted models bound completion length by (deployed context − input tokens), so when the card provides no explicit value the column shows `Context-bound` for both parsed rejections and silent clamps (HTTP 200, status `no_limit_reported`); a 4xx error that matches no known shape is status `parse_failed` and shows `Unknown` with the raw error kept in the summary
   - transient 5xx capacity errors (e.g. 503 "All workers are busy") classify as `backend_error` and stay retryable instead of being cached as a dead end; `429` stays `Rate Limited`
   - card-stated `maxOutputTokens` from `model_specs.json` keeps display priority; the probe still runs to learn `deployedContextLength`
   - runs after inconclusive availability results (timeout, backend error) but not after terminal ones (auth errors, explicit model-unavailable)
   - first uses `OUTPUT_LIMIT_INITIAL_TIMEOUT_MS` (`30000` by default), retrying once with `OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS` (`120000` by default) only on timeout
   - writes hidden `maxOutputTokensSource`, `maxOutputTokensStatus`, and `maxOutputTokensSummary` fields for tooltips and diagnostics

3. Tool support probe
   - tries several request variants in sequence, ordered so the most decisive one can never be starved by the attempt cap:
     - `tools` without `tool_choice`
     - forced (named) `tool_choice`
     - `tool_choice: "auto"`
     - legacy `functions` plus `function_call`
   - primary `tools` attempts use `TOOL_SUPPORT_TOKEN_BUDGETS` (`128,2048` by default) followed by no `max_tokens`
   - forced and auto attempts use `TOOL_SUPPORT_SECONDARY_TOKEN_BUDGETS` (`512` by default) followed by no `max_tokens`
   - legacy `functions` gets a single `TOOL_SUPPORT_LEGACY_TOKEN_BUDGETS` (`512` by default) attempt
   - worst case fits exactly in `TOOL_SUPPORT_MAX_ATTEMPTS` (`8` by default): 3 + 2 + 2 + 1
   - each attempt starts with `TOOL_SUPPORT_INITIAL_TIMEOUT_MS` (`30000` by default) as the idle timeout
   - the same budget is retried once with `TOOL_SUPPORT_FALLBACK_TIMEOUT_MS` (`120000` by default) as the idle timeout only when that attempt times out
   - only runs after the availability probe confirms the model accepts a chat completion request
   - early-stops on confirmed support, rate limits, backend errors, fallback timeout, or the max-attempt cap
   - continues to the next request variant after explicit unsupported-tool errors
   - increases the token budget only on `finish_reason="length"`; a completed text answer without a tool call concludes the variant and moves to the next one
   - marks `toolSupport=true` only when the response actually includes tool calls
   - marks `toolSupport=false` when all attempted variants provide explicit unsupported-tool evidence, or when the forced named `tool_choice` was accepted but answered in plain text (`forced_tool_choice_ignored`) — a backend honoring that parameter must return the named call
   - flags a suspected parser failure when `tool_calls` is empty but the probe's function name appears in the text answer (reason suffix `_parse_failure_suspected`)
   - leaves `toolSupportChecked=false` if the probe is rate-limited, times out, or returns any other inconclusive error

4. Capability probes (`caps=1` only, after availability is confirmed)
   - reasoning support: distinguishes capability from the `reasoningExposure` default observation. When the default availability response already showed reasoning, the verdict is `default_on` at zero request cost. Otherwise up to three requests with a non-trivial prompt: plain (reasoning appearing here is also `default_on` — trivial prompts just skip it), then `chat_template_kwargs: {"thinking": true}`, then `{"enable_thinking": true}` (the flag name differs by model family). Reasoning surfacing only under a flag is `toggleable`; nothing surfacing is `none_observed`
   - structured output: one request with `response_format: {type: "json_schema"}` and one with `nvext: {guided_json}`; each verdict is based on the returned content actually parsing into the requested schema, not just HTTP acceptance. `structuredOutput` is `true` when either mechanism works, `false` when both are rejected or ignored, blank otherwise
   - `tool_choice: "required"`: `true` only when a tool call comes back; an accepted request without a call is `false` (parameter ignored)
   - parallel tool calls: a two-city weather task with `parallel_tool_calls: true` (retried without the parameter if the backend rejects it); `true` needs ≥2 tool calls in one response, exactly 1 is `false`, none is inconclusive
   - vision: an `image_url` data-URI request, probed only for models whose card lists an image input modality
   - each probe retries once without `max_tokens` when the model rejects that parameter
   - uses `CAPS_PROBE_MAX_TOKENS` (`2048`) and `CAPS_PROBE_TIMEOUT_MS` (`60000`) as budget/idle timeout
   - `capsChecked` becomes `true` when the run finishes without rate limiting; rate-limited runs stay retryable
   - a base-only re-test preserves previously stored capability fields

The final result is written to `model_limits_cache.json` and the in-memory payload cache is invalidated.

## Deep Context Probe

`GET /api/deep-context-probe?model=...` targets one model that already has a
successful base test (`isAvailable === true` in a current-schema cache entry,
otherwise `409`) but whose `deployedContextLength` is still blank. Numeric
values return immediately without probing unless `force=1` is passed (used by
the popover's per-row forced action). The flow (`probeDeployedContextBinary`):

1. Re-send the oversized `max_tokens` request once:
   - HTTP `200` → the server clamps `max_tokens` silently; no output-side
     boundary exists, so switch to the input-side phase (below).
   - parseable `400` → the error discloses the limit; done in one request.
   - unparseable `400` → a rejection boundary exists; bisect `max_tokens`
     over `(0, OUTPUT_LIMIT_MAX_TOKENS)` to the largest accepted value.
2. During bisection, accepted probes request `stream_options:
   {include_usage: true}` to capture the exact prompt token count (dropped
   after one retry if the backend rejects the parameter). Rejections whose
   error classifies as model-unavailable or auth failure abort immediately
   instead of walking the whole search. A bisection rejection that happens to
   match a known limit pattern short-circuits to the parsed value.
3. Attribution check: one probe repeats the boundary budget with a
   ~1200-token padded prompt.
   - Rejected → the boundary is (context − input): `deployedContextLength` =
     boundary + usage-reported prompt tokens (when usage is unavailable the
     boundary alone is stored and the detail notes the missing dozen-odd
     prompt tokens).
   - Accepted → the boundary is an independent completion cap:
     `maxOutputTokens` gets the numeric cap (status `output_cap`) and
     `Context (Deployed)` is marked `Untestable`.
4. Input-side phase (silent-clamp backends): build a filler prompt targeting
   ~115% of the card-stated context (`" ok"` ≈ 1 token per repeat; capped by
   `DEEP_CONTEXT_INPUT_MAX_TOKENS`, default 1.2M tokens, when the card value
   is missing or huge) and send it with a small `max_tokens`. An over-length
   input is rejected during request validation — before prefill — so the
   request costs no tokens and the error is parsed with the same
   deployed-context patterns (outcome `deployed_context_input`). HTTP `413`
   halves the payload up to twice; halving below the card size ends in
   `Untestable` (the gateway cannot carry a payload big enough to exceed the
   limit). An accepted payload means the deployment truly holds more than we
   sent: outcome `input_bound`, displayed as a verified `≥N` lower bound.
   Unparseable input rejections end in `Untestable` with the raw error kept
   in the detail. Model-unavailable / auth / 5xx / 429 outcomes abort and
   stay retryable, as in the bisection.

Every request goes through `postProbeRequest` (global rate limiter). The whole
run is capped by `DEEP_CONTEXT_PROBE_MAX_ATTEMPTS` (`36` by default; full
convergence needs ~29). Conclusive outcomes merge into the existing cache
entry (base and capability fields preserved) and set the hidden
`deployedContextDetail` shown as the cell tooltip — for every
error-disclosed value the detail includes a raw snippet of the server's own
rejection sentence, so each number carries its provenance; inconclusive outcomes
(timeout, backend error, rate limit, unavailable, attempt cap) leave the entry
untouched so the row stays retryable. The response is the cache entry plus
non-persisted `deepProbeOutcome` / `deepProbeDetail` fields.

Base re-tests and rate-limited runs never wipe an established
`deployedContextLength`: `/api/test-model` carries the previous value forward
whenever the new run could not re-learn it.

## Persistent Files And Caches

There are three layers of persisted state:

- In-memory payload cache
  - stores the assembled model table for `CACHE_TTL_MS`
  - default TTL is 5 minutes
  - prevents repeated metadata reloads during normal browsing

- Persistent live test cache
  - file: `model_limits_cache.json` (gitignored)
  - stores per-model live probe results across page reloads and server restarts
  - each entry includes `probeSchemaVersion` and a probe configuration snapshot
  - stale entries from older schema/config combinations are ignored instead of merged into current rows
  - `POST /api/reset-cache` accepts `scope`: `"all"` drops the entry, `"base"` drops base-probe fields while keeping completed capability results and deep-probed deployed-context values, `"caps"` drops capability fields only. Entries reduced this way carry no availability data, so the merged row stays in its untested `Test` state

- Persistent spec data
  - file: `model_specs.json` (committed to the repo)
  - publisher-stated `contextLength`, `maxOutputTokens`, `labels`, and other extracted fields
  - regenerated by `Force Refresh Data` or `npm run populate-specs`
  - hot-reloaded on file `mtime` change

`Force Refresh Data` clears the in-memory and probe caches and rewrites `model_specs.json` from a fresh fetch of the build.nvidia.com catalog.

The backend also keeps a global probe pacing window for `/api/test-model` requests so repeated single-clicks or batch tests do not fire raw probe traffic straight through to NVIDIA at full speed.

## Populate Flow

`POST /api/populate-specs` is fire-and-forget. The handler:

1. Returns `202 Accepted` immediately with the initial state.
2. In the background, calls the public NGC catalog API:
   - `GET /v2/search/catalog/resources/ENDPOINT` filtered to `orgName=qc69jvmznzxy` to enumerate every endpoint visible at build.nvidia.com.
   - `GET /v2/endpoints/qc69jvmznzxy/{name}` for each endpoint to retrieve the full markdown body.
3. Runs a regex waterfall over each `description` to extract `contextLength`, `parameters`, `useCase`, `license`, `huggingfaceUrl`, and other fields.
4. Writes the result to `model_specs.json`, drops the in-memory specs cache, and invalidates the assembled-table cache.

`GET /api/populate-specs/status` returns the shared progress state: `status`, `total`, `completed`, `contextHits`, `failed`, `skipped404`, `currentLabel`, `startedAt`, `finishedAt`, `error`. The frontend polls this every 600 ms while a populate is running.

`GET /api/specs-meta` returns `{ exists, entries, withContext, lastFetchedAt }`. The frontend uses it on first load to decide whether to auto-trigger Force Refresh Data so the user lands on a populated table without clicking anything.

See [docs/MODEL_CARD_FETCH.md](docs/MODEL_CARD_FETCH.md) for the full design, slug-mapping quirks, the regex pattern set, and known gotchas (for example, NVIDIA-developed and gated-on-HuggingFace models, and how the API description can diverge from the rendered build.nvidia.com page).

## Frontend Responsibilities

The frontend:

- on first load, calls `/api/specs-meta`. If `entries === 0`, fires the same handler as `Force Refresh Data` instead of loading half a table, then applies the default `agent` search filter.
- loads `/api/models-with-metadata`
- renders a wide sortable table
- applies search and checkbox filters
- runs single-row and batch live tests
- shows right-click usage snippets
- tracks UI-only state such as sort order, filter text, and batch progress
- shares one progress bar between batch testing and populate; the bar is hidden by default via a CSS `[hidden]` rule that overrides `display: flex`

## Frontend Behavior

### Filtering

- Search defaults to `agent` after startup data loading. It splits the input on whitespace and applies OR semantics: a row matches when any term appears as a substring in any displayed cell. Empty input keeps every row.
- `Exclude Inactive/Error` hides rows whose live result is `Error` or `Inactive`.
- `Tool Support` hides every row except those with `toolSupport === true`.

### Batch Testing

- Default batch mode tests displayed rows that are still missing a complete live result.
- A row is considered complete only when it has:
  - a measured latency string
  - a limits probe in a terminal state: numeric `maxOutputTokens`, or `maxOutputTokensStatus` in `model_card` / `deployed_context` / `no_limit_reported` / `parse_failed` (retryable states — `timeout`, `backend_error`, `rate_limited` — keep the row eligible)
  - `toolSupportChecked === true`
- `Shift + Click` forces re-testing of every displayed row. Base re-tests clear the cache with `scope: "base"`, which preserves stored capability results.
- The batch runner does not insert any artificial delay between models — pacing is handled by the backend's global model-probe rate limiter (`PROBE_RATE_LIMIT_RPM`, default 39 RPM, with at least a 1550 ms minimum gap between any two outgoing `/v1/chat/completions` probe requests).
- The limiter is intentionally fixed-spacing. Do not replace it with token-bucket behavior; staying strictly below 40 RPM is required.
- If a row's limits probe ends in a retryable non-429 state after a run, it is retried once back-to-back. The rate limiter ensures the retry's first probe also waits its turn.
- Rows that finish rate-limited are collected and re-tested in deferred 429 retry rounds shared by all three batch buttons (`runRateLimitRetryRounds`): up to 4 rounds, waiting 60s/120s/240s/480s before each, with a countdown in the status bar; `Stop` aborts. Rows still limited after the last round keep their retryable `Rate Limited` state.

### Deep Context Probe Batch

- `Probe Deployed Ctx` runs `/api/deep-context-probe` serially for displayed
  rows that completed a base test (`liveTest` shows a latency) and whose
  `deployedContextLength` is blank. Numeric values are never re-probed.
- `Shift + Click` forces re-probing of every displayed tested row — `Untestable`, `≥N`, and numeric values alike (the batch then calls the endpoint with `force=1`). Rows without a successful base test are always excluded; the probe requires availability.
- Only one batch (base, capability, or deep) runs at a time; all share the
  progress bar and the same backend rate limiter.

### Capability Batch Testing

- `Test Capabilities` runs `/api/test-model?model=...&caps=1` serially for displayed rows with `capsChecked !== true`, skipping rows whose live state is `Inactive` or `Error`.
- Rows with a current, available cache entry take the capability-only fast path on the backend; other rows run the full base flow plus capabilities.
- `Shift + Click` clears capability fields (`scope: "caps"`) and re-probes every displayed row.
- Only one batch (base or capability) runs at a time; both share the progress bar and the same backend rate limiter.

### Tool Support Display

`Tool Support` is intentionally three-state in the UI:

- blank: not tested
- `true`: supported
- `false`: explicitly unsupported by all attempted request variants

Rows that hit NVIDIA rate limits show `Rate Limited` in the live probe output and remain retryable. The `Tool Support` cell title carries `toolSupportReason` and `toolSupportSummary` so false or inconclusive results can be inspected without adding another visible column.

### Usage Popover

The popover opens with three per-row forced action buttons (`Re-test (base)`,
`Probe capabilities`, `Probe deployed ctx`). Each runs the corresponding flow
for just that row: the base action reuses the row `Re-test` path (scope-base
cache reset included), the capability action resets `scope:"caps"` then
re-probes, and the deep action calls `/api/deep-context-probe?force=1` — the
only path that re-derives an already-numeric `Context (Deployed)` (batch runs
never re-probe numeric values). The buttons are disabled while any batch or
another row action runs, or without an API key; requests still go through the
backend's global rate limiter.

Below the actions, the popover renders three things, in order:

1. A clickable link to the model's `build.nvidia.com` model card (opens in a new tab).
2. The publisher's stated use case (`useCase`) parsed from the model card and stored in `model_specs.json`. Hidden when no use case is available.
3. A copyable cURL snippet for `https://integrate.api.nvidia.com/v1/chat/completions`. The snippet references `NVIDIA_API_KEY` and uses `max_tokens = min(spec maxOutputTokens, 512)`.

`useCase` is added to the row by `loadModelsWithMetadata` but kept out of the table by adding it to the `hiddenFields` set in `buildColumns`.

## Startup Flow

[start.sh](start.sh) is the intended entrypoint.

It:

- checks that `node` and `npm` exist
- requires `NVIDIA_API_KEY`
- runs `npm install`
- refuses to kill unknown processes on the target port
- starts the server with `npm start`

When the server starts, it tries to open the dashboard URL in the default browser through the host OS.

## Runtime Configuration

Supported environment variables:

- `NVIDIA_API_KEY`
- `PORT`
- `MAX_CONCURRENCY`
- `REQUEST_TIMEOUT_MS`
- `CACHE_TTL_MS`
- `PROBE_RATE_LIMIT_RPM`
- `PROBE_MIN_INTERVAL_MS`
- `PROBE_STREAM_HARD_TIMEOUT_MS`
- `AVAILABILITY_FALLBACK_MAX_TOKENS`
- `AVAILABILITY_INITIAL_TIMEOUT_MS`
- `OUTPUT_LIMIT_MAX_TOKENS`
- `OUTPUT_LIMIT_INITIAL_TIMEOUT_MS`
- `OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS`
- `TOOL_SUPPORT_TOKEN_BUDGETS`
- `TOOL_SUPPORT_SECONDARY_TOKEN_BUDGETS`
- `TOOL_SUPPORT_LEGACY_TOKEN_BUDGETS`
- `TOOL_SUPPORT_MAX_ATTEMPTS`
- `TOOL_SUPPORT_INITIAL_TIMEOUT_MS`
- `TOOL_SUPPORT_FALLBACK_TIMEOUT_MS`
- `CAPS_PROBE_MAX_TOKENS`
- `CAPS_PROBE_TIMEOUT_MS`
- `DEEP_CONTEXT_PROBE_MAX_ATTEMPTS`
- `DEEP_CONTEXT_INPUT_MAX_TOKENS`
- `PROBE_MAX_429_RETRIES`
- `PROBE_429_BACKOFF_MS`
- `POPULATE_CONCURRENCY`
- `POPULATE_TIMEOUT_MS`
- `NGC_BASE`
- `BUILD_ORG`
- `PROBE_TRACE` — set to `1` to log every NVIDIA probe with timestamp, purpose, and model id; off by default.

`.env` loading is intentionally not used.
