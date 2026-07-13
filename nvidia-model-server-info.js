const express = require("express");
const path = require("node:path");
const fs = require("node:fs");
const { exec } = require("node:child_process");

const API_KEY_ENV_NAME = "NVIDIA_API_KEY";

const app = express();

const PORT = Number(process.env.PORT || 4920);
const API_BASE_URL = "https://integrate.api.nvidia.com/v1";
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 20000);
const MAX_CONCURRENCY = Math.max(1, Number(process.env.MAX_CONCURRENCY || 12));
const CACHE_TTL_MS = Math.max(1000, Number(process.env.CACHE_TTL_MS || 5 * 60 * 1000));
const PROBE_CACHE_SCHEMA_VERSION = 4;
// Sole authority on NVIDIA model-invocation probe call rate. Every live probe
// request to /v1/chat/completions goes through reserveProbeSlot before fetch.
// The default is intentionally below NVIDIA's 40 RPM cap. Do not replace this
// with token-bucket behavior; this app intentionally preserves strict fixed
// spacing between outgoing model probe calls. Model-list and metadata GET
// requests are not paced here.
const NVIDIA_RATE_LIMIT_MAX_RPM = 39;
const NVIDIA_RATE_LIMIT_MIN_INTERVAL_MS = 1550;
const PROBE_RATE_LIMIT_RPM = Math.max(
  1,
  Math.min(
    NVIDIA_RATE_LIMIT_MAX_RPM,
    getPositiveNumber(process.env.PROBE_RATE_LIMIT_RPM, NVIDIA_RATE_LIMIT_MAX_RPM)
  )
);
const PROBE_MIN_INTERVAL_MS = Math.max(
  NVIDIA_RATE_LIMIT_MIN_INTERVAL_MS,
  getPositiveNumber(process.env.PROBE_MIN_INTERVAL_MS, Math.ceil(60000 / PROBE_RATE_LIMIT_RPM))
);
const PROBE_MAX_429_RETRIES = Math.max(0, Number(process.env.PROBE_MAX_429_RETRIES || 2));
const PROBE_429_BACKOFF_MS = Math.max(1000, Number(process.env.PROBE_429_BACKOFF_MS || 10000));
// Probes stream responses. The per-attempt timeout below is treated as an
// idle (time-to-first-byte / inter-chunk gap) timeout rather than a total
// wall-clock budget, so a slow-but-steadily-streaming reasoning model is not
// falsely timed out. This hard cap bounds the worst case of a stream that
// trickles forever without ever idling out.
const PROBE_STREAM_HARD_TIMEOUT_MS = Math.max(
  10000,
  Number(process.env.PROBE_STREAM_HARD_TIMEOUT_MS || 300000)
);
// The only availability failure a bigger max_tokens can fix is a "max_tokens
// is required" rejection of the initial no-max_tokens attempt, so the ladder
// is exactly two attempts: no max_tokens, then this fallback budget.
const AVAILABILITY_FALLBACK_MAX_TOKENS = Math.max(
  1,
  Number(process.env.AVAILABILITY_FALLBACK_MAX_TOKENS || 4096)
);
const AVAILABILITY_INITIAL_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.AVAILABILITY_INITIAL_TIMEOUT_MS || 30000)
);
const OUTPUT_LIMIT_MAX_TOKENS = Math.max(1, Number(process.env.OUTPUT_LIMIT_MAX_TOKENS || 99999999));
const OUTPUT_LIMIT_INITIAL_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.OUTPUT_LIMIT_INITIAL_TIMEOUT_MS || 30000)
);
const OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS = Math.max(
  OUTPUT_LIMIT_INITIAL_TIMEOUT_MS,
  Number(process.env.OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS || 120000)
);
const MODEL_SPECS_FILE = path.join(__dirname, "model_specs.json");

if (typeof fetch !== "function") {
  throw new Error("This app requires Node.js 18+ (global fetch is missing).");
}

const cache = {
  expiresAt: 0,
  payload: null,
  inFlight: null,
  loadToken: 0
};

let probeRateLimitChain = Promise.resolve();
let nextProbeSlotAt = 0;

const TOOL_SUPPORT_PROMPT =
  "Call the tool exactly once with location set to Calgary. Do not answer normally. Return immediately with the tool call and no extra reasoning.";
// Budget ladders are sized so the worst case fits exactly inside
// TOOL_SUPPORT_MAX_ATTEMPTS with every request variant getting a turn:
// tools-only [128, 2048, null] = 3, forced/auto [512, null] = 2 each,
// legacy [512] = 1 → 8 total.
const TOOL_SUPPORT_TOKEN_BUDGETS = buildTokenStepList(
  process.env.TOOL_SUPPORT_TOKEN_BUDGETS,
  [128, 2048]
);
const TOOL_SUPPORT_SECONDARY_TOKEN_BUDGETS = buildTokenStepList(
  process.env.TOOL_SUPPORT_SECONDARY_TOKEN_BUDGETS,
  [512]
);
const TOOL_SUPPORT_LEGACY_TOKEN_BUDGETS = buildTokenStepList(
  process.env.TOOL_SUPPORT_LEGACY_TOKEN_BUDGETS,
  [512]
);
const TOOL_SUPPORT_MAX_ATTEMPTS = Math.max(1, Number(process.env.TOOL_SUPPORT_MAX_ATTEMPTS || 8));
const TOOL_SUPPORT_INITIAL_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.TOOL_SUPPORT_INITIAL_TIMEOUT_MS || 30000)
);
const TOOL_SUPPORT_FALLBACK_TIMEOUT_MS = Math.max(
  TOOL_SUPPORT_INITIAL_TIMEOUT_MS,
  Number(process.env.TOOL_SUPPORT_FALLBACK_TIMEOUT_MS || 120000)
);
// Deep context probe: bisects the max_tokens acceptance boundary for rows
// whose deployed context could not be parsed from a rejection error.
// log2(OUTPUT_LIMIT_MAX_TOKENS) ≈ 27 bisection steps, plus the initial
// oversized probe, the padded attribution probe, and slack for parameter
// retries — 36 covers full convergence.
const DEEP_CONTEXT_PROBE_MAX_ATTEMPTS = Math.max(
  4,
  Number(process.env.DEEP_CONTEXT_PROBE_MAX_ATTEMPTS || 36)
);
// ~1200-token filler used to test whether the discovered boundary shifts with
// prompt size (context-coupled) or stays put (independent completion cap).
const DEEP_CONTEXT_PAD_PROMPT = `Hi${" ok".repeat(1200)}`;
// Input-side phase for silent-clamp backends: an input that EXCEEDS the
// deployed context is rejected during request validation — before prefill —
// so the only cost is the upload itself, and the error text discloses the
// limit. This caps the filler size (~3 bytes ≈ 1 token per " ok" repeat).
const DEEP_CONTEXT_INPUT_MAX_TOKENS = Math.max(
  4096,
  Number(process.env.DEEP_CONTEXT_INPUT_MAX_TOKENS || 1200000)
);

// Capability probes (structured output, forced/parallel tool calls, vision).
// One request each, all paced by the same global probe rate limiter.
const CAPS_PROBE_MAX_TOKENS = Math.max(1, Number(process.env.CAPS_PROBE_MAX_TOKENS || 2048));
const CAPS_PROBE_TIMEOUT_MS = Math.max(1000, Number(process.env.CAPS_PROBE_TIMEOUT_MS || 60000));
const CAPS_JSON_SCHEMA = {
  type: "object",
  properties: {
    city: { type: "string" }
  },
  required: ["city"],
  additionalProperties: false
};
const CAPS_STRUCTURED_PROMPT =
  'Return a JSON object with a single key "city" whose value is "Calgary". Return only the JSON object.';
// Non-trivial enough that hybrid reasoning models engage their thinking phase
// instead of skipping it the way they do for trivial prompts.
const CAPS_REASONING_PROMPT =
  "How many prime numbers are there between 10 and 50? Think carefully, then answer with just the count.";
const CAPS_PARALLEL_PROMPT =
  "Get the current weather for BOTH Calgary and Toronto by calling the get_weather tool twice - one call per city. Do not answer in text.";
const CAPS_VISION_PROMPT = "What color is this image? Answer with one word.";
// 1x1 red pixel PNG
const CAPS_TINY_IMAGE_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TOOL_SUPPORT_FUNCTION_SCHEMA = {
  name: "get_weather",
  description: "Get weather for a location.",
  parameters: {
    type: "object",
    properties: {
      location: {
        type: "string"
      }
    },
    required: ["location"]
  }
};
const TOOL_SUPPORT_TOOL_SCHEMA = {
  type: "function",
  function: TOOL_SUPPORT_FUNCTION_SCHEMA
};

function getApiKey() {
  return process.env[API_KEY_ENV_NAME];
}

let modelSpecsCache = null;
let modelSpecsMtimeMs = 0;

function loadModelSpecs() {
  // Re-read the file when its mtime changes so users can edit model_specs.json
  // and see results without restarting the server.
  try {
    if (!fs.existsSync(MODEL_SPECS_FILE)) {
      modelSpecsCache = {};
      modelSpecsMtimeMs = 0;
      return modelSpecsCache;
    }
    const stat = fs.statSync(MODEL_SPECS_FILE);
    if (modelSpecsCache && stat.mtimeMs === modelSpecsMtimeMs) {
      return modelSpecsCache;
    }
    modelSpecsCache = JSON.parse(fs.readFileSync(MODEL_SPECS_FILE, "utf8"));
    modelSpecsMtimeMs = stat.mtimeMs;
  } catch (e) {
    console.warn("Failed to read model_specs.json:", e.message);
    if (!modelSpecsCache) modelSpecsCache = {};
  }
  return modelSpecsCache;
}

function getModelSpec(modelId) {
  const specs = loadModelSpecs();
  return specs[modelId] || null;
}

function launchBrowser(url) {
  let command;
  if (process.platform === "darwin") {
    command = `open ${url}`;
  } else if (process.platform === "win32") {
    command = `start ${url}`;
  } else {
    command = `xdg-open ${url}`;
  }

  exec(command, (error) => {
    if (error) {
      console.warn(`Unable to open browser automatically: ${error.message}`);
    }
  });
}

function getRequestHeaders() {
  const headers = {
    "Content-Type": "application/json"
  };

  const apiKey = getApiKey();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

function withTimeout(signal, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  if (signal) {
    if (signal.aborted) {
      controller.abort(signal.reason);
    } else {
      signal.addEventListener(
        "abort",
        () => {
          controller.abort(signal.reason);
        },
        { once: true }
      );
    }
  }

  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeout)
  };
}

function parseResponseBodyText(bodyText) {
  if (!bodyText) {
    return undefined;
  }

  try {
    return JSON.parse(bodyText);
  } catch {
    return bodyText;
  }
}

function getPositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function buildTokenStepList(value, fallbackSteps, maxStep = Infinity) {
  const rawSteps =
    typeof value === "string" && value.trim()
      ? value.split(",").map((item) => parseTokenCount(item))
      : fallbackSteps;
  const unique = [];
  const seen = new Set();

  for (const step of rawSteps) {
    if (!Number.isFinite(step) || step <= 0 || step > maxStep || seen.has(step)) {
      continue;
    }
    seen.add(step);
    unique.push(step);
  }

  if (unique.length > 0) {
    return unique;
  }

  const boundedFallback = fallbackSteps.filter((step) => step <= maxStep);
  if (boundedFallback.length > 0) {
    return boundedFallback;
  }
  return Number.isFinite(maxStep) && maxStep > 0 ? [maxStep] : [];
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function reserveProbeSlot() {
  const reservation = probeRateLimitChain.then(async () => {
    const waitMs = Math.max(0, nextProbeSlotAt - Date.now());
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    nextProbeSlotAt = Date.now() + PROBE_MIN_INTERVAL_MS;
  });

  probeRateLimitChain = reservation.catch(() => {});
  return reservation;
}

function extendProbeBackoffWindow(waitMs) {
  nextProbeSlotAt = Math.max(nextProbeSlotAt, Date.now() + waitMs);
}

function getRetryDelayMs(response, attempt) {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.ceil(seconds * 1000);
    }

    const absolute = Date.parse(retryAfter);
    if (Number.isFinite(absolute)) {
      const delta = absolute - Date.now();
      if (delta > 0) {
        return delta;
      }
    }
  }

  return PROBE_429_BACKOFF_MS * Math.pow(2, attempt);
}

// Fold one streaming `choices[0].delta` chunk into the running aggregate.
function applyStreamDelta(agg, choice) {
  if (!choice || typeof choice !== "object") {
    return;
  }

  if (typeof choice.finish_reason === "string" && choice.finish_reason) {
    agg.finishReason = choice.finish_reason;
  }

  const delta = choice.delta && typeof choice.delta === "object" ? choice.delta : null;
  if (!delta) {
    return;
  }

  if (typeof delta.role === "string" && delta.role) {
    agg.role = delta.role;
  }
  if (typeof delta.content === "string") {
    agg.content += delta.content;
  }
  for (const key of ["reasoning_content", "reasoning"]) {
    if (typeof delta[key] === "string") {
      agg.reasoning += delta[key];
    }
  }

  if (Array.isArray(delta.tool_calls)) {
    for (const call of delta.tool_calls) {
      const index = Number.isInteger(call?.index) ? call.index : agg.toolCalls.size;
      const existing = agg.toolCalls.get(index) || {
        id: "",
        type: "function",
        function: { name: "", arguments: "" }
      };
      if (typeof call?.id === "string" && call.id) {
        existing.id = call.id;
      }
      if (typeof call?.type === "string" && call.type) {
        existing.type = call.type;
      }
      if (call?.function && typeof call.function === "object") {
        if (typeof call.function.name === "string" && call.function.name) {
          existing.function.name = call.function.name;
        }
        if (typeof call.function.arguments === "string") {
          existing.function.arguments += call.function.arguments;
        }
      }
      agg.toolCalls.set(index, existing);
    }
  }

  if (delta.function_call && typeof delta.function_call === "object") {
    if (!agg.functionCall) {
      agg.functionCall = { name: "", arguments: "" };
    }
    if (typeof delta.function_call.name === "string" && delta.function_call.name) {
      agg.functionCall.name = delta.function_call.name;
    }
    if (typeof delta.function_call.arguments === "string") {
      agg.functionCall.arguments += delta.function_call.arguments;
    }
  }
}

