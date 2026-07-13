# Testing

## Environment Setup

1. Install Node.js 18 or later.
2. Export a valid NVIDIA API key:

```bash
export NVIDIA_API_KEY="your_actual_key"
```

3. Start the app with:

```bash
./start.sh
```

## Manual Test Checklist

### Initial Load

- Verify the dashboard loads on `http://localhost:4920` unless `PORT` is overridden.
- Verify only active and usable models are shown.
- Verify repeated `Model ID` values are not rendered as duplicate rows.
- Verify the table contains flattened metadata columns in addition to the pinned columns.
- Verify the pinned columns include `Labels` between `Publisher` and `Context (Card)`, and that `Context (Deployed)` sits between `Context (Card)` and `Max Output`.
- Verify the columns `Reasoning (default)`, `Reasoning Probe`, `Struct Output`, `Parallel Tools`, `Required TC`, and `Vision` appear between `Tool Support` and `Tested At`.

### First-Time Setup (Empty model_specs.json)

- With the server stopped, replace `model_specs.json` with `{}` (or delete it).
- Start the server and open the dashboard.
- Verify the status bar reads `First-time setup: loading model list and refreshing model cards from build.nvidia.com…`.
- Verify the progress bar shows `Refreshing model cards: N/M (…%, context found: K) — <publisher>/<model>` and updates as work proceeds.
- Verify rows have `Context (Card)` and `Labels` populated where the publisher's card supplies them after populate finishes.
- Verify the search box is populated with `agent` only after the first-time refresh finishes.

### Sorting And Filtering

- Verify the search box defaults to `agent`.
- Type `llama` in the search box and verify the table filters immediately.
- Type `MoE` or `coding` in the search box and verify only rows whose displayed cells contain that term remain.
- Type `agentic moe coding` (space-separated). Verify the table now contains rows with any of those labels (OR semantics across terms), not the empty intersection.
- Toggle `Exclude Inactive/Error` and verify rows with `Error` or `Inactive` live results disappear.
- Toggle `Tool Support` and verify only rows with `Tool Support = true` remain visible.
- Click `Model ID`, `Labels`, `Context (Card)`, and `Tool Support` headers and verify sorting changes direction on repeated clicks.

### Single-Row Testing

- Click `Ping` on an untested row.
- Verify the row clears immediately into a testing state.
- Verify latency, max output, and tested timestamp are updated after the request.
- Verify probe requests are streamed: the outgoing `/v1/chat/completions`
  payload includes `"stream": true` and the response arrives as
  `text/event-stream`. Confirm the per-attempt timeouts act as idle
  (inter-chunk) timeouts — a model that streams steadily for longer than the
  configured timeout still succeeds, while a stalled stream aborts with a
  `timed out` message. Confirm `PROBE_STREAM_HARD_TIMEOUT_MS` caps the total
  duration of a single attempt.
- Run with `PROBE_TRACE=1` and verify the availability probe logs
  `Availability initial (no max_tokens, 30000ms timeout)` first, followed by at
  most one `Availability step 1 (4096 max_tokens, ...)` retry when the initial
  attempt failed.
- Verify live probe responses include hidden `availabilityStatus` and
  `availabilitySummary` fields, and that the live cell tooltip shows them.
- Verify deployed-limits probes use `OUTPUT_LIMIT_INITIAL_TIMEOUT_MS=30000` and
  `OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS=120000` on timeout, and that the `Max Output`
  cell tooltip shows source/status/summary details.
- For a model whose backend rejects the oversized `max_tokens` (for example
  `mistralai/mistral-medium-3.5-128b` or `stepfun-ai/step-3.5-flash`), verify
  `Context (Deployed)` fills with the parsed `max_model_len` value and
  `Max Output` shows `Context-bound`.
- For a model whose backend silently clamps the oversized `max_tokens`
  (HTTP 200, for example `deepseek-ai/deepseek-v4-pro`), verify
  `Context (Deployed)` stays blank, `Max Output` shows `Context-bound`, and the
  hidden status is `no_limit_reported`.
- Verify a 503 "All workers are busy" response during the deployed-limits probe
  leaves the row retryable (status `backend_error`) instead of caching `Unknown`.
- Verify `Context (Card)` is unchanged by the ping — it comes from `model_specs.json` only.
- Verify the `Reasoning (default)` cell shows `reasoning_content`, `think_tags`,
  or `none` after a successful availability probe, and its tooltip explains
  that `none` reflects only the default response, not capability.
