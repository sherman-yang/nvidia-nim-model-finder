# Requirements

## Product Goal

Provide a local dashboard for inspecting the free model catalog on `build.nvidia.com`, including flattened metadata, live capability probes, sorting, searching, and copyable usage examples.

## Functional Requirements

### Model Loading

- Fetch the NVIDIA model catalog from the API.
- Fetch metadata for every listed model through the model metadata endpoint.
- Show only models that appear active and usable.
- Flatten metadata into table columns so every available metadata field can be viewed and sorted.
- Source `Context (Card)`, `Max Output`, and `Labels` from publisher-stated values on `build.nvidia.com` (pulled via the public NGC catalog API into `model_specs.json`). The probe path must not overwrite spec-supplied values.
- Show the deployed context window (`Context (Deployed)`) separately from the card value: the hosted endpoint publishes no limits API, so the deployed value must be parsed from the endpoint's own token-limit validation errors.

### Table Behavior

- Support sorting on every displayed column.
- Support global text search across row values. Whitespace-separated terms must use OR semantics — a row matches when any term is found as a substring in any displayed cell.
- Keep these columns pinned on the left:
  - `Live Ping`
  - `Model ID`
  - `Publisher`
  - `Labels`
  - `Context (Card)`
  - `Context (Deployed)`
  - `Max Output`
  - `Latency (ms)`
  - `Tool Support`
  - `Reasoning (default)`
  - `Reasoning Probe`
  - `Struct Output`
  - `Parallel Tools`
  - `Required TC`
  - `Vision`
  - `Tested At`
- The `Labels` column must show only plain capability tags (system labels containing `:` are not displayed). Sorting and global search must apply to it.

### Live Probing

- Each row must provide a `Ping` action.
- A live probe must attempt to determine:
  - availability
  - latency
  - the deployed context window and max-output semantics
  - how reasoning output is exposed
  - tool calling support
- Probe requests must be streamed (`stream: true`) and the streamed deltas
  reassembled into a normal completion before classification. Per-attempt
  timeouts must be interpreted as idle (time-to-first-byte / inter-chunk)
  timeouts rather than total wall-clock budgets, with an absolute hard cap
  (`PROBE_STREAM_HARD_TIMEOUT_MS`) bounding any single streamed attempt.
- Availability probing must first omit `max_tokens`, then retry at most once
  with a numeric budget (`AVAILABILITY_FALLBACK_MAX_TOKENS`, default `4096`) —
  the only availability failure a budget can fix is a "max_tokens is required"
  rejection, so no larger ladder is allowed.
- Availability results must distinguish HTTP-callable, normal-output,
  length-limited, async-202, timeout, backend-error, auth-error, and
  unavailable cases instead of collapsing every non-success into one generic
  failure.
- Deployed-limits probing must parse the endpoint's real token-limit
  validation errors (vLLM formats: `max_model_len=max_total_tokens=N`,
  "maximum context length is N tokens", "context length is only N tokens",
  "exceeds maximum allowed token size N") and attribute the parsed number to
  the deployed context window, not to a separate output cap.
- When the card states no max output, models bound only by their context must
  display `Context-bound` rather than a fabricated numeric cap; unparseable
  4xx rejections must keep the raw error in the summary and classify as
  `parse_failed`.
- Transient 5xx responses during the limits probe must classify as
  `backend_error` and stay retryable; they must never be cached as a terminal
  `Unknown`.
- Deployed-limits probing must not depend on a single successful availability
  probe; it may still run after timeout or inconclusive availability results,
  while preserving model-card values and existing spec values.
- `Context (Card)` must not be probed live. It comes from `model_specs.json` only.
- `Tool Support` must remain blank until a tool support probe finishes.
- `429 Too Many Requests` responses must be treated as rate limiting, not as confirmed unsupported-tool results.
- Tool support detection must classify explicit tool-field validation errors such as unsupported or unknown `tools`, `tool_choice`, `functions`, and `function_call` fields as unsupported-tool results instead of leaving them inconclusive.
- Tool support probes must order request variants so the forced named
  `tool_choice` variant always runs within the attempt cap, must escalate
  token budgets only on `finish_reason="length"`, and must record a forced
  request answered in plain text as `toolSupport=false`
  (`forced_tool_choice_ignored`).
- Tool support probes must stop after 8 requests per model by default and must
  not mark accepted-but-truncated tool probe responses as confirmed false.
- Tool support probes must use timeout tiers and early-stop decisions so slow
  models do not run every request variant after a terminal result is known.