// Collapse the aggregate into the same shape a non-streaming chat completion
// would return, so the existing body classifiers keep working unchanged.
function buildAggregatedBody(agg) {
  const message = { role: agg.role || "assistant", content: agg.content };
  if (agg.reasoning) {
    message.reasoning_content = agg.reasoning;
  }
  const toolCalls = [...agg.toolCalls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, value]) => value);
  if (toolCalls.length > 0) {
    message.tool_calls = toolCalls;
  }
  if (agg.functionCall) {
    message.function_call = agg.functionCall;
  }
  const body = {
    choices: [{ index: 0, message, finish_reason: agg.finishReason || null }]
  };
  if (agg.usage) {
    body.usage = agg.usage;
  }
  return body;
}

// Read an SSE chat-completion stream to completion, re-arming the idle timeout
// on every chunk. Returns the aggregated (non-streaming-shaped) body plus the
// raw text. Falls back to parsing a plain JSON body if the endpoint ignored
// `stream: true` and answered without SSE framing.
async function consumeChatStream(response, rearmIdle) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const agg = {
    role: "assistant",
    content: "",
    reasoning: "",
    toolCalls: new Map(),
    functionCall: null,
    finishReason: "",
    usage: null
  };
  let buffer = "";
  let raw = "";
  let sawData = false;

  const handleEvent = (rawEvent) => {
    const dataLines = rawEvent
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    if (dataLines.length === 0) {
      return;
    }
    const dataStr = dataLines.join("\n");
    if (!dataStr || dataStr === "[DONE]") {
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(dataStr);
    } catch {
      return;
    }
    sawData = true;
    // Usage arrives as a top-level field on the final chunk when the request
    // asked for stream_options.include_usage.
    if (parsed.usage && typeof parsed.usage === "object") {
      agg.usage = parsed.usage;
    }
    const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : null;
    applyStreamDelta(agg, choice);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      rearmIdle();
      const chunk = decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      raw += chunk;
      buffer += chunk;
      let sep;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        handleEvent(buffer.slice(0, sep));
        buffer = buffer.slice(sep + 2);
      }
    }
    if (buffer.trim()) {
      handleEvent(buffer);
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  // Endpoint ignored stream:true and returned a normal JSON completion.
  if (!sawData) {
    const parsed = parseResponseBodyText(raw);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.choices)) {
      return { body: parsed, rawText: raw };
    }
  }

  return { body: buildAggregatedBody(agg), rawText: raw };
}

async function postProbeRequest(url, headers, payload, { modelId, purpose, timeoutMs }) {
  let attempt = 0;
  const streamingPayload = payload.stream === true ? payload : { ...payload, stream: true };
  const hardTimeoutMs = Math.max(PROBE_STREAM_HARD_TIMEOUT_MS, timeoutMs);

  while (true) {
    await reserveProbeSlot();
    const controller = new AbortController();
    let idleTimer = null;
    const rearmIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
      idleTimer = setTimeout(() => {
        controller.abort(new Error(`Request timed out after ${timeoutMs}ms (no stream activity)`));
      }, timeoutMs);
    };
    const hardTimer = setTimeout(() => {
      controller.abort(new Error(`Request timed out after ${hardTimeoutMs}ms (stream hard cap)`));
    }, hardTimeoutMs);

    if (process.env.PROBE_TRACE === "1") {
      console.log(`[probe-trace ${new Date().toISOString()}] ${purpose} → ${modelId} (attempt ${attempt + 1})`);
    }

    try {
      rearmIdle();
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(streamingPayload),
        signal: controller.signal
      });

      // Errors (incl. 429) come back as a normal JSON/text body, not an SSE
      // stream, so read them directly.
      if (!response.ok || !response.body) {
        const bodyText = await response.text();
        const body = parseResponseBodyText(bodyText);

        if (response.status === 429 && attempt < PROBE_MAX_429_RETRIES) {
          const waitMs = getRetryDelayMs(response, attempt);
          extendProbeBackoffWindow(waitMs);
          console.warn(
            `${purpose} probe hit 429 for ${modelId}; waiting ${waitMs}ms before retry ${attempt + 1}/${PROBE_MAX_429_RETRIES}`
          );
          attempt += 1;
          await sleep(waitMs);
          continue;
        }

        return {
          response,
          bodyText,
          body,
          rateLimited: response.status === 429,
          attempts: attempt + 1
        };
      }

      const { body, rawText } = await consumeChatStream(response, rearmIdle);
      return {
        response,
        bodyText: rawText,
        body,
        rateLimited: false,
        attempts: attempt + 1
      };
    } finally {
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
      clearTimeout(hardTimer);
    }
  }
}

function invalidateCachedPayload({ dropInFlight = false } = {}) {
  cache.payload = null;
  cache.expiresAt = 0;
  cache.loadToken += 1;

  if (dropInFlight) {
    cache.inFlight = null;
  }
}

function clearAllCachedData() {
  const cacheFile = path.join(__dirname, "model_limits_cache.json");
  fs.writeFileSync(cacheFile, "{}\n", "utf8");
  invalidateCachedPayload({ dropInFlight: true });
}

async function fetchJson(url, { signal } = {}) {
  const timeoutWrap = withTimeout(signal, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: getRequestHeaders(),
      signal: timeoutWrap.signal
    });

    const bodyText = await response.text();
    const body = parseResponseBodyText(bodyText);

    if (!response.ok) {
      const errorBody =
        typeof body === "string" ? body : JSON.stringify(body ?? {}, null, 2);
      throw new Error(`HTTP ${response.status} for ${url}: ${errorBody}`);
    }

    return body;
  } finally {
    timeoutWrap.clear();
  }
}

function splitModelId(modelId) {
  const firstSlash = modelId.indexOf("/");
  if (firstSlash === -1) {
    return {
      publisher: "",
      modelName: modelId
    };
  }

  return {
    publisher: modelId.slice(0, firstSlash),
    modelName: modelId.slice(firstSlash + 1)
  };
}

async function listAllModels() {
  const payload = await fetchJson(`${API_BASE_URL}/models`);
  if (!payload || !Array.isArray(payload.data)) {
    throw new Error("Unexpected /models response shape.");
  }

  return payload.data;
}

function dedupeByModelId(items, keyName) {
  const uniqueItems = [];
  const seen = new Set();
  let duplicateCount = 0;

  for (const item of items) {
    const modelId = item && typeof item === "object" ? item[keyName] : "";
    if (typeof modelId !== "string" || !modelId) {
      uniqueItems.push(item);
      continue;
    }

    if (seen.has(modelId)) {
      duplicateCount += 1;
      continue;
    }

    seen.add(modelId);
    uniqueItems.push(item);
  }

  return {
    items: uniqueItems,
    duplicateCount
  };
}

async function getModelMetadata(modelId) {
  const { publisher, modelName } = splitModelId(modelId);

  if (publisher && modelName) {
    const preferredUrl = `${API_BASE_URL}/models/${encodeURIComponent(publisher)}/${encodeURIComponent(modelName)}`;
    return fetchJson(preferredUrl);
  }

  const fallbackUrl = `${API_BASE_URL}/models/${encodeURIComponent(modelId)}`;
  return fetchJson(fallbackUrl);
}

function flattenObject(source, target, prefix) {
  if (source === null || source === undefined) {
    target[prefix] = source;
    return;
  }

  if (Array.isArray(source)) {
    target[prefix] = JSON.stringify(source);
    return;
  }

  if (typeof source !== "object") {
    target[prefix] = source;
    return;
  }

  const entries = Object.entries(source);
  if (entries.length === 0) {
    target[prefix] = "{}";
    return;
  }

  for (const [key, value] of entries) {
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    flattenObject(value, target, nextPrefix);
  }
}

function parseTokenCount(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }

  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().replace(/,/g, "");
  if (!normalized) {
    return null;
  }

  const compact = normalized.replace(/\s+/g, "");
  const compactMatch = compact.match(/^(\d+(?:\.\d+)?)([kmb])?$/i);
  if (compactMatch) {
    const amount = Number(compactMatch[1]);
    const suffix = compactMatch[2] ? compactMatch[2].toLowerCase() : "";
    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }

    if (suffix === "k") return Math.round(amount * 1024);
    if (suffix === "m") return Math.round(amount * 1024 * 1024);
    if (suffix === "b") return Math.round(amount * 1024 * 1024 * 1024);
    return Math.round(amount);
  }

  const embeddedMatch = normalized.match(/(\d+(?:\.\d+)?)\s*([kmb])\b/i);
  if (embeddedMatch) {
    const amount = Number(embeddedMatch[1]);
    const suffix = embeddedMatch[2].toLowerCase();
    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }

    if (suffix === "k") return Math.round(amount * 1024);
    if (suffix === "m") return Math.round(amount * 1024 * 1024);
    if (suffix === "b") return Math.round(amount * 1024 * 1024 * 1024);
  }

  return null;
}

function toRow(listModel, metadata) {
  const { publisher, modelName } = splitModelId(listModel.id);
  const row = {
    modelId: listModel.id,
    publisher,
    listObject: listModel.object
  };

  flattenObject(metadata, row, "metadata");
  delete row["metadata.created"];
  delete row["metadata.owned_by"];

  // The hosted /v1/models metadata carries no token-limit fields (verified:
  // only id/object/created/owned_by), so both limits start as placeholders and
  // are filled from model_specs.json and the live limits probe.
  row.contextLength = "Not Tested";
  row.deployedContextLength = ""; // Deployed max_model_len learned from the live limits probe
  row.deployedContextDetail = ""; // Internal deep-context probe diagnostics
  row.maxOutputTokens = "Not Tested";

  row.labels = ""; // Populated from model_specs.json when available; comma-joined plain tags
  row.liveTest = "Test"; // Placeholder for the frontend button
  row.latencyMs = ""; // Populated by live test
  row.toolSupport = ""; // Populated by live test
  row.toolSupportChecked = false; // Internal marker used to decide whether re-testing is needed
  row.toolSupportReason = ""; // Internal classification of the latest tool probe result
  row.toolSupportSummary = ""; // Internal summary kept for diagnostics/tooltips
  row.availabilityStatus = ""; // Internal classification of the latest availability probe
  row.availabilitySummary = ""; // Internal availability diagnostics kept out of the table
  row.reasoningExposure = ""; // How reasoning output surfaced during the availability probe
  row.reasoningSupport = ""; // Capability probe: default_on / toggleable / none_observed
  row.reasoningSupportDetail = ""; // Internal capability diagnostics
  row.maxOutputTokensSource = ""; // Internal max-output source for tooltips
  row.maxOutputTokensStatus = ""; // Internal max-output probe classification
  row.maxOutputTokensSummary = ""; // Internal max-output diagnostics
  row.structuredOutput = ""; // Capability probe: response_format / nvext guided JSON
  row.structuredOutputDetail = ""; // Internal capability diagnostics
  row.parallelToolCalls = ""; // Capability probe: >=2 tool calls in one response
  row.parallelToolCallsDetail = ""; // Internal capability diagnostics
  row.toolChoiceRequired = ""; // Capability probe: tool_choice:"required" honored
  row.toolChoiceRequiredDetail = ""; // Internal capability diagnostics
  row.visionSupport = ""; // Capability probe: image_url input accepted (image-modality models)
  row.visionSupportDetail = ""; // Internal capability diagnostics
  row.capsChecked = false; // Internal marker: capability probes completed
  row.rateLimited = false; // Internal marker for non-terminal 429 probe results
  row.testedAt = ""; // Populated by live test

  return row;
}

const NEGATIVE_STATUS_VALUES = new Set([
  "inactive",
  "disabled",
  "deprecated",
  "retired",
  "archived",
  "deleted",
  "unavailable",
  "not_available",
  "notavailable",
  "blocked",
  "suspended",
  "offline",
  "error",
  "failed",
  "unsupported",
  "not_supported",
  "notsupported",
  "removed",
  "sunset"
]);

function hasAnyToken(source, tokens) {
  return tokens.some((token) => source.includes(token));
}

function getBooleanLike(rawValue) {
  if (typeof rawValue === "boolean") {
    return rawValue;
  }

  if (typeof rawValue === "number") {
    if (rawValue === 0) return false;
    if (rawValue === 1) return true;
  }

  const normalized = String(rawValue).trim().toLowerCase().replace(/\s+/g, "_");

  if (
    [
      "true",
      "1",
      "yes",
      "on",
      "active",
      "enabled",
      "available",
      "ready",
      "supported",
      "ok",
      "online",
      "live",
      "ga",
      "general_availability"
    ].includes(normalized)
  ) {
    return true;
  }

  if (
    [
      "false",
      "0",
      "no",
      "off",
      "inactive",
      "disabled",
      "unavailable",
      "unsupported",
      "deprecated",
      "retired",
      "archived",
      "deleted",
      "blocked",
      "suspended",
      "offline"
    ].includes(normalized)
  ) {
    return false;
  }

  return null;
}

function isActiveUsableRow(row) {
  if (row.metadataError) {
    return false;
  }

  for (const [key, rawValue] of Object.entries(row)) {
    if (rawValue === null || rawValue === undefined || rawValue === "") {
      continue;
    }

    const lowerKey = key.toLowerCase();
    const isStatusLike = hasAnyToken(lowerKey, [
      "status",
      "state",
      "lifecycle",
      "phase",
      "availability",
      "available",
      "active",
      "enabled",
      "ready",
      "supported",
      "usable",
      "deprecated",
      "deprecation",
      "retired",
      "archived",
      "sunset",
      "disabled"
    ]);

    if (!isStatusLike) {
      continue;
    }

    const normalizedValue = String(rawValue).trim().toLowerCase().replace(/\s+/g, "_");
    const boolLike = getBooleanLike(rawValue);

    if (hasAnyToken(lowerKey, ["deprecated", "deprecation", "retired", "archived", "sunset"])) {
      if (boolLike === true) {
        return false;
      }

      if (
        NEGATIVE_STATUS_VALUES.has(normalizedValue) ||
        normalizedValue.includes("deprecat") ||
        normalizedValue.includes("retir") ||
        normalizedValue.includes("archiv")
      ) {
        return false;
      }

      continue;
    }

    if (hasAnyToken(lowerKey, ["active", "enabled", "available", "ready", "supported", "usable", "disabled"])) {
      if (boolLike === false) {
        return false;
      }

      if (NEGATIVE_STATUS_VALUES.has(normalizedValue)) {
        return false;
      }

      continue;
    }

    if (hasAnyToken(lowerKey, ["status", "state", "lifecycle", "phase", "availability"])) {
      if (NEGATIVE_STATUS_VALUES.has(normalizedValue)) {
        return false;
      }
    }
  }

  return true;
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const currentIndex = cursor;
      cursor += 1;

      if (currentIndex >= items.length) {
        return;
      }

      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker()
  );

  await Promise.all(workers);
  return results;
}