- Verify `Tool Support` is:
  - blank before test completion
  - `true` when tool calls are observed
  - `false` when all attempted request variants give explicit unsupported-tool evidence
  - `false` with reason `forced_tool_choice_ignored` when the forced named `tool_choice` request is accepted but answered in plain text
  - still blank when the tool probe is inconclusive or rate-limited
- Hover the `Tool Support` cell on a false or inconclusive row and verify the tooltip explains the stored reason and probe summary.

### Batch Testing

- Click `Test Displayed Models`.
- Verify rows that are missing a complete live result are tested sequentially.
- Verify the progress area appears and the button changes to `Stop Testing`.
- Run with `PROBE_TRACE=1` and verify every consecutive `[probe-trace ...]` model-probe log line is at least the configured fixed spacing apart. At defaults, that means at least 1550 ms between any two `/v1/chat/completions` probe calls, keeping model invocations strictly below 40 RPM. This is the only probe rate-limit mechanism — there is no per-model delay layered on top.
- Verify a row whose limits probe ended in a retryable non-429 state
  (`timeout`, `backend_error`) gets retried once back-to-back (no extra
  wait, the rate limiter handles spacing), while terminal rows (`Context-bound`,
  `parse_failed`, card-stated values) are skipped on the next batch run.
- If NVIDIA returns `429`, verify the row shows `Rate Limited`, is NOT retried
  immediately, and instead enters the deferred retry rounds after the main
  pass: the status bar counts down the wait (60s, then doubling, up to 4
  rounds), each round re-tests only the still-limited rows, and `Stop`
  cancels the countdown. Rows still limited after the last round keep their
  retryable `Rate Limited` state. Verify the same deferred rounds run for
  `Test Capabilities` and `Probe Deployed Ctx`.
- Verify primary tool support probes use the default `128,2048` token ladder
  followed by no `max_tokens`, in variant order tools-only → forced →
  auto → legacy.
- Verify the forced/auto variants use the `512` + no-`max_tokens` ladder,
  legacy gets a single `512` attempt, and the whole tool probe stops at
  `TOOL_SUPPORT_MAX_ATTEMPTS=8` with the forced variant always reached.
- Verify each tool support attempt uses a 30-second initial idle timeout and one
  120-second fallback idle timeout only for the same timed-out budget.
- Verify tool support testing stops early on confirmed support, rate limits,
  backend errors, fallback timeout, or the max-attempt cap, and that explicit
  unsupported-tool errors advance to the next request variant.
- If a model accepts a tool request but stops with `finish_reason="length"` before returning a tool call, verify the backend advances to the next token budget; a completed text answer must advance to the next variant instead.
- Click `Stop Testing` and verify the batch run stops.

### Deep Context Probe

- Test a few rows so they have live results, then click `Probe Deployed Ctx`.
- Verify only rows with a latency result and a blank `Context (Deployed)` are
  probed; rows with numeric deployed values are never re-probed.
- For a silent-clamp model (e.g. `deepseek-ai/deepseek-v4-pro` or
  `z-ai/glm-5.2`), verify the probe switches to the input side: it uploads an
  over-length filler prompt and either fills the real deployed value from the
  validation error (glm-5.2 deployments have been observed at ~202K despite a
  1M card), shows a `≥N` lower bound if the payload was accepted, or shows
  `Untestable` with the exact reason (413 below card size / unparseable
  rejection) in the tooltip.
- For a model whose rejection error is parseable, verify the value fills after
  a single request.
- Verify a model that disappeared from the endpoint (404) aborts the probe
  after one request instead of walking the whole bisection.
- Verify the run stays paced: with `PROBE_TRACE=1`, consecutive
  `Deep context probe` log lines are at least the fixed spacing apart, and a
  full bisection stays within `DEEP_CONTEXT_PROBE_MAX_ATTEMPTS=36` requests.
- Hover `Context (Deployed)` after a bisection and verify the tooltip states
  the boundary, the usage-reported prompt tokens, and whether the boundary
  shifted with prompt size.
- Hover a numeric `Context (Card)` or `Context (Deployed)` cell and verify the
  tooltip's first line shows the exact token count (the cell itself rounds to
  binary K, e.g. `202752` → `198K`).
- For a deep-probed value, verify the tooltip's detail includes a raw snippet
  of the server's own rejection sentence (e.g. "maximum context length is
  … tokens"), so the number's provenance is visible.
- Hold `Shift` and click `Probe Deployed Ctx`; verify every displayed tested
  row is re-probed — `Untestable`, `≥N`, and numeric values alike — while
  rows without a successful base test stay excluded. Verify all three batch
  buttons share these semantics: plain click tests only what is missing,
  `Shift + Click` forces everything displayed.
