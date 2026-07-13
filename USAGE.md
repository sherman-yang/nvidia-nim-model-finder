# Usage

## Prerequisites

- Node.js 18 or later
- An NVIDIA API key from `build.nvidia.com`

## Start The Dashboard

Export the key in your shell. Do not place it in `.env`.

macOS or Linux:

```bash
export NVIDIA_API_KEY="your_actual_nvidia_api_key_here"
```

Windows Command Prompt:

```cmd
set NVIDIA_API_KEY=your_actual_nvidia_api_key_here
```

Windows PowerShell:

```powershell
$env:NVIDIA_API_KEY="your_actual_nvidia_api_key_here"
```

Then start the app:

```bash
./start.sh
```

The default URL is `http://localhost:4920`.

## Using The Interface

- Browse: Scroll horizontally to inspect all flattened metadata columns.
- Sort: Click any column header to toggle ascending or descending order.
- Search: Defaults to `agent` after startup data loading. Filter rows by substring across all displayed values. Multiple terms separated by whitespace use OR — a row matches when any term appears in any column. Example: `agentic moe multimodal`.
- Exclude Inactive/Error: Hides rows whose live test resolved to `Error` or `Inactive`.
- Tool Support: Shows only rows whose tool calling probe completed and returned `true`.

## Live Testing

### Ping One Model

Click `Ping` on a row to re-test that model.

All probe requests are streamed (`stream: true`), so the timeouts below are
**idle timeouts** (time-to-first-byte and the gap between streamed chunks), not
total wall-clock budgets — a slow but steadily-streaming reasoning model is not
falsely timed out. `PROBE_STREAM_HARD_TIMEOUT_MS` (300s default) caps the total
duration of any single streamed attempt.

The backend probes:

1. Availability and latency: one no-`max_tokens` attempt, then at most one retry with `4096` to clear "max_tokens is required" rejections. Both use a 30-second idle timeout. The probe also records how reasoning output is exposed (`reasoning_content` field, `<think>` tags, or none) and recognizes HTTP `202` async endpoints.
2. Deployed limits: one oversized `max_tokens` request. The backend's validation error is instant, costs no tokens, and discloses the deployed context window, which fills `Context (Deployed)`. Models that silently accept the oversized value show `Max Output = Context-bound`. This probe can still run after an availability timeout or inconclusive availability error and has its own 30-second / 120-second idle-timeout tiers.
3. Tool calling support with a bounded token ladder, in variant order tools-only → forced named `tool_choice` → `auto` → legacy `functions`. The primary `tools` request tries `128`, `2048`, then no `max_tokens`; forced/auto try `512` then no `max_tokens`; legacy gets one attempt; the whole tool probe stops after 8 requests.

`Context (Card)` is never re-probed live — it always comes from `model_specs.json`. To refresh that value, use `Force Refresh Data` (or `npm run populate-specs`). `Context (Deployed)` comes from the live deployed-limits probe and can be smaller than the card value — the deployed value is what the endpoint actually enforces.

The row is cleared to an in-progress state before the request completes.
The backend stores hidden `availabilityStatus` and `availabilitySummary` fields
so HTTP-callable, length-limited, timeout, backend-error, and unavailable cases
are not collapsed into one generic failure.

### Test Displayed Models

Click `Test Displayed Models` to batch-test the rows that are currently displayed and still missing a complete live result.

- Rows that already have latency, a terminal limits result (a numeric value or `Context-bound`), and a completed tool support probe are skipped by default.
- Hold `Shift` while clicking to force a re-test of every displayed row. Capability results are preserved across base re-tests.
- There is no artificial delay between models. Every model-invocation probe call (`/v1/chat/completions` for availability, deployed-limits, tool-support, and capability probes) goes through a single global fixed-spacing limiter on the backend. The default is 39 RPM with a minimum 1550 ms gap, so probe calls stay strictly below NVIDIA's 40 RPM free-tier cap. Model-list and model-metadata GET calls are not paced.
- If a test ends in a retryable limits state (timeout, backend error), that model is retried once immediately — the rate limiter holds the retry's first model probe call until the global spacing gate allows it.
- Rows that come back rate-limited (`429`) are not retried immediately (the throttle window would still be open). They are collected and re-tested in deferred retry rounds after the main pass: up to 4 rounds with growing waits (60s, 120s, 240s, 480s), with a countdown in the status bar. `Stop` cancels the rounds. Rows still rate-limited after all rounds keep their `Rate Limited` state for a later run. All three batch buttons behave this way.
- Click the button again while a batch is running to stop it.

### Test Capabilities

Click `Test Capabilities` to batch-probe the displayed rows for capabilities beyond basic tool support. For each model that is available, the backend probes:

- **Reasoning support** — answers whether the model can produce reasoning output at all, unlike `Reasoning (default)` which only records the default response. `default_on` = reasoning visible without any toggle (including models that skip thinking on trivial prompts but engage it on a real question); `toggleable` = reasoning appears only with `chat_template_kwargs` (`thinking` or `enable_thinking`, tried in turn); `none_observed` = nothing surfaced reasoning. Zero extra requests when the default response already showed reasoning; up to 3 otherwise.
- **Structured output** — `response_format: {type: "json_schema"}` and NVIDIA's `nvext: {guided_json}` extension. `true` means at least one mechanism returned schema-conforming JSON; the tooltip shows which.
- **`tool_choice: "required"`** — `true` only when the forced request actually returns a tool call.
- **Parallel tool calls** — a two-city task; `true` needs at least two `tool_calls` in one response.
- **Vision** — an `image_url` data-URI request, probed only for models whose card lists an image input modality.

Rows whose capabilities were already probed are skipped; hold `Shift` while clicking to force re-probing. Rows with a current available cache entry skip the base probes and run capabilities only. Capability probes use the same global rate limiter — expect roughly 5–10 paced requests per model.

### Probe Deployed Ctx

Click `Probe Deployed Ctx` to bisect the deployed context window for displayed rows that completed a base test but whose `Context (Deployed)` is still blank. Per model:

1. One oversized `max_tokens` request classifies the backend.
2. A `400` whose text discloses the limit fills the value in one request.
3. An unparseable `400` proves a boundary exists; the probe bisects `max_tokens` to it (up to ~29 paced requests, roughly a minute per model at the default limiter), then one padded-prompt request decides what the boundary means: if it shifts with prompt size, it is the context window (`Context (Deployed)` = boundary + prompt tokens); if not, it is an independent completion cap and fills `Max Output` instead.
4. HTTP `200` means the server clamps `max_tokens` silently, so the probe switches to the **input side**: it uploads a filler prompt ~15% larger than the card-stated context (a few MB for 1M-token cards, capped by `DEEP_CONTEXT_INPUT_MAX_TOKENS`). Over-length inputs are rejected during validation — before any prefill — so the request costs no tokens and the rejection names the deployed limit (this is how a card-says-1M model that really runs ~200K gets its true value). `413` responses halve the payload and retry; if the deployment accepts even the largest payload, the cell shows a verified `≥N` lower bound instead of a guess.

`Untestable` remains only when the input side is unusable too (unparseable input rejection, or the gateway 413s below the card size). Inconclusive runs (timeout, backend error, rate limit) change nothing and stay retryable; rate-limited rows join the batch's deferred 429 retry rounds. Hover the `Context (Deployed)` cell to read how the value was established — error-disclosed values include a raw snippet of the server's own rejection sentence.

Hold `Shift` while clicking to force re-probing of every displayed tested row — `Untestable`, `≥N`, and numeric values alike (`force=1`). Rows without a successful base test are always excluded: the probe requires availability. All three batch buttons share the same semantics: plain click tests only what is missing, `Shift + Click` forces everything displayed.

## Understanding The Key Columns

- `Labels`: Plain capability tags pulled from the build.nvidia.com model card (for example `MoE`, `agentic`, `coding`, `Multimodal`, `Tool Use`). Sortable and searchable through the global filter. System labels containing `:` are stripped.
- `Context (Card)`: Comes from `model_specs.json`, populated from the publisher's model card on `build.nvidia.com`. Shows `Not Tested` when no spec entry exists for the model. Refresh via `Force Refresh Data`.
- Both context columns round to binary K in the cell (e.g. `202752` renders as `198K`, `1000000` as `977K`); hover the cell to read the exact token count.
- `Context (Deployed)`: The context window the hosted endpoint actually enforces, parsed from its validation errors (output-side during the base test, or via the `Probe Deployed Ctx` bisection / input-side probe). `≥N` is a verified lower bound (the deployment accepted the largest payload we send). `Untestable` means neither side yields a value. When card and deployed values differ, the deployed value is what your requests are really bound by.
- `Max Output`: Comes from `model_specs.json` when the card states a value. Otherwise the live probe reports `Context-bound` — hosted models limit completion length by (deployed context − input tokens), with no separate completion cap. Falls back to `Unknown`, `Inactive`, or `Error` when the probe cannot classify the response. Hover this cell to inspect hidden source/status details such as `deployed_context`, `no_limit_reported`, `parse_failed`, or `timeout`.
- `Latency (ms)`: Populated only after a successful live probe.
- `Tool Support`:
  - blank = not tested yet
  - `true` = tool calling support confirmed
  - `false` = explicit unsupported-tool evidence from every attempted variant, or a forced named `tool_choice` that was accepted but ignored