function buildColumns(rows) {
  const pinned = [
    "liveTest",
    "modelId",
    "publisher",
    "labels",
    "contextLength",
    "deployedContextLength",
    "maxOutputTokens",
    "latencyMs",
    "toolSupport",
    "reasoningExposure",
    "reasoningSupport",
    "structuredOutput",
    "parallelToolCalls",
    "toolChoiceRequired",
    "visionSupport",
    "testedAt"
  ];

  const hiddenFields = new Set([
    "metadata.id",
    "metadata.object",
    "listObject",
    "toolSupportChecked",
    "toolSupportReason",
    "toolSupportSummary",
    "availabilityStatus",
    "availabilitySummary",
    "maxOutputTokensSource",
    "maxOutputTokensStatus",
    "maxOutputTokensSummary",
    "deployedContextDetail",
    "reasoningSupportDetail",
    "structuredOutputDetail",
    "parallelToolCallsDetail",
    "toolChoiceRequiredDetail",
    "visionSupportDetail",
    "capsChecked",
    "probeSchemaVersion",
    "probeConfig",
    "rateLimited",
    "useCase" // surfaced only in the right-click usage popover, not the table
  ]);

  const keySet = new Set();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!hiddenFields.has(key)) {
        keySet.add(key);
      }
    }
  }

  const remaining = [...keySet]
    .filter((key) => !pinned.includes(key))
    .sort((a, b) => a.localeCompare(b));

  return [...pinned, ...remaining];
}

async function loadModelsWithMetadata({ forceRefresh = false } = {}) {
  const now = Date.now();

  if (!forceRefresh && cache.payload && now < cache.expiresAt) {
    return cache.payload;
  }

  if (!forceRefresh && cache.inFlight) {
    return cache.inFlight;
  }

  const loadToken = cache.loadToken + 1;
  cache.loadToken = loadToken;

  const currentPromise = (async () => {
    let testCache = {};
    try {
      const cacheFilePath = path.join(__dirname, "model_limits_cache.json");
      if (fs.existsSync(cacheFilePath)) {
        testCache = JSON.parse(fs.readFileSync(cacheFilePath, "utf8"));
      }
    } catch (e) { }

    const rawList = await listAllModels();
    const dedupedListResult = dedupeByModelId(rawList, "id");
    const list = dedupedListResult.items;

    if (dedupedListResult.duplicateCount > 0) {
      console.warn(
        `Removed ${dedupedListResult.duplicateCount} duplicate model entries from /models before metadata loading.`
      );
    }

    const allRows = await mapWithConcurrency(list, MAX_CONCURRENCY, async (listModel) => {
      try {
        const metadata = await getModelMetadata(listModel.id);
        const row = toRow(listModel, metadata);

        // Inject publisher-stated limits from model_specs.json (source of truth).
        const spec = getModelSpec(row.modelId);
        if (spec && typeof spec.contextLength === "number") {
          row.contextLength = spec.contextLength;
        }
        if (spec && typeof spec.maxOutputTokens === "number") {
          row.maxOutputTokens = spec.maxOutputTokens;
        }
        if (spec && Array.isArray(spec.labels)) {
          // Show only plain tags — drop colon-prefixed system labels like
          // "playgroundType:endpoint:..." and "cloudPartnerType:endpoint:...".
          row.labels = spec.labels.filter((l) => typeof l === "string" && !l.includes(":")).join(", ");
        }
        if (spec && typeof spec.useCase === "string" && spec.useCase) {
          row.useCase = spec.useCase;
        }

        // Inject cached probe results. Spec values from model_specs.json win over
        // probed values, so we only fall back to the probe when the spec was missing.
        const tc = testCache[row.modelId];
        if (isCurrentProbeCacheEntry(tc)) {
          if (typeof row.contextLength !== "number" && tc.contextLength != null) {
            row.contextLength = tc.contextLength;
          }
          if (typeof row.maxOutputTokens !== "number" && tc.maxOutputTokens != null) {
            row.maxOutputTokens = tc.maxOutputTokens;
          }
          row.deployedContextLength = tc.deployedContextLength ?? "";
          row.deployedContextDetail = tc.deployedContextDetail || "";
          row.latencyMs = tc.latencyMs >= 0 ? tc.latencyMs : "";
          row.toolSupport = tc.toolSupportChecked ? Boolean(tc.toolSupport) : "";
          row.toolSupportChecked = Boolean(tc.toolSupportChecked);
          row.toolSupportReason = tc.toolSupportReason || "";
          row.toolSupportSummary = tc.toolSupportSummary || "";
          row.availabilityStatus = tc.availabilityStatus || "";
          row.availabilitySummary = tc.availabilitySummary || "";
          row.reasoningExposure = tc.reasoningExposure || "";
          row.reasoningSupport = tc.reasoningSupport ?? "";
          row.reasoningSupportDetail = tc.reasoningSupportDetail || "";
          row.maxOutputTokensSource = tc.maxOutputTokensSource || "";
          row.maxOutputTokensStatus = tc.maxOutputTokensStatus || "";
          row.maxOutputTokensSummary = tc.maxOutputTokensSummary || "";
          row.structuredOutput = tc.structuredOutput ?? "";
          row.structuredOutputDetail = tc.structuredOutputDetail || "";
          row.parallelToolCalls = tc.parallelToolCalls ?? "";
          row.parallelToolCallsDetail = tc.parallelToolCallsDetail || "";
          row.toolChoiceRequired = tc.toolChoiceRequired ?? "";
          row.toolChoiceRequiredDetail = tc.toolChoiceRequiredDetail || "";
          row.visionSupport = tc.visionSupport ?? "";
          row.visionSupportDetail = tc.visionSupportDetail || "";
          row.capsChecked = Boolean(tc.capsChecked);
          row.rateLimited = Boolean(tc.rateLimited);
          row.testedAt = tc.testedAt || "";

          // Entries reduced to capability fields by a scope:"base" cache
          // reset carry no availability data — leave the row in its untested
          // "Test" state instead of mislabeling it.
          if (typeof tc.isAvailable === "boolean" || tc.availabilityStatus) {
            if (tc.rateLimited || tc.contextLength === "Rate Limited" || tc.maxOutputTokens === "Rate Limited") {
              row.liveTest = tc.isAvailable && tc.latencyMs >= 0 ? `${tc.latencyMs}ms (OK)` : "Rate Limited";
            } else if (tc.availabilityStatus === "timeout") {
              row.liveTest = "Timeout";
            } else if (tc.availabilityStatus === "unavailable") {
              row.liveTest = "Inactive";
            } else if (tc.availabilityStatus === "auth_error" || tc.availabilityStatus === "backend_error" || tc.availabilityStatus === "request_error") {
              row.liveTest = "Error";
            } else if (tc.isAvailable) {
              row.liveTest = `${tc.latencyMs}ms (OK)`;
            } else if (tc.contextLength === "Error") {
              row.liveTest = "Error";
            } else {
              row.liveTest = "Inactive";
            }
          }
        }

        return row;
      } catch (error) {
        return {
          modelId: listModel.id,
          publisher: splitModelId(listModel.id).publisher,
          modelName: splitModelId(listModel.id).modelName,
          listObject: listModel.object,
          listCreated: listModel.created,
          listOwnedBy: listModel.owned_by,
          metadataError: error.message
        };
      }
    });

    const dedupedRowResult = dedupeByModelId(allRows, "modelId");
    const rows = dedupedRowResult.items.filter((row) => isActiveUsableRow(row));
    const duplicateModelCount = dedupedListResult.duplicateCount + dedupedRowResult.duplicateCount;

    if (dedupedRowResult.duplicateCount > 0) {
      console.warn(
        `Removed ${dedupedRowResult.duplicateCount} duplicate rows after metadata loading.`
      );
    }

    const payload = {
      fetchedAt: new Date().toISOString(),
      modelCount: rows.length,
      totalModelCount: dedupedRowResult.items.length,
      filteredOutCount: dedupedRowResult.items.length - rows.length,
      duplicateModelCount,
      apiKeyConfigured: Boolean(getApiKey()),
      columns: buildColumns(rows),
      rows
    };

    if (cache.loadToken === loadToken) {
      cache.payload = payload;
      cache.expiresAt = Date.now() + CACHE_TTL_MS;
    }

    return payload;
  })();

  cache.inFlight = currentPromise;

  try {
    return await currentPromise;
  } finally {
    if (cache.inFlight === currentPromise) {
      cache.inFlight = null;
    }
  }
}

function persistTestResult(modelId, result) {
  try {
    const cacheFile = path.join(__dirname, "model_limits_cache.json");
    let testCache = {};
    if (fs.existsSync(cacheFile)) {
      testCache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    }
    testCache[modelId] = result;
    fs.writeFileSync(cacheFile, JSON.stringify(testCache, null, 2), "utf8");
    invalidateCachedPayload();
  } catch (e) {
    console.error("Failed to save test cache:", e.message);
  }
}

// Current-schema cache entry for one model, or null.
function readProbeCacheEntry(modelId) {
  try {
    const cacheFile = path.join(__dirname, "model_limits_cache.json");
    if (!fs.existsSync(cacheFile)) {
      return null;
    }
    const testCache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    const entry = testCache[modelId];
    return isCurrentProbeCacheEntry(entry) ? entry : null;
  } catch {
    return null;
  }
}

// Capability fields for a probe result: fresh caps when this run produced
// them, otherwise carried over from the previous cache entry so a base-only
// re-test does not wipe capability data.
function buildCapsFields(caps, previousEntry) {
  if (caps) {
    return {
      reasoningSupport: caps.reasoningSupport,
      reasoningSupportDetail: caps.reasoningSupportDetail,
      structuredOutput: caps.structuredOutput,
      structuredOutputDetail: caps.structuredOutputDetail,
      parallelToolCalls: caps.parallelToolCalls,
      parallelToolCallsDetail: caps.parallelToolCallsDetail,
      toolChoiceRequired: caps.toolChoiceRequired,
      toolChoiceRequiredDetail: caps.toolChoiceRequiredDetail,
      visionSupport: caps.visionSupport,
      visionSupportDetail: caps.visionSupportDetail,
      capsChecked: caps.capsChecked
    };
  }
  if (previousEntry) {
    return {
      reasoningSupport: previousEntry.reasoningSupport ?? "",
      reasoningSupportDetail: previousEntry.reasoningSupportDetail || "",
      structuredOutput: previousEntry.structuredOutput ?? "",
      structuredOutputDetail: previousEntry.structuredOutputDetail || "",
      parallelToolCalls: previousEntry.parallelToolCalls ?? "",
      parallelToolCallsDetail: previousEntry.parallelToolCallsDetail || "",
      toolChoiceRequired: previousEntry.toolChoiceRequired ?? "",
      toolChoiceRequiredDetail: previousEntry.toolChoiceRequiredDetail || "",
      visionSupport: previousEntry.visionSupport ?? "",
      visionSupportDetail: previousEntry.visionSupportDetail || "",
      capsChecked: Boolean(previousEntry.capsChecked)
    };
  }
  return {
    reasoningSupport: "",
    reasoningSupportDetail: "",
    structuredOutput: "",
    structuredOutputDetail: "",
    parallelToolCalls: "",
    parallelToolCallsDetail: "",
    toolChoiceRequired: "",
    toolChoiceRequiredDetail: "",
    visionSupport: "",
    visionSupportDetail: "",
    capsChecked: false
  };
}

function getProbeConfigSnapshot() {
  return {
    fixedRateLimitRpm: PROBE_RATE_LIMIT_RPM,
    probeMinIntervalMs: PROBE_MIN_INTERVAL_MS,
    availabilityFallbackMaxTokens: AVAILABILITY_FALLBACK_MAX_TOKENS,
    availabilityInitialTimeoutMs: AVAILABILITY_INITIAL_TIMEOUT_MS,
    outputLimitMaxTokens: OUTPUT_LIMIT_MAX_TOKENS,
    outputLimitInitialTimeoutMs: OUTPUT_LIMIT_INITIAL_TIMEOUT_MS,
    outputLimitFallbackTimeoutMs: OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS,
    toolSupportTokenBudgets: TOOL_SUPPORT_TOKEN_BUDGETS,
    toolSupportSecondaryTokenBudgets: TOOL_SUPPORT_SECONDARY_TOKEN_BUDGETS,
    toolSupportLegacyTokenBudgets: TOOL_SUPPORT_LEGACY_TOKEN_BUDGETS,
    toolSupportMaxAttempts: TOOL_SUPPORT_MAX_ATTEMPTS,
    toolSupportInitialTimeoutMs: TOOL_SUPPORT_INITIAL_TIMEOUT_MS,
    toolSupportFallbackTimeoutMs: TOOL_SUPPORT_FALLBACK_TIMEOUT_MS,
    capsProbeMaxTokens: CAPS_PROBE_MAX_TOKENS,
    capsProbeTimeoutMs: CAPS_PROBE_TIMEOUT_MS,
    deepContextProbeMaxAttempts: DEEP_CONTEXT_PROBE_MAX_ATTEMPTS
  };
}

function isCurrentProbeCacheEntry(entry) {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  if (entry.probeSchemaVersion !== PROBE_CACHE_SCHEMA_VERSION) {
    return false;
  }
  return JSON.stringify(entry.probeConfig || {}) === JSON.stringify(getProbeConfigSnapshot());
}

function withProbeCacheMetadata(result) {
  return {
    probeSchemaVersion: PROBE_CACHE_SCHEMA_VERSION,
    probeConfig: getProbeConfigSnapshot(),
    ...result
  };
}

function hasToolCallInResponse(body) {
  if (!body || typeof body !== "object") {
    return false;
  }

  const message = getPrimaryMessage(body);
  const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];

  return toolCalls.length > 0 || Boolean(message?.function_call);
}

function countToolCallsInResponse(body) {
  const message = getPrimaryMessage(body);
  const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
  return toolCalls.length + (message?.function_call ? 1 : 0);
}

// NIM docs call this symptom out explicitly: when the backend's tool-call
// parser fails, `tool_calls` comes back empty and the raw call text is left
// inside `content`. Seeing the probe's function name in the text answer is a
// strong hint the model tried to call the tool but the parse was lost.
function looksLikeUnparsedToolCall(body) {
  const message = getPrimaryMessage(body);
  const text = [message?.content, message?.reasoning_content, message?.reasoning]
    .filter((value) => typeof value === "string")
    .join(" ");
  return text.includes(TOOL_SUPPORT_FUNCTION_SCHEMA.name);
}