- Verify a base re-test (Ping / `Test Displayed Models`) keeps a previously
  bisected `Context (Deployed)` value.
- Verify only one batch runs at a time across all three batch buttons.

### Capability Testing

- Click `Test Capabilities` and verify displayed rows with untested
  capabilities are probed serially, updating `Reasoning Probe`,
  `Struct Output`, `Parallel Tools`, `Required TC`, and `Vision`.
- Verify a model whose `Reasoning (default)` is `reasoning_content` or
  `think_tags` gets `Reasoning Probe = default_on` without extra requests.
- For a model with `Reasoning (default) = none` (e.g.
  `deepseek-ai/deepseek-v4-pro`), verify the probe tries the non-trivial
  prompt and both `chat_template_kwargs` variants, and the tooltip records
  which attempt (if any) surfaced reasoning.
- Verify rows whose live state is `Inactive` or `Error` are skipped.
- Verify a row with a current available cache entry does not re-run the base
  probes (capability-only fast path): its latency and tool support values stay
  unchanged.
- Hover a capability cell and verify the tooltip shows the stored detail
  (which mechanism worked or the rejection error).
- Verify `Vision` is probed only for models whose card lists an image input
  modality; other rows keep a blank cell with a "not probed" tooltip detail.
- Hold `Shift` and click `Test Capabilities`; verify capability fields clear
  and every displayed row is re-probed.
- Verify a base re-test (Ping or `Test Displayed Models`) preserves existing
  capability values.
- Verify only one batch runs at a time: while a capability batch runs, `Test
  Displayed Models` is disabled, and vice versa.

### Forced Batch Re-Test

- Hold `Shift` and click `Test Displayed Models`.
- Verify already-tested displayed rows are cleared and re-tested.

### Force Refresh

- Populate several rows with live test results.
- Click `Force Refresh Data`.
- Verify the table clears immediately.
- Verify any running batch test is stopped.
- Verify the populate progress bar appears and updates while model cards are being fetched.
- After populate finishes, verify the next render returns fresh rows with no persisted live test values, and `Context (Card)` / `Labels` reflect the latest publisher data.

### CLI Populate

- Run `npm run populate-specs` (or `node populate_specs.js`).
- Verify it writes to `model_specs.json` with sensible counts in stdout (`contextLength populated: K/N`).
- Verify the running server picks up the new file without restart on the next list refresh (mtime hot-reload).

### Per-Row Forced Actions (Popover)

- Right-click a tested row and verify the popover shows `Re-test (base)`,
  `Probe capabilities`, and `Probe deployed ctx` buttons above the model-card
  link.
- Verify all three are disabled without `NVIDIA_API_KEY` and while any batch
  or another row action is running.
- Click `Probe deployed ctx` on a row that already has a numeric
  `Context (Deployed)` and verify it re-derives the value (`force=1`) — batch
  runs never do this — and that the status bar reports the outcome with its
  provenance.
- Click `Probe capabilities` and verify only that row's capability cells clear
  and refill.

### Usage Popover

- Right-click a row that has a `Use case` populated in `model_specs.json` (for example `deepseek-ai/deepseek-v4-flash`).
- Verify the popover shows:
  - "Model card: https://build.nvidia.com/&lt;publisher&gt;/&lt;model&gt;/modelcard" rendered as a clickable link that opens in a new tab.
  - "Use case: ..." with the publisher's stated use-case sentence.
  - The cURL block referencing `$NVIDIA_API_KEY`.
- Right-click a row whose spec has no `useCase` (for example `adept/fuyu-8b`).
- Verify the use-case line is hidden entirely (no empty-row gap).
- Verify the copy button places the cURL text on the clipboard.

## Static Verification

Run these checks before committing:

```bash
npm run check
bash -n start.sh
```

## Acceptance Criteria

| Area | Expected Result |
| --- | --- |
| Startup | `./start.sh` requires `NVIDIA_API_KEY`, installs dependencies, and starts the server successfully. |
| Data loading | Metadata is fetched, flattened, and displayed for active models only. |
| Sorting and search | Every displayed column remains sortable and searchable through the global filter. |
| Live probing | Single-row and batch testing update latency, token limits, and tool support without crashing the UI. |
| Reset behavior | `Force Refresh Data` clears saved live test results and reloads the dataset from NVIDIA. |
| Usage examples | Right-click snippets are model-specific and use `NVIDIA_API_KEY`. |