- The backend tries tool-calling payload variants with early stop, expands the unsupported classification for tool-field validation errors, increases token budgets only on truncation, and keeps inconclusive rows blank instead of forcing a false result.
- `Reasoning (default)`: How the model surfaced reasoning output in the DEFAULT availability response — `reasoning_content` (dedicated response field), `think_tags` (`<think>` inside `content`), or `none`. **`none` does not mean the model cannot reason** — hybrid models often keep thinking off by default or skip it on trivial prompts; check `Reasoning Probe`.
- `Reasoning Probe`: The capability answer from `Test Capabilities` — `default_on`, `toggleable` (needs a `chat_template_kwargs` flag), or `none_observed`. Hover for which attempt surfaced reasoning and in what form.
- `Struct Output`, `Parallel Tools`, `Required TC`, `Vision`: Capability probe results (see `Test Capabilities` above). Blank means untested, not applicable, or inconclusive — hover for the stored detail.
- `Rate Limited`: the NVIDIA API returned `429 Too Many Requests`. These rows are left retryable instead of being treated as confirmed failures.
- `Tested At`: Local timestamp saved with the last completed live probe.
- Hover the `Tool Support` cell to inspect the stored reason summary for `false` or inconclusive results.

## Row Usage Popover

Right-click any model row to open a usage popover containing:

- **Per-row forced actions** — three buttons that run the test flows for just this row, without touching the rest of the table:
  - `Re-test (base)` — fresh availability/limits/tool-support test (same as the row's `Re-test` button).
  - `Probe capabilities` — clears and re-runs the capability probes for this row.
  - `Probe deployed ctx` — forces the deep context probe, re-deriving `Context (Deployed)` **even when a numeric value already exists** (the only way to do that; batch runs never re-probe numeric values). The outcome and its provenance land in the status bar and the cell tooltip.
  The buttons are disabled while any batch or another row action is running, or when `NVIDIA_API_KEY` is not set.
- **Model card link** — clickable URL to that model's page on `build.nvidia.com` (`https://build.nvidia.com/<publisher>/<model>/modelcard`).
- **Use case** — the publisher's stated use-case sentence parsed from the model card. Hidden when the spec entry has no use case (some models genuinely don't state one).
- **cURL snippet** — ready to paste, references the `NVIDIA_API_KEY` environment variable, target endpoint is `https://integrate.api.nvidia.com/v1/chat/completions`, body uses `max_tokens = min(spec maxOutputTokens, 512)`.

## Force Refresh Data

`Force Refresh Data` is a hard reset that also re-pulls model cards. It is the only UI action that brings new data in from `build.nvidia.com` and is the only way `Context (Card)` and `Labels` get updated for newly added models.

It does all of the following:

- clears the visible table
- stops any running batch test
- deletes all saved live test results from `model_limits_cache.json`
- clears the backend in-memory cache
- fetches a fresh model list and model metadata from NVIDIA
- re-pulls every endpoint's model card from the public NGC catalog API and rewrites `model_specs.json`
- shows a progress bar while the populate runs (`Refreshing model cards: …`)
- reloads the table data when finished so the table picks up the new specs

On the very first load, when `model_specs.json` is empty, the dashboard fires this same flow automatically — no clicks required. The status bar reads `First-time setup: loading model list and refreshing model cards from build.nvidia.com…` while it runs. The `agent` search filter is applied only after this refresh finishes.

The same refresh can also be triggered from the command line: `npm run populate-specs` (or `node populate_specs.js`). Useful for CI, cron, or one-off workflows.

## Troubleshooting

- API key missing: verify `NVIDIA_API_KEY` is exported in the same shell that launches `./start.sh`.
- Port already in use: set another port, for example `PORT=5000 ./start.sh`.
- `Not Tested` or blank `Tool Support`: the row has not completed a live test yet.
- blank `Tool Support` with a tooltip reason like `Rate Limited`, `Backend Error`, or `Timeout`: the tool probe ran but stayed inconclusive, so the row remains retryable.
- `Context-bound` in `Max Output`: the endpoint limits completion length only by (deployed context − input tokens); there is no separate completion cap to report.
- `Unknown` with max-output status `parse_failed`: the endpoint rejected the oversized token test with an error format the parser does not recognize — hover the cell to read the raw error, which is worth reporting so the pattern can be added.
- `Not Tested` in `Context (Card)`: no entry exists in `model_specs.json` for this model. Run `Force Refresh Data` (or `npm run populate-specs`) to repopulate.
- numeric `Context (Card)` value: pulled from `model_specs.json` (publisher's model card on build.nvidia.com).
- blank `Context (Deployed)`: the model has not completed a live test yet, or the limits probe could not parse a value — run `Probe Deployed Ctx` to bisect it.
- `Untestable` in `Context (Deployed)`: the server clamps `max_tokens` silently AND the input-side probe could not extract a value either (unparseable rejection, or the gateway rejects large payloads below the card size). Hover the cell for the exact reason; `Shift + Probe Deployed Ctx` (or the row's right-click forced action) re-probes these rows.
- `Rate Limited`: the backend hit NVIDIA's request cap and backed off. Retry the row later or rerun the batch after the cooldown window.
- `Inactive`: the availability test failed for that model.
- `Error`: the probe failed before a usable result could be determined.