function shouldRetryAcceptedToolProbe(body) {
  if (!body || typeof body !== "object") {
    return false;
  }

  const choice = getPrimaryChoice(body);
  if (!choice || typeof choice !== "object") {
    return false;
  }

  return choice.finish_reason === "length";
}

function getErrorText(body, bodyText) {
  if (typeof body === "string") {
    return body;
  }

  if (bodyText) {
    return bodyText;
  }

  return JSON.stringify(body ?? {});
}

function getPrimaryChoice(body) {
  if (!body || typeof body !== "object" || !Array.isArray(body.choices)) {
    return null;
  }
  return body.choices[0] && typeof body.choices[0] === "object" ? body.choices[0] : null;
}

function getPrimaryMessage(body) {
  const choice = getPrimaryChoice(body);
  return choice && choice.message && typeof choice.message === "object" ? choice.message : null;
}

function hasAssistantContent(body) {
  const message = getPrimaryMessage(body);
  return typeof message?.content === "string" && message.content.trim().length > 0;
}

function hasAssistantReasoningContent(body) {
  const message = getPrimaryMessage(body);
  const reasoning = [message?.reasoning, message?.reasoning_content]
    .filter((value) => typeof value === "string")
    .join(" ")
    .trim();
  return reasoning.length > 0;
}

function getFinishReason(body) {
  const choice = getPrimaryChoice(body);
  return typeof choice?.finish_reason === "string" ? choice.finish_reason : "";
}

function buildRateLimitedResult(modelId, { latencyMs = -1, isAvailable = false } = {}) {
  return withProbeCacheMetadata({
    modelId,
    latencyMs,
    isAvailable,
    rateLimited: true,
    availabilityStatus: "rate_limited",
    availabilitySummary: "NVIDIA returned 429 Too Many Requests",
    contextLength: "Rate Limited",
    deployedContextLength: "",
    maxOutputTokens: "Rate Limited",
    maxOutputTokensStatus: "rate_limited",
    toolSupport: "",
    toolSupportChecked: false,
    toolSupportReason: "rate_limited",
    toolSupportSummary: "",
    testedAt: new Date().toLocaleString()
  });
}

function summarizeErrorText(text, maxLength = 220) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function classifyAvailabilityError(status, errorText) {
  const normalized = String(errorText || "").toLowerCase();

  if (status === 429 || /too many requests/i.test(normalized)) {
    return "rate_limited";
  }

  if (/timed out/i.test(normalized)) {
    return "timeout";
  }

  if (
    status >= 500 ||
    /internal server error/i.test(normalized) ||
    /enginecore encountered an issue/i.test(normalized) ||
    /inference connection error/i.test(normalized)
  ) {
    return "backend_error";
  }

  if (
    status === 401 ||
    status === 403 ||
    /unauthorized/i.test(normalized) ||
    /forbidden/i.test(normalized) ||
    /invalid api key/i.test(normalized) ||
    /authentication/i.test(normalized)
  ) {
    return "auth_error";
  }

  if (
    status === 404 ||
    /does not exist/i.test(normalized) ||
    /not found/i.test(normalized) ||
    /model .* unsupported/i.test(normalized) ||
    /unsupported by/i.test(normalized) ||
    /not currently supported/i.test(normalized)
  ) {
    return "unavailable";
  }

  if ((status === 400 || status === 422) && /max_tokens/i.test(normalized)) {
    return "request_error";
  }

  if (
    (status === 400 || status === 422) &&
    (
      /chat/i.test(normalized) ||
      /completion/i.test(normalized) ||
      /model/i.test(normalized) ||
      /messages/i.test(normalized)
    )
  ) {
    return "unavailable";
  }

  return "request_error";
}

function classifyToolSupportError(status, errorText) {
  const normalized = String(errorText || "").toLowerCase();
  const mentionsToolFields =
    /(tools|tool_choice|function_call|functions|tool use|tool[_ ]?calls?)/i.test(normalized);

  if (status === 429 || /too many requests/i.test(normalized)) {
    return "rate_limited";
  }

  if (
    status >= 500 ||
    /internal server error/i.test(normalized) ||
    /enginecore encountered an issue/i.test(normalized) ||
    /inference connection error/i.test(normalized)
  ) {
    return "backend_error";
  }

  if (/timed out/i.test(normalized)) {
    return "timeout";
  }

  if (
    (status === 400 || status === 422) &&
    /max_tokens/i.test(normalized) &&
    (
      /unknown parameter/i.test(normalized) ||
      /extra inputs are not permitted/i.test(normalized) ||
      /extra_forbidden/i.test(normalized) ||
      /not currently supported/i.test(normalized) ||
      /not supported/i.test(normalized) ||
      /not allowed/i.test(normalized)
    )
  ) {
    return "max_tokens_unsupported";
  }

  if (
    /tool use has not been enabled/i.test(normalized) ||
    (/unsupported by/i.test(normalized) && mentionsToolFields) ||
    /tool(s)? (is|are)? not (enabled|supported|available)/i.test(normalized) ||
    /tool[_ ]?calls? (is|are)? not (enabled|supported|available)/i.test(normalized) ||
    /does not support tool/i.test(normalized) ||
    /does not support function/i.test(normalized) ||
    /function calling (is|not)? ?supported/i.test(normalized) ||
    /tool_choice.*not supported/i.test(normalized) ||
    /unsupported.*tool/i.test(normalized) ||
    /unsupported.*function/i.test(normalized) ||
    /parameter [`'"]?(tools|tool_choice|functions|function_call)[`'"]? is not currently supported/i.test(normalized) ||
    /unknown parameter ['"`]?(tools|tool_choice|functions|function_call)['"`]?/i.test(normalized) ||
    ((/extra inputs are not permitted/i.test(normalized) || /extra_forbidden/i.test(normalized)) &&
      /(tools|tool_choice|functions|function_call)/i.test(normalized)) ||
    /enable-auto-tool-choice/i.test(normalized) ||
    /tool-call-parser/i.test(normalized)
  ) {
    return "unsupported";
  }

  return "inconclusive";
}

function buildToolSupportResult({
  toolSupport,
  toolSupportChecked,
  toolSupportReason,
  toolSupportSummary = "",
  rateLimited = false
}) {
  return {
    toolSupport,
    toolSupportChecked,
    toolSupportReason,
    toolSupportSummary,
    rateLimited
  };
}

function getToolSupportProbePayloads(modelId) {
  const basePayload = {
    model: modelId,
    messages: [
      {
        role: "user",
        content: TOOL_SUPPORT_PROMPT
      }
    ]
  };

  // Order matters: the forced (named) tool_choice variant is the most decisive
  // probe, so it runs right after the plain `tools` attempt and can never be
  // starved by the attempt cap.
  return [
    {
      name: "tools-only",
      payload: {
        ...basePayload,
        tools: [TOOL_SUPPORT_TOOL_SCHEMA]
      }
    },
    {
      name: "forced-tool-choice",
      payload: {
        ...basePayload,
        tools: [TOOL_SUPPORT_TOOL_SCHEMA],
        tool_choice: {
          type: "function",
          function: {
            name: TOOL_SUPPORT_FUNCTION_SCHEMA.name
          }
        }
      }
    },
    {
      name: "auto-tool-choice",
      payload: {
        ...basePayload,
        tools: [TOOL_SUPPORT_TOOL_SCHEMA],
        tool_choice: "auto"
      }
    },
    {
      name: "legacy-function-call",
      payload: {
        ...basePayload,
        functions: [TOOL_SUPPORT_FUNCTION_SCHEMA],
        function_call: {
          name: TOOL_SUPPORT_FUNCTION_SCHEMA.name
        }
      }
    }
  ];
}

function clonePayloadWithOptionalMaxTokens(payload, maxTokens) {
  const nextPayload = { ...payload };
  if (typeof maxTokens === "number") {
    nextPayload.max_tokens = maxTokens;
  } else {
    delete nextPayload.max_tokens;
  }
  return nextPayload;
}

// Every token-limit rejection observed from integrate.api.nvidia.com is a
// vLLM validation error passed through NVIDIA's proxy as
// {"error":{"message":"... (parameter=X, value=Y)","type":"BadRequestError","code":400}}.
// All of these disclose the DEPLOYED context window (max_model_len), not a
// separate completion cap — hosted models bound max_tokens by
// (context length - input tokens).
const DEPLOYED_CONTEXT_PATTERNS = [
  // "max_tokens=99999999 cannot be greater than max_model_len=max_total_tokens=262144."
  // One hosted variant omits the space after the requested value
  // ("...99999999cannot be greater..."), which this pattern tolerates by
  // anchoring on "max_model_len=".
  /max_model_len\s*=\s*(?:max_total_tokens\s*=\s*)?(\d+)/i,
  // "'max_tokens' or 'max_completion_tokens' is too large: 99999999. This
  //  model's maximum context length is 262144 tokens and your request has 13
  //  input tokens (99999999 > 262144 - 13)."
  /maximum context length is\s+(\d+)\s+tokens/i,
  // "You passed 170753 input tokens and requested 32000 output tokens.
  //  However, the model's context length is only 202752 tokens, ..."
  /context length is only\s+(\d+)\s+tokens/i,
  // Embedding/retriever NIMs (Triton backend):
  // "Input length 597 exceeds maximum allowed token size 512"
  /exceeds maximum allowed token size\s+(\d+)/i
];
const PROBE_INPUT_TOKEN_PATTERNS = [
  /has\s+(\d+)\s+input tokens/i,
  /passed\s+(\d+)\s+input tokens/i
];


function extractFirstMatchingNumber(text, patterns) {
  const haystack = String(text || "");
  for (const pattern of patterns) {
    const match = haystack.match(pattern);
    if (!match) {
      continue;
    }

    const parsed = parseTokenCount(match[1]);
    if (parsed) {
      return parsed;
    }
  }

  return null;
}

function formatMaxTokensForSummary(maxTokens) {
  return typeof maxTokens === "number" ? `${maxTokens} max_tokens` : "no max_tokens";
}

function getAvailabilityProbePlan() {
  return [null, AVAILABILITY_FALLBACK_MAX_TOKENS].map((maxTokens) => ({
    maxTokens,
    timeoutMs: AVAILABILITY_INITIAL_TIMEOUT_MS
  }));
}

function buildAvailabilityPayload(modelId, maxTokens) {
  const payload = {
    model: modelId,
    messages: [{ role: "user", content: "Reply with exactly: OK" }]
  };
  if (typeof maxTokens === "number") {
    payload.max_tokens = maxTokens;
  }
  return payload;
}

function buildDeployedLimitsPayload(modelId) {
  return {
    model: modelId,
    messages: [{ role: "user", content: "Hi" }],
    max_tokens: OUTPUT_LIMIT_MAX_TOKENS
  };
}

async function runDeployedLimitsAttempt(url, headers, modelId, timeoutMs, purpose) {
  try {
    const probe = await postProbeRequest(
      url,
      headers,
      buildDeployedLimitsPayload(modelId),
      {
        modelId,
        purpose,
        timeoutMs
      }
    );
    return { probe, error: null, timeoutMs, purpose };
  } catch (error) {
    return { probe: null, error, timeoutMs, purpose };
  }
}

// The oversized-max_tokens request is rejected by vLLM's request validation
// BEFORE inference starts, so a 400 here is instant, generates no tokens, and
// discloses the deployed context window in the error text.
function classifyDeployedLimitsAttempt(attempt) {
  if (attempt.error) {
    const isTimeout = /timed out/i.test(attempt.error.message);
    return {
      status: isTimeout ? "timeout" : "request_error",
      deployedContextLength: null,
      probeInputTokens: null,
      rateLimited: false,
      shouldFallback: isTimeout,
      summary: `${attempt.purpose}: ${summarizeErrorText(attempt.error.message)}`
    };
  }

  const { probe } = attempt;
  if (probe.rateLimited) {
    return {
      status: "rate_limited",
      deployedContextLength: null,
      probeInputTokens: null,
      rateLimited: true,
      shouldFallback: false,
      summary: `${attempt.purpose}: HTTP 429 Too Many Requests`
    };
  }

  if (!probe.response.ok) {
    const errorText = getErrorText(probe.body, probe.bodyText);

    // Transient capacity failures (e.g. 503 "All workers are busy") say
    // nothing about limits — keep the row retryable instead of caching a
    // dead end.
    if (probe.response.status >= 500) {
      return {
        status: "backend_error",
        deployedContextLength: null,
        probeInputTokens: null,
        rateLimited: false,
        shouldFallback: false,
        summary: `${attempt.purpose}: HTTP ${probe.response.status} ${summarizeErrorText(errorText)}`
      };
    }

    const deployedContextLength = extractFirstMatchingNumber(errorText, DEPLOYED_CONTEXT_PATTERNS);
    const probeInputTokens = extractFirstMatchingNumber(errorText, PROBE_INPUT_TOKEN_PATTERNS);
    return {
      status: deployedContextLength ? "deployed_context" : "parse_failed",
      deployedContextLength,
      probeInputTokens,
      rateLimited: false,
      shouldFallback: false,
      summary: `${attempt.purpose}: HTTP ${probe.response.status} ${summarizeErrorText(errorText)}`
    };
  }

  return {
    status: "no_limit_reported",
    deployedContextLength: null,
    probeInputTokens: null,
    rateLimited: false,
    shouldFallback: false,
    summary: `${attempt.purpose}: HTTP ${probe.response.status}, oversized max_tokens accepted (server clamps silently; output is context-bound)`
  };
}

async function probeDeployedLimits(url, headers, modelId) {
  const attempts = [];
  let attempt = await runDeployedLimitsAttempt(
    url,
    headers,
    modelId,
    OUTPUT_LIMIT_INITIAL_TIMEOUT_MS,
    `Deployed limits initial (${OUTPUT_LIMIT_MAX_TOKENS} max_tokens, ${OUTPUT_LIMIT_INITIAL_TIMEOUT_MS}ms timeout)`
  );
  attempts.push(classifyDeployedLimitsAttempt(attempt));

  if (attempts[attempts.length - 1].shouldFallback) {
    attempt = await runDeployedLimitsAttempt(
      url,
      headers,
      modelId,
      OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS,
      `Deployed limits fallback (${OUTPUT_LIMIT_MAX_TOKENS} max_tokens, ${OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS}ms timeout)`
    );
    attempts.push(classifyDeployedLimitsAttempt(attempt));
  }

  const finalAttempt = attempts[attempts.length - 1];
  return {
    status: finalAttempt.status,
    deployedContextLength: finalAttempt.deployedContextLength,
    probeInputTokens: finalAttempt.probeInputTokens,
    rateLimited: finalAttempt.rateLimited,
    summary: attempts.map((item) => item.summary).join(" | ")
  };
}

// ---------- Deep context probe (bisection + input side) ----------
// For rows whose deployed context stayed blank after the regular limits probe.
// Step 1 re-sends the oversized max_tokens request:
//   - HTTP 200  → the server clamps max_tokens silently; no output-side
//                 boundary exists, so switch to the INPUT side: send a real
//                 prompt larger than the card-stated context. An overlong
//                 input is rejected during validation (no prefill runs) and
//                 the error text discloses the deployed limit.
//   - parseable 400 → the error discloses the limit directly; done.
//   - unparseable 400 → a rejection boundary exists; bisect max_tokens to it.
// After bisection convergence, one probe with a ~1200-token padded prompt
// decides the boundary's meaning: if it shifts with prompt size it is
// (context − input), so deployed context = boundary + prompt tokens; if it
// does not shift it is an independent completion cap and fills Max Output.
async function probeDeployedContextBinary(url, headers, modelId, cardContextLength) {
  let attemptsUsed = 0;
  let includeUsage = true;
  let promptTokens = null;

  const probeOnce = async (maxTokens, { padded = false } = {}) => {
    while (true) {
      if (attemptsUsed >= DEEP_CONTEXT_PROBE_MAX_ATTEMPTS) {
        return { verdict: "cap" };
      }
      attemptsUsed += 1;

      const payload = {
        model: modelId,
        messages: [{ role: "user", content: padded ? DEEP_CONTEXT_PAD_PROMPT : "Hi" }],
        max_tokens: maxTokens
      };
      if (includeUsage && !padded) {
        payload.stream_options = { include_usage: true };
      }

      let probe;
      try {
        probe = await postProbeRequest(url, headers, payload, {
          modelId,
          purpose: `Deep context probe (${maxTokens} max_tokens${padded ? ", padded prompt" : ""})`,
          timeoutMs: OUTPUT_LIMIT_INITIAL_TIMEOUT_MS
        });
      } catch (error) {
        return {
          verdict: "fatal",
          status: /timed out/i.test(error.message) ? "timeout" : "request_error",
          errorText: error.message
        };
      }

      if (probe.rateLimited) {
        return { verdict: "fatal", status: "rate_limited", errorText: "HTTP 429 Too Many Requests" };
      }
      if (probe.response.ok) {
        const usage = probe.body && probe.body.usage;
        if (!padded && usage && Number.isFinite(usage.prompt_tokens)) {
          promptTokens = usage.prompt_tokens;
        }
        return { verdict: "accepted" };
      }

      const errorText = getErrorText(probe.body, probe.bodyText);
      if (probe.response.status >= 500) {
        return { verdict: "fatal", status: "backend_error", errorText };
      }
      // A rejection of our stream_options parameter is not a boundary signal —
      // drop the parameter and retry the same budget.
      if (includeUsage && !padded && /stream_options/i.test(errorText)) {
        includeUsage = false;
        continue;
      }
      // Model-gone / auth failures are not token-limit rejections — abort
      // instead of walking the whole bisection against a dead endpoint.
      const availabilityClass = classifyAvailabilityError(probe.response.status, errorText);
      if (availabilityClass === "unavailable" || availabilityClass === "auth_error") {
        return { verdict: "fatal", status: availabilityClass, errorText };
      }
      return {
        verdict: "rejected",
        parsedContext: extractFirstMatchingNumber(errorText, DEPLOYED_CONTEXT_PATTERNS),
        errorText
      };
    }
  };

  // Input-side phase for silent-clamp backends. Sends a filler prompt sized
  // above the card-stated context (×1.15 absorbs card imprecision and
  // tokenizer drift; " ok" ≈ 1 token per repeat) so validation must reject it
  // and name the real limit. 413s halve the payload; an accepted probe means
  // the deployment actually holds more than we sent — report a lower bound
  // rather than guessing.
  const probeInputSide = async (clampNote) => {
    let targetTokens =
      typeof cardContextLength === "number" && cardContextLength > 0
        ? Math.min(DEEP_CONTEXT_INPUT_MAX_TOKENS, Math.round(cardContextLength * 1.15))
        : DEEP_CONTEXT_INPUT_MAX_TOKENS;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attemptsUsed >= DEEP_CONTEXT_PROBE_MAX_ATTEMPTS) {
        return { outcome: "attempt_cap", detail: `${clampNote} attempt cap reached before the input-side probe finished`, attemptsUsed };
      }
      attemptsUsed += 1;

      let probe;
      try {
        probe = await postProbeRequest(
          url,
          headers,
          {
            model: modelId,
            messages: [{ role: "user", content: `Reply with exactly: OK${" ok".repeat(targetTokens)}` }],
            max_tokens: 16
          },
          {
            modelId,
            purpose: `Deep context probe (input side, ~${targetTokens} tokens)`,
            timeoutMs: OUTPUT_LIMIT_FALLBACK_TIMEOUT_MS
          }
        );
      } catch (error) {
        return {
          outcome: /timed out/i.test(error.message) ? "timeout" : "request_error",
          detail: `${clampNote} input-side probe: ${summarizeErrorText(error.message)}`,
          attemptsUsed
        };
      }

      if (probe.rateLimited) {
        return { outcome: "rate_limited", detail: `${clampNote} input-side probe: HTTP 429`, attemptsUsed };
      }

      if (probe.response.ok) {
        // The deployment swallowed an input we expected to exceed its limit —
        // everything we know is a verified lower bound.
        return {
          outcome: "input_bound",
          boundTokens: targetTokens,
          detail: `${clampNote} the deployment ACCEPTED a ~${targetTokens}-token input (payload cap ${DEEP_CONTEXT_INPUT_MAX_TOKENS}) — deployed context ≥ that; exact value unknown`,
          attemptsUsed
        };
      }

      const errorText = getErrorText(probe.body, probe.bodyText);
      if (probe.response.status === 413 || /payload too large|request entity too large|body.*too large/i.test(errorText)) {
        targetTokens = Math.floor(targetTokens / 2);
        if (typeof cardContextLength === "number" && targetTokens <= cardContextLength) {
          return {
            outcome: "untestable",
            detail: `${clampNote} the gateway rejects payloads big enough to exceed the card-stated context (HTTP 413 down to ~${targetTokens * 2} tokens)`,
            attemptsUsed
          };
        }
        continue;
      }
      if (probe.response.status >= 500) {
        return { outcome: "backend_error", detail: `${clampNote} input-side probe: HTTP ${probe.response.status} ${summarizeErrorText(errorText, 120)}`, attemptsUsed };
      }
      const availabilityClass = classifyAvailabilityError(probe.response.status, errorText);
      if (availabilityClass === "auth_error") {
        return { outcome: "auth_error", detail: summarizeErrorText(errorText), attemptsUsed };
      }

      const parsed = extractFirstMatchingNumber(errorText, DEPLOYED_CONTEXT_PATTERNS);
      if (parsed) {
        return {
          outcome: "deployed_context_input",
          deployedContextLength: parsed,
          detail: `${clampNote} an over-length input (~${targetTokens} tokens) was rejected at validation and the error disclosed the deployed limit — raw: ${summarizeErrorText(errorText, 180)}`,
          attemptsUsed
        };
      }

      return {
        outcome: "untestable",
        detail: `${clampNote} an over-length input was rejected but the error format is unparsed — raw: ${summarizeErrorText(errorText, 160)}`,
        attemptsUsed
      };
    }

    return {
      outcome: "untestable",
      detail: `${clampNote} payload repeatedly rejected as too large before exceeding the card-stated context`,
      attemptsUsed
    };
  };

  // Step 1: oversized request classifies the backend.
  const first = await probeOnce(OUTPUT_LIMIT_MAX_TOKENS);
  if (first.verdict === "fatal") {
    return { outcome: first.status, detail: summarizeErrorText(first.errorText), attemptsUsed };
  }
  if (first.verdict === "accepted") {
    return probeInputSide(
      `server accepted max_tokens=${OUTPUT_LIMIT_MAX_TOKENS} (silent clamp), so the limit was probed from the input side —`
    );
  }
  if (first.parsedContext) {
    return {
      outcome: "deployed_context",
      deployedContextLength: first.parsedContext,
      detail: `rejection error disclosed the limit directly (no bisection needed) — raw: ${summarizeErrorText(first.errorText, 180)}`,
      attemptsUsed
    };
  }

  // Bisect: lo = largest accepted (0 = nothing accepted yet), hi = smallest rejected.
  let lo = 0;
  let hi = OUTPUT_LIMIT_MAX_TOKENS;
  let lastRejectionText = first.errorText;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    const r = await probeOnce(mid);
    if (r.verdict === "cap") {
      return {
        outcome: "attempt_cap",
        detail: `attempt cap ${DEEP_CONTEXT_PROBE_MAX_ATTEMPTS} reached before convergence; boundary is in (${lo}, ${hi})`,
        attemptsUsed
      };
    }
    if (r.verdict === "fatal") {
      return { outcome: r.status, detail: summarizeErrorText(r.errorText), attemptsUsed };
    }
    if (r.verdict === "accepted") {
      lo = mid;
    } else {
      hi = mid;
      lastRejectionText = r.errorText;
      // Boundary-adjacent errors sometimes carry the limit even when the
      // oversized one did not — take the shortcut when it appears.
      if (r.parsedContext) {
        return {
          outcome: "deployed_context",
          deployedContextLength: r.parsedContext,
          detail: `a bisection rejection error disclosed the limit directly — raw: ${summarizeErrorText(r.errorText, 180)}`,
          attemptsUsed
        };
      }
    }
  }

  if (lo === 0) {
    return {
      outcome: "untestable",
      detail: `even max_tokens=1 was rejected (${summarizeErrorText(lastRejectionText, 140)}) — boundary unusable`,
      attemptsUsed
    };
  }

  // Attribution: does the boundary move with prompt size?
  const attr = await probeOnce(lo, { padded: true });
  if (attr.verdict === "cap") {
    return {
      outcome: "attempt_cap",
      detail: `boundary ${lo} found but the attempt cap was reached before the attribution check`,
      attemptsUsed
    };
  }
  if (attr.verdict === "fatal") {
    return { outcome: attr.status, detail: summarizeErrorText(attr.errorText), attemptsUsed };
  }
  if (attr.verdict === "accepted") {
    return {
      outcome: "output_cap",
      maxOutputCap: lo,
      detail: `boundary ${lo} did not shift with a ~1200-token prompt — it is an independent completion cap, not the context window`,
      attemptsUsed
    };
  }

  return {
    outcome: "deployed_context_binary",
    deployedContextLength: promptTokens != null ? lo + promptTokens : lo,
    detail:
      promptTokens != null
        ? `bisected acceptance boundary ${lo} + ${promptTokens} prompt tokens (usage-reported) — boundary shifted with prompt size, so it is (context − input)`
        : `bisected acceptance boundary ${lo}; backend reports no usage, so the prompt's ~dozen tokens are not included — true context is slightly higher`,
    attemptsUsed
  };
}