- Capability probes (reasoning support, structured output via
  `response_format` json_schema and `nvext.guided_json`,
  `tool_choice: "required"`, parallel tool calls, vision) must be opt-in
  (`caps=1` / `Test Capabilities`), must run only against available models,
  must validate returned content rather than trusting HTTP acceptance, and
  must go through the same global rate limiter.
- The default-response reasoning observation (`Reasoning (default)`) must be
  presented as an observation, not a capability verdict; the capability
  verdict (`Reasoning Probe`: `default_on` / `toggleable` / `none_observed`)
  must come from the capability probe, which tries a non-trivial prompt and
  the `chat_template_kwargs` thinking flags before concluding
  `none_observed`.
- A dedicated deep-context action (`Probe Deployed Ctx`) must bisect the
  `max_tokens` acceptance boundary only for rows that completed a base test
  with a blank deployed context. A discovered boundary must be attributed via
  a padded-prompt check: boundary shifts with prompt size → context window;
  boundary unchanged → independent completion cap recorded in `Max Output`.
  For a silently-clamping backend (oversized request accepted with HTTP 200)
  the probe must switch to the input side: upload a filler prompt exceeding
  the card-stated context (capped by `DEEP_CONTEXT_INPUT_MAX_TOKENS`) and
  parse the validation rejection; an accepted payload must be reported as a
  verified `≥N` lower bound, never as an exact value. `Untestable` is
  reserved for endpoints where the input side fails too. The run must be
  capped (`DEEP_CONTEXT_PROBE_MAX_ATTEMPTS`), abort on model-unavailable/auth
  errors, and never overwrite established values on inconclusive outcomes.
- Probe cache entries must carry a schema/config version and stale entries must
  not be merged into current model rows.
- Batch testing must support:
  - testing currently displayed rows
  - skipping rows whose limits probe reached a terminal state by default
  - forcing a full re-test with `Shift + Click`
  - preserving capability results across base re-tests (`scope: "base"` cache resets)
  - no artificial delay between models — pacing must come from a single global fixed-spacing rate limiter at `PROBE_RATE_LIMIT_RPM` (default 39 RPM, minimum 1550 ms), enforced before every outgoing `/v1/chat/completions` model-probe call so model invocations stay strictly below NVIDIA's 40 RPM cap
  - fixed minimum spacing only; do not implement token-bucket request pacing for this project
  - a single immediate retry when the limits probe ends in a retryable non-429 state
  - deferred 429 retry rounds shared by every batch action: rate-limited rows are re-tested after growing cool-down waits (60s base, doubling, up to 4 rounds) instead of being left behind; the countdown must be visible and cancellable, and rows still limited after the last round must stay retryable

### Filters

- Provide an `Exclude Inactive/Error` filter.
- Provide a `Tool Support` filter that keeps only rows with confirmed tool calling support.
- The search box must default to `agent` after startup data loading finishes.

### Usage Examples

- Right-clicking a row must open a popover with:
  - per-row forced actions: base re-test, capability probe, and deep context
    probe (`force=1` — must re-derive `Context (Deployed)` even when a numeric
    value exists), disabled during batches, other row actions, or without an
    API key,
  - a clickable link to that model's `build.nvidia.com` model card,
  - the publisher-stated use case (hidden when not provided in `model_specs.json`),
  - a copyable cURL snippet that references `NVIDIA_API_KEY` and targets `https://integrate.api.nvidia.com/v1/chat/completions`.
- The popover must not include an Anthropic-compatible `/v1/messages` snippet — that path is not exposed by the hosted endpoint.

### Reset And Refresh

- `Force Refresh Data` must:
  - stop any running batch test
  - clear visible dashboard state
  - delete saved live test results
  - reset backend caches
  - fetch a fresh model list and metadata snapshot from NVIDIA
  - re-pull every endpoint's model card from build.nvidia.com and rewrite `model_specs.json`
  - show progress while the populate runs and reload table data when done

- On first load, when `model_specs.json` has no entries, the dashboard must automatically execute the same flow as `Force Refresh Data` so the user lands on a populated table without manual interaction, then apply the default `agent` search filter.

- The same model-card populate must also be runnable from the CLI as `npm run populate-specs` (or `node populate_specs.js`).

## Technical Requirements

- Runtime language: Node.js 18+
- UI language: English
- API key source: environment variable `NVIDIA_API_KEY`
- `.env` files must not be used for API key loading
- The app should attempt to open the dashboard automatically in the default browser on startup
- The UI should follow the system light or dark theme