async function runAvailabilityAttempt(url, headers, modelId, maxTokens, timeoutMs, purpose) {
  try {
    const probe = await postProbeRequest(
      url,
      headers,
      buildAvailabilityPayload(modelId, maxTokens),
      {
        modelId,
        purpose,
        timeoutMs
      }
    );
    return { probe, error: null, maxTokens, timeoutMs, purpose };
  } catch (error) {
    return { probe: null, error, maxTokens, timeoutMs, purpose };
  }
}

// How the model surfaced reasoning output in a successful chat completion:
// a dedicated reasoning_content/reasoning field, <think> tags inside content,
// or no visible reasoning at all.
function getReasoningExposure(body) {
  if (hasAssistantReasoningContent(body)) {
    return "reasoning_content";
  }
  const message = getPrimaryMessage(body);
  if (typeof message?.content === "string" && /<think(?:ing)?>/i.test(message.content)) {
    return "think_tags";
  }
  return "none";
}

function classifyAvailabilityAttempt(attempt) {
  if (attempt.error) {
    const status = classifyAvailabilityError(0, attempt.error.message);
    return {
      status,
      isAvailable: false,
      isHttpCallable: false,
      reasoningExposure: "",
      deployedContextHint: null,
      summary: `${attempt.purpose}: ${summarizeErrorText(attempt.error.message)}`
    };
  }

  const { probe } = attempt;
  if (probe.rateLimited) {
    return {
      status: "rate_limited",
      isAvailable: false,
      isHttpCallable: false,
      reasoningExposure: "",
      deployedContextHint: null,
      summary: `${attempt.purpose}: HTTP 429 Too Many Requests`
    };
  }

  // Some hosted catalog models (e.g. kimi-k2.5) answer long-running requests
  // with HTTP 202 + a polling handle instead of an inline completion.
  if (probe.response.status === 202) {
    return {
      status: "available_async",
      isAvailable: true,
      isHttpCallable: true,
      reasoningExposure: "",
      deployedContextHint: null,
      summary: `${attempt.purpose}: HTTP 202 accepted (async endpoint, result delivered via status polling)`
    };
  }

  if (probe.response.ok) {
    const finishReason = getFinishReason(probe.body);
    const hasContent = hasAssistantContent(probe.body);
    const hasReasoning = hasAssistantReasoningContent(probe.body);
    let status = "available";
    if (finishReason === "length") {
      status = "available_length_limited";
    } else if (!hasContent && hasReasoning) {
      status = "available_reasoning_only";
    } else if (!hasContent) {
      status = "available_no_content";
    }

    return {
      status,
      isAvailable: true,
      isHttpCallable: true,
      reasoningExposure: getReasoningExposure(probe.body),
      deployedContextHint: null,
      summary: `${attempt.purpose}: HTTP ${probe.response.status}, finish_reason=${finishReason || "unknown"}, content=${hasContent ? "yes" : "no"}, reasoning=${hasReasoning ? "yes" : "no"}`
    };
  }

  const errorText = getErrorText(probe.body, probe.bodyText);
  const status = classifyAvailabilityError(probe.response.status, errorText);
  return {
    status,
    isAvailable: false,
    isHttpCallable: false,
    reasoningExposure: "",
    deployedContextHint: extractFirstMatchingNumber(errorText, DEPLOYED_CONTEXT_PATTERNS),
    summary: `${attempt.purpose}: HTTP ${probe.response.status} ${summarizeErrorText(errorText)}`
  };
}

async function probeAvailability(url, headers, modelId) {
  const startedAt = Date.now();
  const attempts = [];
  const plan = getAvailabilityProbePlan();

  for (let index = 0; index < plan.length; index += 1) {
    const { maxTokens, timeoutMs } = plan[index];
    const phase = index === 0 ? "initial" : `step ${index}`;
    const attempt = await runAvailabilityAttempt(
      url,
      headers,
      modelId,
      maxTokens,
      timeoutMs,
      `Availability ${phase} (${formatMaxTokensForSummary(maxTokens)}, ${timeoutMs}ms timeout)`
    );
    const classified = classifyAvailabilityAttempt(attempt);
    attempts.push(classified);

    if (
      classified.isAvailable ||
      classified.status === "rate_limited" ||
      classified.status === "auth_error" ||
      classified.status === "unavailable"
    ) {
      break;
    }

    // Escalating max_tokens only resolves the "max_tokens is required" case,
    // which the first numeric step (after the initial null attempt) already
    // covers. Once a numeric budget has been supplied and we still see a
    // timeout / backend / request error, a larger budget cannot help and a
    // larger value makes timeouts more likely — so stop burning rate-limit
    // slots and bail out early.
    if (
      typeof maxTokens === "number" &&
      (
        classified.status === "timeout" ||
        classified.status === "backend_error" ||
        classified.status === "request_error"
      )
    ) {
      break;
    }
  }

  const finalAttempt = attempts[attempts.length - 1];
  const deployedContextHint =
    attempts.map((item) => item.deployedContextHint).find((value) => value && value > 0) || null;

  return {
    latencyMs: Date.now() - startedAt,
    isAvailable: finalAttempt.isAvailable,
    isHttpCallable: finalAttempt.isHttpCallable,
    rateLimited: finalAttempt.status === "rate_limited",
    status: finalAttempt.status,
    reasoningExposure: finalAttempt.reasoningExposure || "",
    summary: attempts.map((item) => item.summary).join(" | "),
    deployedContextHint
  };
}

function getToolSupportBudgetPlan(variantName) {
  if (variantName === "tools-only") {
    return [...TOOL_SUPPORT_TOKEN_BUDGETS, null];
  }
  if (variantName === "legacy-function-call") {
    // Single attempt: the legacy functions API is a last-resort signal and
    // must not consume budget the other variants need.
    return [...TOOL_SUPPORT_LEGACY_TOKEN_BUDGETS];
  }
  return [...TOOL_SUPPORT_SECONDARY_TOKEN_BUDGETS, null];
}

async function postToolSupportVariant(url, headers, modelId, variant, maxTokens, timeoutMs, phase, counter) {
  if (counter.used >= TOOL_SUPPORT_MAX_ATTEMPTS) {
    return {
      probe: null,
      error: new Error(`Tool support attempt limit reached (${TOOL_SUPPORT_MAX_ATTEMPTS})`),
      phase,
      timeoutMs,
      maxTokens,
      exhausted: true
    };
  }

  counter.used += 1;
  const payload = clonePayloadWithOptionalMaxTokens(variant.payload, maxTokens);
  try {
    const probe = await postProbeRequest(url, headers, payload, {
      modelId,
      purpose: `Tool support ${phase} (${variant.name})`,
      timeoutMs
    });
    return { probe, error: null, phase, timeoutMs, maxTokens, exhausted: false };
  } catch (error) {
    return { probe: null, error, phase, timeoutMs, maxTokens, exhausted: false };
  }
}

function summarizeToolAttempt(variant, attempt, classification, extra = "") {
  const suffix = extra ? ` ${extra}` : "";
  return `${variant.name}/${attempt.phase}: ${classification}${suffix}`;
}

async function probeToolSupportVariant(url, headers, modelId, variant, counter) {
  const attempts = [];
  const budgetPlan = getToolSupportBudgetPlan(variant.name);
  let parseFailureSuspected = false;

  for (let budgetIndex = 0; budgetIndex < budgetPlan.length; budgetIndex += 1) {
    const maxTokens = budgetPlan[budgetIndex];
    const label = `${formatMaxTokensForSummary(maxTokens)}, ${TOOL_SUPPORT_INITIAL_TIMEOUT_MS}ms timeout`;
    let attempt = await postToolSupportVariant(
      url,
      headers,
      modelId,
      variant,
      maxTokens,
      TOOL_SUPPORT_INITIAL_TIMEOUT_MS,
      `initial ${label}`,
      counter
    );

    if (attempt.exhausted) {
      attempts.push(summarizeToolAttempt(variant, attempt, "max_attempts_exhausted"));
      return { outcome: "inconclusive", summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
    }

    if (attempt.error && /timed out/i.test(attempt.error.message)) {
      attempts.push(summarizeToolAttempt(variant, attempt, "timeout", summarizeErrorText(attempt.error.message, 120)));
      attempt = await postToolSupportVariant(
        url,
        headers,
        modelId,
        variant,
        maxTokens,
        TOOL_SUPPORT_FALLBACK_TIMEOUT_MS,
        `fallback ${formatMaxTokensForSummary(maxTokens)}, ${TOOL_SUPPORT_FALLBACK_TIMEOUT_MS}ms timeout`,
        counter
      );
    }

    if (attempt.error) {
      if (attempt.exhausted) {
        attempts.push(summarizeToolAttempt(variant, attempt, "max_attempts_exhausted"));
        return { outcome: "inconclusive", summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
      }

      const classification = classifyToolSupportError(0, attempt.error.message);
      attempts.push(summarizeToolAttempt(variant, attempt, classification, summarizeErrorText(attempt.error.message, 120)));
      return { outcome: classification, summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
    }

    const { probe } = attempt;
    if (probe.rateLimited) {
      attempts.push(summarizeToolAttempt(variant, attempt, "rate_limited"));
      return { outcome: "rate_limited", summary: attempts.join(" | "), rateLimited: true, parseFailureSuspected };
    }

    if (probe.response.ok) {
      if (hasToolCallInResponse(probe.body)) {
        attempts.push(summarizeToolAttempt(variant, attempt, "supported"));
        return { outcome: "supported", summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
      }

      // Only a truncated response (finish_reason="length") justifies a larger
      // budget. A completed answer without a tool call will not change with
      // more tokens — conclude this variant and let the next one try.
      if (shouldRetryAcceptedToolProbe(probe.body)) {
        attempts.push(
          summarizeToolAttempt(variant, attempt, "length_limited", `at ${formatMaxTokensForSummary(maxTokens)}`)
        );
        continue;
      }

      if (looksLikeUnparsedToolCall(probe.body)) {
        parseFailureSuspected = true;
      }
      attempts.push(
        summarizeToolAttempt(
          variant,
          attempt,
          "accepted_no_tool_call",
          `at ${formatMaxTokensForSummary(maxTokens)}${parseFailureSuspected ? " (call text found in content: parser may have failed)" : ""}`
        )
      );
      return { outcome: "accepted_no_tool_call", summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
    }

    const toolErrorText = getErrorText(probe.body, probe.bodyText);
    const classification = classifyToolSupportError(probe.response.status, toolErrorText);
    attempts.push(summarizeToolAttempt(variant, attempt, classification, summarizeErrorText(toolErrorText, 120)));

    if (classification === "max_tokens_unsupported" && typeof maxTokens === "number") {
      const noMaxIndex = budgetPlan.indexOf(null);
      if (noMaxIndex === -1) {
        budgetPlan.push(null);
      } else if (noMaxIndex > budgetIndex) {
        budgetIndex = noMaxIndex - 1;
      }
      continue;
    }

    return { outcome: classification, summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
  }

  return { outcome: "accepted_no_tool_call", summary: attempts.join(" | "), rateLimited: false, parseFailureSuspected };
}

async function probeToolSupport(url, headers, modelId) {
  const summaries = [];
  let sawAcceptedNoToolCall = false;
  let sawUnsupported = false;
  let sawForcedIgnored = false;
  let sawParseFailure = false;
  const counter = { used: 0 };

  for (const variant of getToolSupportProbePayloads(modelId)) {
    const result = await probeToolSupportVariant(url, headers, modelId, variant, counter);
    summaries.push(result.summary);
    if (result.parseFailureSuspected) {
      sawParseFailure = true;
    }

    if (result.outcome === "supported") {
      return buildToolSupportResult({
        toolSupport: true,
        toolSupportChecked: true,
        toolSupportReason: "supported",
        toolSupportSummary: summaries.join(" | ")
      });
    }

    if (result.outcome === "rate_limited") {
      return buildToolSupportResult({
        toolSupport: "",
        toolSupportChecked: false,
        toolSupportReason: "rate_limited",
        toolSupportSummary: summaries.join(" | "),
        rateLimited: true
      });
    }

    if (result.outcome === "timeout" || result.outcome === "backend_error") {
      const reason = result.outcome;
      console.warn(`Tool support probe ${reason} for ${modelId}: ${summaries.join(" | ")}`);
      return buildToolSupportResult({
        toolSupport: "",
        toolSupportChecked: false,
        toolSupportReason: reason,
        toolSupportSummary: summaries.join(" | ")
      });
    }

    if (result.outcome === "inconclusive") {
      return buildToolSupportResult({
        toolSupport: "",
        toolSupportChecked: false,
        toolSupportReason: "inconclusive",
        toolSupportSummary: summaries.join(" | ")
      });
    }

    if (result.outcome === "unsupported") {
      sawUnsupported = true;
      continue;
    }

    if (result.outcome === "accepted_no_tool_call") {
      sawAcceptedNoToolCall = true;
      // A named tool_choice obliges the backend to return that tool call. A
      // plain-text answer instead means the parameter was silently ignored —
      // treat that as a completed, negative result rather than staying
      // inconclusive (and re-probing) forever.
      if (variant.name === "forced-tool-choice") {
        sawForcedIgnored = true;
      }
      continue;
    }
  }

  const summary = summaries.join(" | ");
  if (sawUnsupported && !sawAcceptedNoToolCall) {
    return buildToolSupportResult({
      toolSupport: false,
      toolSupportChecked: true,
      toolSupportReason: "unsupported",
      toolSupportSummary: summary
    });
  }

  if (sawForcedIgnored) {
    return buildToolSupportResult({
      toolSupport: false,
      toolSupportChecked: true,
      toolSupportReason: sawParseFailure ? "forced_tool_choice_ignored_parse_failure_suspected" : "forced_tool_choice_ignored",
      toolSupportSummary: summary
    });
  }

  if (sawAcceptedNoToolCall) {
    return buildToolSupportResult({
      toolSupport: "",
      toolSupportChecked: false,
      toolSupportReason: sawParseFailure ? "no_tool_call_observed_parse_failure_suspected" : "no_tool_call_observed",
      toolSupportSummary: summary
    });
  }

  return buildToolSupportResult({
    toolSupport: "",
    toolSupportChecked: false,
    toolSupportReason: "inconclusive",
    toolSupportSummary: summary
  });
}

// ---------- Capability probes ----------
// One request per mechanism, gated on a confirmed-available model, all paced
// by the same global probe rate limiter. NVIDIA publishes no per-model
// capability matrix for the hosted endpoint, so probing is the only way to
// know which OpenAI-compatible features each model actually accepts.

function stripThinkTags(text) {
  return String(text || "").replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").trim();
}

function extractJsonObject(text) {
  const cleaned = stripThinkTags(text);
  const candidates = [cleaned];
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    candidates.push(fenced[1].trim());
  }
  const braced = cleaned.match(/\{[\s\S]*\}/);
  if (braced) {
    candidates.push(braced[0]);
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
      // try the next candidate
    }
  }
  return null;
}

// POST one capability payload; if the model rejects max_tokens as an unknown
// parameter, retry once without it.
async function runCapsRequest(url, headers, modelId, payload, purpose) {
  let probe;
  try {
    probe = await postProbeRequest(url, headers, payload, {
      modelId,
      purpose,
      timeoutMs: CAPS_PROBE_TIMEOUT_MS
    });
  } catch (error) {
    return { probe: null, error };
  }

  if (!probe.response.ok && typeof payload.max_tokens === "number") {
    const errorText = getErrorText(probe.body, probe.bodyText);
    if (classifyToolSupportError(probe.response.status, errorText) === "max_tokens_unsupported") {
      const retryPayload = { ...payload };
      delete retryPayload.max_tokens;
      try {
        probe = await postProbeRequest(url, headers, retryPayload, {
          modelId,
          purpose: `${purpose} (no max_tokens)`,
          timeoutMs: CAPS_PROBE_TIMEOUT_MS
        });
      } catch (error) {
        return { probe: null, error };
      }
    }
  }

  return { probe, error: null };
}

// Generic verdicts: "works" / "rejected" (explicit validation error for the
// probed field) / "not_honored" (accepted but the constraint was ignored) /
// "rate_limited" / "inconclusive".
function classifyStructuredAttempt(attempt, mechanismLabel, fieldPattern) {
  if (attempt.error) {
    return { verdict: "inconclusive", note: `${mechanismLabel}: ${summarizeErrorText(attempt.error.message, 120)}` };
  }
  const { probe } = attempt;
  if (probe.rateLimited) {
    return { verdict: "rate_limited", note: `${mechanismLabel}: HTTP 429` };
  }
  if (!probe.response.ok) {
    const errorText = getErrorText(probe.body, probe.bodyText);
    const verdict = fieldPattern.test(errorText) ? "rejected" : "inconclusive";
    return {
      verdict,
      note: `${mechanismLabel}: HTTP ${probe.response.status} ${summarizeErrorText(errorText, 120)}`
    };
  }
  const message = getPrimaryMessage(probe.body);
  const parsed = extractJsonObject(message?.content);
  if (parsed && typeof parsed.city === "string") {
    return { verdict: "works", note: `${mechanismLabel}: schema-conforming JSON returned` };
  }
  return { verdict: "not_honored", note: `${mechanismLabel}: accepted but returned non-conforming output` };
}

async function probeStructuredOutput(url, headers, modelId) {
  const basePayload = {
    model: modelId,
    messages: [{ role: "user", content: CAPS_STRUCTURED_PROMPT }],
    max_tokens: CAPS_PROBE_MAX_TOKENS
  };

  const schemaAttempt = await runCapsRequest(
    url,
    headers,
    modelId,
    {
      ...basePayload,
      response_format: {
        type: "json_schema",
        json_schema: { name: "city_info", schema: CAPS_JSON_SCHEMA }
      }
    },
    "Caps structured (response_format json_schema)"
  );
  const schemaResult = classifyStructuredAttempt(
    schemaAttempt,
    "response_format json_schema",
    /response_format|json_schema/i
  );

  const nvextAttempt = await runCapsRequest(
    url,
    headers,
    modelId,
    {
      ...basePayload,
      nvext: { guided_json: CAPS_JSON_SCHEMA }
    },
    "Caps structured (nvext guided_json)"
  );
  const nvextResult = classifyStructuredAttempt(
    nvextAttempt,
    "nvext guided_json",
    /nvext|guided_json|guided decoding/i
  );

  const detail = `${schemaResult.note} | ${nvextResult.note}`;
  const rateLimited = schemaResult.verdict === "rate_limited" || nvextResult.verdict === "rate_limited";
  const verdicts = [schemaResult.verdict, nvextResult.verdict];
  let value = "";
  if (verdicts.includes("works")) {
    value = true;
  } else if (verdicts.every((v) => v === "rejected" || v === "not_honored")) {
    value = false;
  }
  return { value, detail, rateLimited };
}

async function probeToolChoiceRequired(url, headers, modelId) {
  const attempt = await runCapsRequest(
    url,
    headers,
    modelId,
    {
      model: modelId,
      messages: [{ role: "user", content: TOOL_SUPPORT_PROMPT }],
      tools: [TOOL_SUPPORT_TOOL_SCHEMA],
      tool_choice: "required",
      max_tokens: CAPS_PROBE_MAX_TOKENS
    },
    "Caps tool_choice required"
  );

  if (attempt.error) {
    return { value: "", detail: summarizeErrorText(attempt.error.message, 160), rateLimited: false };
  }
  const { probe } = attempt;
  if (probe.rateLimited) {
    return { value: "", detail: "HTTP 429", rateLimited: true };
  }
  if (!probe.response.ok) {
    const errorText = getErrorText(probe.body, probe.bodyText);
    const rejected = /tool_choice|required/i.test(errorText);
    return {
      value: rejected ? false : "",
      detail: `HTTP ${probe.response.status} ${summarizeErrorText(errorText, 160)}`,
      rateLimited: false
    };
  }
  if (hasToolCallInResponse(probe.body)) {
    return { value: true, detail: "tool_choice:\"required\" returned a tool call", rateLimited: false };
  }
  return {
    value: false,
    detail: "accepted but returned no tool call (parameter ignored)",
    rateLimited: false
  };
}

async function probeParallelToolCalls(url, headers, modelId) {
  const basePayload = {
    model: modelId,
    messages: [{ role: "user", content: CAPS_PARALLEL_PROMPT }],
    tools: [TOOL_SUPPORT_TOOL_SCHEMA],
    tool_choice: "auto",
    max_tokens: CAPS_PROBE_MAX_TOKENS
  };

  let attempt = await runCapsRequest(
    url,
    headers,
    modelId,
    { ...basePayload, parallel_tool_calls: true },
    "Caps parallel tool calls"
  );
  let paramNote = "";
  if (
    attempt.probe &&
    !attempt.probe.response.ok &&
    /parallel_tool_calls/i.test(getErrorText(attempt.probe.body, attempt.probe.bodyText))
  ) {
    paramNote = "parallel_tool_calls param rejected; retried without it. ";
    attempt = await runCapsRequest(url, headers, modelId, basePayload, "Caps parallel tool calls (no param)");
  }

  if (attempt.error) {
    return { value: "", detail: paramNote + summarizeErrorText(attempt.error.message, 160), rateLimited: false };
  }
  const { probe } = attempt;
  if (probe.rateLimited) {
    return { value: "", detail: paramNote + "HTTP 429", rateLimited: true };
  }
  if (!probe.response.ok) {
    const errorText = getErrorText(probe.body, probe.bodyText);
    return {
      value: "",
      detail: `${paramNote}HTTP ${probe.response.status} ${summarizeErrorText(errorText, 160)}`,
      rateLimited: false
    };
  }
  const callCount = countToolCallsInResponse(probe.body);
  if (callCount >= 2) {
    return { value: true, detail: `${paramNote}${callCount} tool calls in one response`, rateLimited: false };
  }
  if (callCount === 1) {
    return { value: false, detail: `${paramNote}only one tool call returned for a two-call task`, rateLimited: false };
  }
  return { value: "", detail: `${paramNote}no tool calls returned (inconclusive)`, rateLimited: false };
}

// Reasoning capability, as opposed to the reasoningExposure column (which
// only records what the DEFAULT availability response looked like). A model
// whose default response shows no reasoning may still think — either only on
// non-trivial prompts, or behind a chat-template toggle. Verdicts:
//   "default_on"    — reasoning visible without any toggle
//   "toggleable"    — reasoning appears only with a chat_template_kwargs flag
//   "none_observed" — no attempt surfaced reasoning output
async function probeReasoningSupport(url, headers, modelId, defaultExposure) {
  if (defaultExposure === "reasoning_content" || defaultExposure === "think_tags") {
    return {
      value: "default_on",
      detail: `reasoning already visible in the default availability response (${defaultExposure})`,
      rateLimited: false
    };
  }

  const notes = [];
  const attempts = [
    { label: "plain non-trivial prompt", extra: {} },
    { label: 'chat_template_kwargs {"thinking": true}', extra: { chat_template_kwargs: { thinking: true } } },
    { label: 'chat_template_kwargs {"enable_thinking": true}', extra: { chat_template_kwargs: { enable_thinking: true } } }
  ];

  for (const { label, extra } of attempts) {
    const attempt = await runCapsRequest(
      url,
      headers,
      modelId,
      {
        model: modelId,
        messages: [{ role: "user", content: CAPS_REASONING_PROMPT }],
        max_tokens: CAPS_PROBE_MAX_TOKENS,
        ...extra
      },
      `Caps reasoning (${label})`
    );

    if (attempt.error) {
      notes.push(`${label}: ${summarizeErrorText(attempt.error.message, 100)}`);
      continue;
    }
    const { probe } = attempt;
    if (probe.rateLimited) {
      return { value: "", detail: `${notes.join(" | ")}${notes.length ? " | " : ""}${label}: HTTP 429`, rateLimited: true };
    }
    if (!probe.response.ok) {
      notes.push(`${label}: HTTP ${probe.response.status} ${summarizeErrorText(getErrorText(probe.body, probe.bodyText), 100)}`);
      continue;
    }

    const exposure = getReasoningExposure(probe.body);
    if (exposure !== "none") {
      const toggled = Boolean(extra.chat_template_kwargs);
      return {
        value: toggled ? "toggleable" : "default_on",
        detail: toggled
          ? `${label} surfaced reasoning as ${exposure}`
          : `reasoning emerges on non-trivial prompts as ${exposure} (trivial prompts skip it)`,
        rateLimited: false
      };
    }
    notes.push(`${label}: accepted, no reasoning output`);
  }

  return { value: "none_observed", detail: notes.join(" | "), rateLimited: false };
}

async function probeVisionSupport(url, headers, modelId, spec) {
  const modalities = Array.isArray(spec?.inputModalities) ? spec.inputModalities : [];
  if (!modalities.includes("image")) {
    return {
      value: "",
      detail: "not probed (model card lists no image input modality)",
      rateLimited: false,
      skipped: true
    };
  }

  const attempt = await runCapsRequest(
    url,
    headers,
    modelId,
    {
      model: modelId,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: CAPS_VISION_PROMPT },
            { type: "image_url", image_url: { url: CAPS_TINY_IMAGE_DATA_URI } }
          ]
        }
      ],
      max_tokens: Math.min(512, CAPS_PROBE_MAX_TOKENS)
    },
    "Caps vision (image_url data URI)"
  );

  if (attempt.error) {
    return { value: "", detail: summarizeErrorText(attempt.error.message, 160), rateLimited: false, skipped: false };
  }
  const { probe } = attempt;
  if (probe.rateLimited) {
    return { value: "", detail: "HTTP 429", rateLimited: true, skipped: false };
  }
  if (!probe.response.ok) {
    const errorText = getErrorText(probe.body, probe.bodyText);
    const rejected = /image|vision|multimodal|content/i.test(errorText);
    return {
      value: rejected ? false : "",
      detail: `HTTP ${probe.response.status} ${summarizeErrorText(errorText, 160)}`,
      rateLimited: false,
      skipped: false
    };
  }
  if (hasAssistantContent(probe.body) || hasAssistantReasoningContent(probe.body)) {
    return { value: true, detail: "image_url data URI accepted with a text answer", rateLimited: false, skipped: false };
  }
  return { value: "", detail: "accepted but returned no content (inconclusive)", rateLimited: false, skipped: false };
}

async function probeCapabilities(url, headers, modelId, spec, defaultReasoningExposure) {
  const reasoning = await probeReasoningSupport(url, headers, modelId, defaultReasoningExposure);
  const structured = await probeStructuredOutput(url, headers, modelId);
  const required = await probeToolChoiceRequired(url, headers, modelId);
  const parallel = await probeParallelToolCalls(url, headers, modelId);
  const vision = await probeVisionSupport(url, headers, modelId, spec);

  const rateLimited = Boolean(
    reasoning.rateLimited ||
      structured.rateLimited ||
      required.rateLimited ||
      parallel.rateLimited ||
      vision.rateLimited
  );

  return {
    reasoningSupport: reasoning.value,
    reasoningSupportDetail: reasoning.detail,
    structuredOutput: structured.value,
    structuredOutputDetail: structured.detail,
    toolChoiceRequired: required.value,
    toolChoiceRequiredDetail: required.detail,
    parallelToolCalls: parallel.value,
    parallelToolCallsDetail: parallel.detail,
    visionSupport: vision.value,
    visionSupportDetail: vision.detail,
    // Rate-limited capability runs stay retryable; anything else is a
    // completed run even when individual probes were inconclusive.
    capsChecked: !rateLimited,
    rateLimited
  };
}

app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    now: new Date().toISOString(),
    apiKeyConfigured: Boolean(getApiKey())
  });
});

app.get("/api/models-with-metadata", async (req, res) => {
  const forceRefresh = req.query.refresh === "1";

  try {
    const payload = await loadModelsWithMetadata({ forceRefresh });
    res.json(payload);
  } catch (error) {
    res.status(500).json({
      error: "Failed to load models with metadata",
      message: error.message
    });
  }
});

app.post("/api/reset-all-cache", (_req, res) => {
  try {
    clearAllCachedData();
    res.json({ success: true });
  } catch (err) {
    console.error("Failed to reset all cache:", err);
    res.status(500).json({ error: err.message });
  }
});

// scope semantics:
//   "all"  (default) — drop the whole entry.
//   "base" — drop base-probe fields but keep completed capability results and
//            deep-probed deployed-context values, so a base re-test does not
//            wipe expensive probe data.
//   "caps" — drop capability fields only (used by forced capability re-runs).
app.post("/api/reset-cache", express.json(), (req, res) => {
  const { models, scope = "all" } = req.body;
  if (!Array.isArray(models)) return res.status(400).json({ error: "models array required" });
  if (!["all", "base", "caps"].includes(scope)) {
    return res.status(400).json({ error: "scope must be one of all|base|caps" });
  }

  try {
    const cacheFile = path.join(__dirname, "model_limits_cache.json");
    let testCache = {};
    if (fs.existsSync(cacheFile)) {
      testCache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    }

    let modified = false;
    for (const modelId of models) {
      const entry = testCache[modelId];
      if (!entry) {
        continue;
      }

      if (
        scope === "base" &&
        isCurrentProbeCacheEntry(entry) &&
        (entry.capsChecked || entry.deployedContextLength)
      ) {
        testCache[modelId] = {
          probeSchemaVersion: entry.probeSchemaVersion,
          probeConfig: entry.probeConfig,
          modelId,
          deployedContextLength: entry.deployedContextLength ?? "",
          deployedContextDetail: entry.deployedContextDetail || "",
          ...buildCapsFields(null, entry)
        };
      } else if (scope === "caps" && isCurrentProbeCacheEntry(entry)) {
        testCache[modelId] = {
          ...entry,
          ...buildCapsFields(null, null)
        };
      } else {
        delete testCache[modelId];
      }
      modified = true;
    }

    if (modified) {
      fs.writeFileSync(cacheFile, JSON.stringify(testCache, null, 2), "utf8");
      invalidateCachedPayload();
    }
    res.json({ success: true });
  } catch (err) {
    console.error("Failed to reset cache:", err);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/test-model", async (req, res) => {
  const modelId = req.query.model;
  if (!modelId) return res.status(400).json({ error: "Missing model parameter" });
  const includeCaps = req.query.caps === "1";

  const url = `${API_BASE_URL}/chat/completions`;
  const headers = getRequestHeaders();
  const spec = getModelSpec(modelId) || {};
  const previousEntry = readProbeCacheEntry(modelId);

  // Capability-only fast path: a current cache entry already proves the model
  // accepts chat completions, so spend the request budget on the capability
  // probes alone and merge the result into the existing entry.
  if (includeCaps && previousEntry && previousEntry.isAvailable === true && !previousEntry.rateLimited) {
    try {
      const caps = await probeCapabilities(url, headers, modelId, spec, previousEntry.reasoningExposure || "");
      const { probeSchemaVersion, probeConfig, ...baseFields } = previousEntry;
      const merged = withProbeCacheMetadata({
        ...baseFields,
        ...buildCapsFields(caps, previousEntry),
        rateLimited: caps.rateLimited,
        testedAt: new Date().toLocaleString()
      });
      persistTestResult(modelId, merged);
      return res.json(merged);
    } catch (error) {
      return res.status(500).json({ error: "Capability probe failed", message: error.message });
    }
  }

  let latencyMs = -1;
  let isAvailable = false;
  let contextLength = typeof spec.contextLength === "number" ? spec.contextLength : null;
  let deployedContextLength = null;
  let maxOutputTokens = typeof spec.maxOutputTokens === "number" ? spec.maxOutputTokens : null;
  let toolSupport = "";
  let toolSupportChecked = false;
  let toolSupportReason = "";
  let toolSupportSummary = "";
  let rateLimited = false;
  let availabilityStatus = "";
  let availabilitySummary = "";
  let reasoningExposure = "";
  let maxOutputTokensSource = typeof spec.maxOutputTokens === "number" ? "model_card" : "unknown";
  let maxOutputTokensStatus = typeof spec.maxOutputTokens === "number" ? "model_card" : "unknown";
  let maxOutputTokensSummary = "";
  let caps = null;
  let unavailableLabel = "Inactive";

  try {
    // 1. Test Latency & Availability
    const availabilityProbeResult = await probeAvailability(url, headers, modelId);
    if (availabilityProbeResult.deployedContextHint) {
      deployedContextLength = availabilityProbeResult.deployedContextHint;
    }

    isAvailable = availabilityProbeResult.isAvailable;
    latencyMs = availabilityProbeResult.latencyMs;
    rateLimited = availabilityProbeResult.rateLimited;
    availabilityStatus = availabilityProbeResult.status;
    availabilitySummary = availabilityProbeResult.summary;
    reasoningExposure = availabilityProbeResult.reasoningExposure;

    if (rateLimited) {
      const rateLimitedResult = {
        ...buildRateLimitedResult(modelId, { latencyMs, isAvailable }),
        ...buildCapsFields(null, previousEntry)
      };
      if (previousEntry && previousEntry.deployedContextLength) {
        rateLimitedResult.deployedContextLength = previousEntry.deployedContextLength;
        rateLimitedResult.deployedContextDetail = previousEntry.deployedContextDetail || "";
      }
      persistTestResult(modelId, rateLimitedResult);
      return res.json(rateLimitedResult);
    }

    if (!isAvailable) {
      unavailableLabel = availabilityStatus === "unavailable" ? "Inactive" : "Error";
      if (availabilityStatus !== "unavailable") {
        console.warn(
          `Availability probe ${availabilityStatus} for ${modelId}: ${summarizeErrorText(availabilitySummary)}`
        );
      }
    }

    // 2. Deployed-limits probe. Runs independently from normal availability
    // success unless the failure is clearly terminal for this credential or
    // model. It always runs when the deployed context is still unknown — the
    // validation error it triggers is the only machine-readable source of the
    // deployed context window on the hosted endpoint.
    const terminalAvailabilityFailure = availabilityStatus === "unavailable" || availabilityStatus === "auth_error";
    if (!terminalAvailabilityFailure && (typeof maxOutputTokens !== "number" || !deployedContextLength)) {
      const limitsResult = await probeDeployedLimits(url, headers, modelId);
      rateLimited = limitsResult.rateLimited;
      maxOutputTokensSummary = limitsResult.summary;
      if (limitsResult.deployedContextLength) {
        deployedContextLength = limitsResult.deployedContextLength;
      }

      // Card-stated max output keeps priority for the visible value; the
      // probe classification only fills the gap when the card is silent.
      if (typeof maxOutputTokens !== "number") {
        maxOutputTokensStatus = limitsResult.status;
        maxOutputTokensSource = "probe";
        if (limitsResult.status === "deployed_context" || limitsResult.status === "no_limit_reported") {
          // Hosted models bound completion length by (deployed context -
          // input tokens); there is no separate completion cap to report.
          maxOutputTokens = "Context-bound";
        } else if (limitsResult.status === "rate_limited") {
          maxOutputTokens = "Rate Limited";
        }
      }
    }

    // 3. Tool/function-calling support is only meaningful after the model
    // accepted a chat completion request. Timeout/inconclusive rows remain
    // retryable.
    if (isAvailable && !rateLimited) {
      const toolProbeResult = await probeToolSupport(url, headers, modelId);
      rateLimited = toolProbeResult.rateLimited;
      toolSupport = toolProbeResult.toolSupport;
      toolSupportChecked = toolProbeResult.toolSupportChecked;
      toolSupportReason = toolProbeResult.toolSupportReason;
      toolSupportSummary = toolProbeResult.toolSupportSummary;
    }

    // 4. Capability probes (opt-in via ?caps=1).
    if (includeCaps && isAvailable && !rateLimited) {
      caps = await probeCapabilities(url, headers, modelId, spec, reasoningExposure);
      rateLimited = caps.rateLimited;
    }

  } catch (error) {
    // Even on error, save the result so it's not lost on reload
    if (!deployedContextLength && previousEntry && previousEntry.deployedContextLength) {
      deployedContextLength = previousEntry.deployedContextLength;
    }
    const errResult = withProbeCacheMetadata({
      modelId,
      latencyMs: -1,
      isAvailable: false,
      rateLimited: false,
      availabilityStatus: "request_error",
      availabilitySummary: summarizeErrorText(error.message),
      contextLength: contextLength || "Unknown",
      deployedContextLength: deployedContextLength || "",
      deployedContextDetail: (previousEntry && previousEntry.deployedContextDetail) || "",
      maxOutputTokens: maxOutputTokens || "Unknown",
      maxOutputTokensSource,
      maxOutputTokensStatus,
      maxOutputTokensSummary,
      reasoningExposure,
      toolSupport: "",
      toolSupportChecked: false,
      toolSupportReason: "request_error",
      toolSupportSummary: summarizeErrorText(error.message),
      ...buildCapsFields(caps, previousEntry),
      testedAt: new Date().toLocaleString()
    });
    persistTestResult(modelId, errResult);
    return res.json(errResult);
  }

  let fallbackLabel = "Unknown";
  if (!isAvailable && availabilityStatus === "unavailable") {
    fallbackLabel = unavailableLabel;
  } else if (!isAvailable && availabilityStatus === "auth_error") {
    fallbackLabel = "Error";
  }

  // A base re-test that could not re-learn the deployed context must not wipe
  // a value previously established (e.g. by the deep context probe).
  let deployedContextDetail = "";
  if (!deployedContextLength && previousEntry && previousEntry.deployedContextLength) {
    deployedContextLength = previousEntry.deployedContextLength;
    deployedContextDetail = previousEntry.deployedContextDetail || "";
  }

  const result = withProbeCacheMetadata({
    modelId,
    latencyMs,
    isAvailable,
    rateLimited,
    availabilityStatus,
    availabilitySummary,
    reasoningExposure,
    contextLength: contextLength || fallbackLabel,
    deployedContextLength: deployedContextLength || "",
    deployedContextDetail,
    maxOutputTokens: maxOutputTokens || fallbackLabel,
    maxOutputTokensSource,
    maxOutputTokensStatus,
    maxOutputTokensSummary,
    toolSupport,
    toolSupportChecked,
    toolSupportReason,
    toolSupportSummary,
    ...buildCapsFields(caps, previousEntry),
    testedAt: new Date().toLocaleString()
  });

  persistTestResult(modelId, result);

  res.json(result);
});

// Deep context probe for one already-tested model whose deployed context is
// still blank. See probeDeployedContextBinary for the decision flow. The
// response is the merged cache entry plus non-persisted deepProbeOutcome /
// deepProbeDetail fields describing what the run concluded.
app.get("/api/deep-context-probe", async (req, res) => {
  const modelId = req.query.model;
  const force = req.query.force === "1";
  if (!modelId) return res.status(400).json({ error: "Missing model parameter" });

  const previousEntry = readProbeCacheEntry(modelId);
  if (!previousEntry || previousEntry.isAvailable !== true) {
    return res.status(409).json({
      error: "Model needs a successful base test before the deep context probe"
    });
  }
  // Established numeric values are only re-derived on an explicit force —
  // this probe can cost dozens of paced requests per model.
  if (!force && typeof previousEntry.deployedContextLength === "number") {
    return res.json({
      ...previousEntry,
      deepProbeOutcome: "already_known",
      deepProbeDetail: "deployed context already established"
    });
  }

  const url = `${API_BASE_URL}/chat/completions`;
  const headers = getRequestHeaders();

  try {
    const spec = getModelSpec(modelId) || {};
    const probeResult = await probeDeployedContextBinary(
      url,
      headers,
      modelId,
      typeof spec.contextLength === "number" ? spec.contextLength : null
    );
    const { probeSchemaVersion, probeConfig, ...baseFields } = previousEntry;
    const retryableOutcomes = new Set([
      "timeout",
      "backend_error",
      "rate_limited",
      "request_error",
      "attempt_cap",
      "unavailable",
      "auth_error"
    ]);

    if (retryableOutcomes.has(probeResult.outcome)) {
      // Nothing conclusive — leave the cached entry untouched so the row
      // stays eligible for another run.
      return res.json({
        ...previousEntry,
        rateLimited: probeResult.outcome === "rate_limited" ? true : previousEntry.rateLimited,
        deepProbeOutcome: probeResult.outcome,
        deepProbeDetail: probeResult.detail
      });
    }

    const merged = withProbeCacheMetadata({
      ...baseFields,
      testedAt: new Date().toLocaleString()
    });

    if (probeResult.outcome === "untestable") {
      merged.deployedContextLength = "Untestable";
      merged.deployedContextDetail = probeResult.detail;
    } else if (probeResult.outcome === "input_bound") {
      // Verified lower bound only — the deployment accepted our largest input.
      merged.deployedContextLength = `≥${Math.round(probeResult.boundTokens / 1024)}K`;
      merged.deployedContextDetail = probeResult.detail;
      if (typeof merged.maxOutputTokens !== "number") {
        merged.maxOutputTokens = "Context-bound";
        merged.maxOutputTokensStatus = "deployed_context";
        merged.maxOutputTokensSource = "deep_probe";
      }
    } else if (probeResult.outcome === "output_cap") {
      // The boundary is a completion cap, not the context window.
      merged.maxOutputTokens = probeResult.maxOutputCap;
      merged.maxOutputTokensSource = "deep_probe";
      merged.maxOutputTokensStatus = "output_cap";
      merged.deployedContextLength = "Untestable";
      merged.deployedContextDetail = probeResult.detail;
    } else {
      // deployed_context / deployed_context_binary
      merged.deployedContextLength = probeResult.deployedContextLength;
      merged.deployedContextDetail = probeResult.detail;
      if (typeof merged.maxOutputTokens !== "number") {
        merged.maxOutputTokens = "Context-bound";
        merged.maxOutputTokensStatus = "deployed_context";
        merged.maxOutputTokensSource = "deep_probe";
      }
    }

    persistTestResult(modelId, merged);
    return res.json({
      ...merged,
      deepProbeOutcome: probeResult.outcome,
      deepProbeDetail: `${probeResult.detail} (${probeResult.attemptsUsed} requests)`
    });
  } catch (error) {
    return res.status(500).json({ error: "Deep context probe failed", message: error.message });
  }
});

let populateState = createIdlePopulateState();

function createIdlePopulateState() {
  return {
    status: "idle", // idle | running | done | failed
    total: 0,
    completed: 0,
    contextHits: 0,
    failed: 0,
    skipped404: 0,
    startedAt: null,
    finishedAt: null,
    error: null,
    currentLabel: ""
  };
}

async function runPopulate() {
  // Drop any cached version so changes to the file take effect on subsequent runs.
  delete require.cache[require.resolve("./populate_specs.js")];
  const mod = require("./populate_specs.js");

  const endpoints = await mod.listEndpoints();
  populateState.total = endpoints.length;

  const concurrency = Math.max(1, Number(process.env.POPULATE_CONCURRENCY || 6));
  const items = endpoints.slice();
  let cursor = 0;
  const specs = {};

  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      const ep = items[i];
      const tag = `${ep.publisher || "?"}/${ep.displayName || ep.name}`;
      populateState.currentLabel = tag;
      try {
        const detail = await mod.fetchEndpointDetail(ep.name);
        const art = (detail && detail.artifact) || {};
        const publisher = art.publisher || "unknown";
        const displayName = art.displayName || ep.displayName || ep.name;
        const apiId = `${publisher}/${displayName}`;
        const entry = mod.buildSpecEntry(detail, ep);
        specs[apiId] = entry;
        if (entry.contextLength) populateState.contextHits += 1;
      } catch (e) {
        if (/HTTP\s+404/.test(e.message)) {
          populateState.skipped404 += 1;
        } else {
          populateState.failed += 1;
          console.warn(`populate-specs: ${tag} failed: ${e.message.slice(0, 160)}`);
        }
      } finally {
        populateState.completed += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));

  const sortedKeys = Object.keys(specs).sort();
  const sorted = {};
  for (const k of sortedKeys) sorted[k] = specs[k];
  fs.writeFileSync(MODEL_SPECS_FILE, JSON.stringify(sorted, null, 2) + "\n", "utf8");

  // Force the in-memory specs + payload caches to drop so the next list request reloads.
  modelSpecsCache = null;
  invalidateCachedPayload();
}

app.post("/api/populate-specs", (_req, res) => {
  if (populateState.status === "running") {
    return res.status(202).json({ ...populateState, message: "already running" });
  }

  populateState = createIdlePopulateState();
  populateState.status = "running";
  populateState.startedAt = new Date().toISOString();

  runPopulate()
    .then(() => {
      populateState.status = "done";
      populateState.finishedAt = new Date().toISOString();
      populateState.currentLabel = "";
    })
    .catch((err) => {
      console.error("populate-specs failed:", err);
      populateState.status = "failed";
      populateState.error = err.message || String(err);
      populateState.finishedAt = new Date().toISOString();
      populateState.currentLabel = "";
    });

  res.status(202).json(populateState);
});

app.get("/api/populate-specs/status", (_req, res) => {
  res.json(populateState);
});

app.get("/api/specs-meta", (_req, res) => {
  // Lightweight check used by the front-end to decide whether to auto-populate.
  let exists = false;
  let entries = 0;
  let withContext = 0;
  let lastFetchedAt = null;
  try {
    const specs = loadModelSpecs() || {};
    exists = fs.existsSync(MODEL_SPECS_FILE);
    for (const [, value] of Object.entries(specs)) {
      if (!value || typeof value !== "object") continue;
      entries += 1;
      if (typeof value.contextLength === "number") withContext += 1;
      if (typeof value._fetchedAt === "string" && (!lastFetchedAt || value._fetchedAt > lastFetchedAt)) {
        lastFetchedAt = value._fetchedAt;
      }
    }
  } catch (e) {
    // ignore — frontend interprets as "no specs"
  }
  res.json({ exists, entries, withContext, lastFetchedAt });
});

// Only bind the port / open a browser when run directly (`node …` / `npm
// start`). Requiring this file as a module (e.g. from a test) gets the
// exported helpers below without the server side effects.
if (require.main === module) {
  app.listen(PORT, () => {
    const appUrl = `http://localhost:${PORT}`;
    console.log(`nvidia-model-info server started at ${appUrl}`);
    if (getApiKey()) {
      console.log(`Using API key from environment variable ${API_KEY_ENV_NAME}`);
    } else {
      console.warn(
        `WARNING: environment variable ${API_KEY_ENV_NAME} is not set.\n` +
        `The dashboard will load model metadata, but every Live Ping / Test Displayed Models\n` +
        `request will return 401 from NVIDIA because /v1/chat/completions requires auth.\n` +
        `Set it before launching to enable live probing:\n` +
        `  export ${API_KEY_ENV_NAME}="your_nvidia_api_key"  &&  ./start.sh`
      );
    }
    launchBrowser(appUrl);
  });
}

module.exports = {
  postProbeRequest,
  consumeChatStream,
  applyStreamDelta,
  buildAggregatedBody,
  DEPLOYED_CONTEXT_PATTERNS,
  PROBE_INPUT_TOKEN_PATTERNS,
  extractFirstMatchingNumber,
  getReasoningExposure,
  extractJsonObject
};
