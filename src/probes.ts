// The live tests. Each request is recorded with its outcome, so a success rate can always be
// traced back to single requests. An inconclusive test records no measured value.
import zlib from "node:zlib";
import type { Probe, Store } from "./db.ts";
import { contextFromError, outputLimitFromError, saysToolsUnsupported, shorten } from "./errors.ts";
import type { ChatMessage, ChatRequest, ChatResult, NimClient, ToolCall } from "./nim.ts";

export interface Tester {
  client: NimClient;
  store: Store;
}

interface Judgement {
  outcome: string;
  detail: string;
}

type Args = Record<string, unknown>;

const ANSWER_TOKENS = 8192;
const user = (content: string): ChatMessage => ({ role: "user", content });

function tokensPerSecond(r: ChatResult): number | null {
  if (r.outcome !== "ok" || r.ttftMs === null || r.completionTokens === null || r.completionTokens < 20) return null;
  const ms = r.totalMs - r.ttftMs;
  // An answer that arrives in one piece says nothing about speed.
  return ms < 200 ? null : Math.round((r.completionTokens / ms) * 10_000) / 10;
}

function record({ store }: Tester, modelId: string, suite: Probe["suite"], task: string, r: ChatResult, judged?: Judgement): void {
  store.addProbe({
    modelId, suite, task, at: new Date().toISOString(),
    outcome: judged?.outcome ?? r.outcome,
    httpStatus: r.httpStatus,
    ttftMs: r.ttftMs,
    totalMs: r.totalMs,
    tokensPerSecond: tokensPerSecond(r),
    detail: shorten(judged?.detail || r.error)
  });
}

const measured = ({ store }: Tester, modelId: string, field: string, value: unknown, detail: string): void =>
  store.measure({ modelId, field, value, detail: shorten(detail), measuredAt: new Date().toISOString() });

// ---------- Heartbeat ----------

export async function heartbeat(t: Tester, modelId: string, suite: "heartbeat" | "quick" = "heartbeat"): Promise<string> {
  const request: ChatRequest = {
    model: modelId,
    messages: [user("Count from 1 to 50. Write only the numbers, separated by spaces.")],
    max_tokens: 512,
    stream_options: { include_usage: true }
  };
  let r = await t.client.chat(request);
  // A refused option of ours is not an outage. Ask again without it.
  if (r.outcome === "request_error") {
    if (/stream_options/i.test(r.error)) delete request.stream_options;
    else if (/max_tokens/i.test(r.error)) delete request.max_tokens;
    else {
      record(t, modelId, suite, "count", r);
      return r.outcome;
    }
    r = await t.client.chat(request);
  }
  record(t, modelId, suite, "count", r);
  if (r.reasoning || /<think>/i.test(r.content)) measured(t, modelId, "reasoning", "on by default", "the default answer contains reasoning");
  return r.outcome;
}

export async function embeddingHeartbeat(t: Tester, modelId: string, suite: "heartbeat" | "quick" = "heartbeat"): Promise<string> {
  const r = await t.client.embed(modelId, "The quick brown fox jumps over the lazy dog.");
  record(t, modelId, suite, "embed", r);
  return r.outcome;
}

/**
 * For a model that is not called with messages: asks its own address, with an empty request, whether
 * it is there and takes our key. This proves nothing about the answers of the model.
 */
export async function addressTest(t: Tester, modelId: string, endpoint: { url: string; method: string }): Promise<string> {
  const r = await t.client.probe(endpoint.url, endpoint.method);
  const detail = r.outcome === "ok" && r.httpStatus !== null && r.httpStatus >= 400
    ? `the address is there and took our key; it answered ${r.httpStatus} because the request was empty`
    : r.error;
  record(t, modelId, "address", "address", { ...r, error: detail });
  return r.outcome;
}

// ---------- Tool calling ----------

const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } }
});

const TOOLS = [
  tool("get_weather", "Current weather in one city.", {
    city: { type: "string" }, unit: { type: "string", enum: ["celsius", "fahrenheit"] }
  }, ["city"]),
  tool("create_event", "Adds an event to the calendar.", {
    title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, duration_minutes: { type: "integer" }
  }, ["title", "date", "duration_minutes"]),
  tool("search_files", "Finds files by their text.", { query: { type: "string" }, folder: { type: "string" } }, ["query"]),
  tool("lookup_order", "Status and tracking number of an order.", { order_id: { type: "string" } }, ["order_id"]),
  tool("get_shipment", "Where a parcel is and when it arrives.", { tracking_number: { type: "string" } }, ["tracking_number"])
];

function parseArgs(call: ToolCall): Args | null {
  try {
    const value = JSON.parse(call.function.arguments || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const bad = (outcome: string, detail: string): Judgement => ({ outcome, detail });
const GOOD: Judgement = { outcome: "ok", detail: "" };

/** Common part of all checks: transport problems, cut-off answers and calls written as plain text. */
function judge(r: ChatResult, check: (calls: ToolCall[]) => Judgement): Judgement {
  if (r.outcome !== "ok") return bad(r.outcome, r.error);
  const verdict = check(r.toolCalls);
  if (verdict.outcome === "ok") return verdict;
  if (r.finishReason === "length") return bad("truncated", "the answer reached our token limit");
  if (verdict.outcome === "no_call" && TOOLS.some((x) => r.content.includes(`"${x.function.name}"`) || r.content.includes(`=${x.function.name}`))) {
    return bad("text_call", `the call was written as text: ${r.content}`);
  }
  return verdict;
}

function oneCall(name: string, check: (args: Args) => boolean): (calls: ToolCall[]) => Judgement {
  return (calls) => {
    if (calls.length === 0) return bad("no_call", "answered without calling a tool");
    if (calls.length > 1) return bad("needless_call", `made ${calls.length} calls, one was needed`);
    const [call] = calls;
    if (call.function.name !== name) return bad("wrong_tool", `called ${call.function.name || "a tool without a name"}`);
    const args = parseArgs(call);
    return args && check(args) ? GOOD : bad("bad_arguments", call.function.arguments);
  };
}

/** Models like typographic hyphens and spaces in dates. They mean the same. */
const plain = (text: string): string => text.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u00a0\u2009\u202f]/g, " ");
const says = (value: unknown, text: string): boolean => typeof value === "string" && value.toLowerCase().includes(text);

export const SINGLE_TASKS = [
  {
    name: "single_tool", repeats: 5,
    prompt: "What is the weather in Calgary right now, in celsius?",
    check: oneCall("get_weather", (a) => says(a.city, "calgary") && (a.unit === undefined || a.unit === "celsius"))
  },
  {
    name: "pick_tool", repeats: 5,
    prompt: 'Put a 45 minute "Design review" in my calendar for March 14, 2027.',
    check: oneCall("create_event", (a) => says(a.title, "design review") && a.date === "2027-03-14" && a.duration_minutes === 45)
  }
] as const;

const NO_TOOL = { name: "no_tool", repeats: 3, prompt: "What is 17 + 25? Answer with the number only." };
const MULTI_STEP = { name: "multi_step", repeats: 3 };

/** Tasks that count as "tool-call success". Multi-step work is reported on its own. */
export const TOOL_TASKS: ReadonlySet<string> = new Set([...SINGLE_TASKS.map((x) => x.name), NO_TOOL.name]);

const ask = (t: Tester, modelId: string, messages: ChatMessage[], extra: Args = {}) =>
  t.client.chat({ model: modelId, messages, tools: TOOLS, max_tokens: ANSWER_TOKENS, ...extra });

const TOOL_RESULTS: Record<string, { check: (a: Args) => boolean; result: Args }> = {
  lookup_order: {
    check: (a) => says(a.order_id, "a-1042"),
    result: { order_id: "A-1042", status: "shipped", tracking_number: "TRK-88315" }
  },
  get_shipment: {
    check: (a) => says(a.tracking_number, "trk-88315"),
    result: { tracking_number: "TRK-88315", estimated_delivery: "2027-02-19" }
  }
};

/** Order number → tracking number → delivery date. The second call needs the result of the first. */
async function multiStep(t: Tester, modelId: string): Promise<{ last: ChatResult; judged: Judgement }> {
  const messages: ChatMessage[] = [user("On which date will my order A-1042 arrive?")];
  const used = new Set<string>();
  let keepReasoning = false;
  for (let step = 0; step < 6; step += 1) {
    let r = await ask(t, modelId, messages);
    if (r.outcome === "request_error" && !keepReasoning && /reasoning_content/i.test(r.error)) {
      // Some backends want their own reasoning back in the history, others refuse the field.
      keepReasoning = true;
      for (const m of messages) if (m.tool_calls) m.reasoning_content ??= "";
      r = await ask(t, modelId, messages);
    }
    if (r.outcome !== "ok") return { last: r, judged: bad(r.outcome, r.error) };
    if (r.toolCalls.length === 0) {
      const judged = judge(r, () => {
        if (used.size < 2) return bad("no_call", `gave up after ${used.size} of 2 lookups`);
        return /2027-02-19|\b19(th)?\b[^.]{0,12}\bfeb|\bfeb[a-z]*\.?\s+19\b|2\/19\/2027|19\/0?2\/2027/i.test(plain(r.content))
          ? GOOD
          : bad("wrong_answer", r.content);
      });
      return { last: r, judged };
    }
    const calls = r.toolCalls.map((call, i) => ({ ...call, id: call.id || `call_${step}_${i}` }));
    messages.push({ role: "assistant", content: r.content || null, tool_calls: calls, ...(keepReasoning ? { reasoning_content: r.reasoning } : {}) });
    for (const call of calls) {
      const known = TOOL_RESULTS[call.function.name];
      const args = parseArgs(call);
      if (!known) return { last: r, judged: bad("wrong_tool", `called ${call.function.name}`) };
      if (!args || !known.check(args)) return { last: r, judged: bad("bad_arguments", call.function.arguments) };
      used.add(call.function.name);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(known.result) });
    }
  }
  const last: ChatResult = {
    outcome: "ok", httpStatus: 200, ttftMs: null, totalMs: 0, content: "", reasoning: "", toolCalls: [],
    finishReason: null, promptTokens: null, completionTokens: null, error: ""
  };
  return { last, judged: bad("loop", "still calling tools after 6 steps") };
}

/** For a person who wants to know now: does it answer, and does it call a tool correctly? */
export async function quickTest(t: Tester, modelId: string, { embedding, tools }: { embedding: boolean; tools: boolean }): Promise<string> {
  const outcome = await (embedding ? embeddingHeartbeat : heartbeat)(t, modelId, "quick");
  if (outcome !== "ok" || !tools) return outcome;
  const [task] = SINGLE_TASKS;
  const r = await ask(t, modelId, [user(task.prompt)]);
  const judged = judge(r, task.check);
  record(t, modelId, "quick", task.name, r, judged);
  if (r.toolCalls.length > 0) measured(t, modelId, "tools", true, "returned a tool call");
  return `ok, tool call: ${judged.outcome}`;
}

export async function agentSuite(t: Tester, modelId: string): Promise<string> {
  let ok = 0;
  let judgedCount = 0;
  let failedInRow = 0;
  let calledOnce = false;
  let unsupported = "";
  const note = (task: string, r: ChatResult, judged: Judgement) => {
    record(t, modelId, "agent", task, r, judged);
    failedInRow = r.outcome === "ok" ? 0 : failedInRow + 1;
    if (r.outcome === "ok" && judged.outcome !== "truncated") judgedCount += 1;
    if (judged.outcome === "ok") ok += 1;
    if (r.toolCalls.length > 0) calledOnce = true;
    if (r.outcome === "request_error" && saysToolsUnsupported(r.error)) unsupported = r.error;
  };
  const stop = () => unsupported !== "" || failedInRow >= 3;

  for (const task of SINGLE_TASKS) {
    for (let i = 0; i < task.repeats && !stop(); i += 1) {
      const r = await ask(t, modelId, [user(task.prompt)]);
      note(task.name, r, judge(r, task.check));
    }
  }
  const oneShotAnswers = judgedCount;
  for (let i = 0; i < NO_TOOL.repeats && !stop(); i += 1) {
    const r = await ask(t, modelId, [user(NO_TOOL.prompt)]);
    note(NO_TOOL.name, r, judge(r, (calls) =>
      calls.length > 0 ? bad("needless_call", `called ${calls[0].function.name} for a sum`)
        : /\b42\b/.test(r.content) ? GOOD : bad("wrong_answer", r.content)));
  }
  for (let i = 0; i < MULTI_STEP.repeats && !stop(); i += 1) {
    const { last, judged } = await multiStep(t, modelId);
    note(MULTI_STEP.name, last, judged);
  }

  if (calledOnce) measured(t, modelId, "tools", true, "returned a tool call");
  else if (unsupported) measured(t, modelId, "tools", false, unsupported);
  else if (oneShotAnswers >= 5) measured(t, modelId, "tools", false, `no tool call in ${oneShotAnswers} answers`);
  return `${ok} of ${judgedCount} answered tasks correct${stop() ? ", stopped early" : ""}`;
}

// ---------- Capabilities ----------

function redPng(): string {
  const size = 64;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([220, 20, 20]))]);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(Array(size).fill(row)))),
    chunk("IEND", Buffer.alloc(0))
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const REPORT_SCHEMA = {
  type: "object",
  properties: { city: { type: "string" }, population: { type: "integer" }, coastal: { type: "boolean" } },
  required: ["city", "population", "coastal"],
  additionalProperties: false
};

function fitsReport(text: string): boolean {
  try {
    const v = JSON.parse(text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim());
    return Object.keys(v).length === 3 && typeof v.city === "string" && Number.isInteger(v.population) && typeof v.coastal === "boolean";
  } catch {
    return false;
  }
}

/** What the capabilities test reports when it learned nothing. */
export const INCONCLUSIVE = "nothing conclusive";

export async function capabilitySuite(t: Tester, modelId: string, { images, tools }: { images: boolean; tools: boolean }): Promise<string> {
  const done: string[] = [];
  const say = (field: string, value: unknown, detail: string) => {
    measured(t, modelId, field, value, detail);
    done.push(`${field}: ${value === true ? "yes" : value === false ? "no" : value}`);
  };
  const plain = (task: string, messages: ChatMessage[], extra: Args) =>
    t.client.chat({ model: modelId, messages, max_tokens: ANSWER_TOKENS, ...extra }).then((r) => {
      record(t, modelId, "capability", task, r);
      return r;
    });
  /** A clear refusal of the feature is an answer. An outage is not. */
  const refused = (r: ChatResult) => r.outcome === "request_error";

  // The prompt does not mention JSON, so only a working schema produces it.
  const s = await plain("structured_output", [user("Tell me about Vancouver: its population and whether it lies on a coast.")], {
    response_format: { type: "json_schema", json_schema: { name: "report", strict: true, schema: REPORT_SCHEMA } }
  });
  if (s.outcome === "ok" && s.finishReason !== "length") say("structuredOutput", fitsReport(s.content), fitsReport(s.content) ? "the answer fits the schema" : s.content);
  else if (refused(s)) say("structuredOutput", false, s.error);

  if (tools) {
    let both = 0;
    let answers = 0;
    for (let i = 0; i < 3; i += 1) {
      const r = await ask(t, modelId, [user("Compare the weather in Calgary and in Tokyo right now. Look both up at the same time.")]);
      record(t, modelId, "capability", "parallel_tools", r);
      if (r.outcome !== "ok" || r.finishReason === "length") continue;
      answers += 1;
      const cities = r.toolCalls.filter((c) => c.function.name === "get_weather").map((c) => String(parseArgs(c)?.city ?? "").toLowerCase());
      if (["calgary", "tokyo"].every((city) => cities.some((c) => c.includes(city)))) both += 1;
    }
    if (answers >= 2) say("parallelTools", both * 2 > answers, `${both} of ${answers} answers called both tools at once`);

    const r = await ask(t, modelId, [user("Hello! How are you?")], { tool_choice: "required" });
    record(t, modelId, "capability", "required_tool", r);
    if (r.outcome === "ok" && r.finishReason !== "length") say("requiredTool", r.toolCalls.length > 0, r.toolCalls.length > 0 ? "a call was made when required" : "answered without the required call");
    else if (refused(r)) say("requiredTool", false, r.error);
  }

  if (images) {
    const r = await plain("vision", [{
      role: "user",
      content: [{ type: "text", text: "Which color fills this picture? Answer with one word." }, { type: "image_url", image_url: { url: redPng() } }]
    }], {});
    if (r.outcome === "ok" && r.finishReason !== "length") say("vision", /\bred\b/i.test(r.content), `answered: ${r.content}`);
    else if (refused(r)) say("vision", false, r.error);
  }

  const known = t.store.measurements(modelId).find((m) => m.field === "reasoning");
  // Every heartbeat renews "on by default". An old value means that reasoning no longer appears.
  if (known?.value !== "on by default" || Date.now() - Date.parse(known.measuredAt) > 86_400_000) {
    const thinks = (r: ChatResult) => r.outcome === "ok" && (r.reasoning !== "" || /<think>/i.test(r.content));
    const puzzle = [user("A bat and a ball cost $1.10 together. The bat costs $1 more than the ball. What does the ball cost?")];
    let answered = 0;
    for (const [value, extra] of [
      ["on by default", {}],
      ["can be switched on", { chat_template_kwargs: { thinking: true, enable_thinking: true } }],
      ["can be switched on", { reasoning_effort: "high" }]
    ] as const) {
      const r = await plain("reasoning", puzzle, extra);
      if (r.outcome === "ok" || refused(r)) answered += 1;
      if (thinks(r)) {
        say("reasoning", value, `reasoning appeared with ${JSON.stringify(extra)}`);
        answered = 0;
        break;
      }
    }
    if (answered === 3) say("reasoning", "not seen", "no reasoning in three different requests");
  }
  return done.join(", ") || INCONCLUSIVE;
}

// ---------- Deployed context window ----------

const HUGE = 99_999_999;
const MAX_REQUESTS = 36;
const MAX_INPUT_TOKENS = 1_200_000;

/**
 * The API does not publish the deployed window. An impossible max_tokens is refused before any
 * work is done, and the refusal usually names the limit. If it does not, the limit is searched for.
 * Backends that accept the value silently are asked with a prompt longer than the claimed window.
 */
export async function contextSuite(t: Tester, modelId: string, { claimed, sendLongInput }: { claimed: number | null; sendLongInput: boolean }): Promise<string> {
  let used = 0;
  const send = async (maxTokens: number, prompt: string, extra: Args = {}) => {
    used += 1;
    const r = await t.client.chat({ model: modelId, messages: [user(prompt)], max_tokens: maxTokens, ...extra }, { idleTimeoutMs: 120_000 });
    record(t, modelId, "context", maxTokens === HUGE ? "huge_output" : prompt.length > 10_000 ? "long_input" : "search", r);
    return r;
  };
  const found = (value: number, how: string) => {
    measured(t, modelId, "context", value, how);
    t.store.forget(modelId, "contextAtLeast");
    return `context: ${value} tokens`;
  };

  const longInput = async (): Promise<string> => {
    let size = Math.min(MAX_INPUT_TOKENS, Math.round((claimed ?? MAX_INPUT_TOKENS) * 1.15));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prompt = `Reply with OK.${" ok".repeat(size)}`;
      let r = await send(16, prompt, { stream_options: { include_usage: true } });
      if (r.outcome === "request_error" && /stream_options/i.test(r.error)) r = await send(16, prompt);
      const limit = contextFromError(r.error);
      if (r.outcome !== "ok" && limit) return found(limit, `a long input was refused: ${r.error}`);
      if (r.outcome === "ok") {
        const accepted = r.promptTokens ?? null;
        if (accepted === null) return "a long input was accepted, but its size was not reported";
        measured(t, modelId, "contextAtLeast", accepted, `accepted an input of ${accepted} tokens`);
        const earlier = t.store.measurements(modelId).find((m) => m.field === "context");
        if (earlier && (earlier.value as number) < accepted) t.store.forget(modelId, "context");
        return `context: at least ${accepted} tokens`;
      }
      if (r.httpStatus !== 413) return `not conclusive: ${shorten(r.error)}`;
      size = Math.floor(size / 2);
    }
    return "the gateway refuses inputs of this size";
  };
  const onlyOutput = async (value: number, how: string): Promise<string> => {
    measured(t, modelId, "outputLimit", value, how);
    return `output limit: ${value} tokens${sendLongInput ? `, ${await longInput()}` : ""}`;
  };

  const first = await send(HUGE, "Hi");
  if (first.outcome === "ok") return sendLongInput ? longInput() : "the server accepts any max_tokens; a long input is needed to find the limit";
  if (first.outcome !== "request_error") return `not conclusive: ${first.outcome}`;
  const named = contextFromError(first.error);
  if (named) return found(named, first.error);
  const cap = outputLimitFromError(first.error);
  if (cap) return onlyOutput(cap, first.error);

  // The refusal names no number: search for the largest max_tokens that is accepted.
  let low = 0;
  let high = HUGE;
  let promptTokens: number | null = null;
  while (high - low > 1) {
    if (used >= MAX_REQUESTS - 1) return `not found within ${MAX_REQUESTS} requests`;
    const middle = low + Math.floor((high - low) / 2);
    const r = await send(middle, "Hi", { stream_options: { include_usage: true } });
    if (r.outcome === "ok") {
      low = middle;
      promptTokens = r.promptTokens ?? promptTokens;
    } else if (r.outcome === "request_error") {
      const limit = contextFromError(r.error);
      if (limit) return found(limit, r.error);
      high = middle;
    } else return `not conclusive: ${r.outcome}`;
  }
  if (low === 0) return "every max_tokens value was refused";
  // If a longer prompt lowers the boundary it is the context window, otherwise it is an output limit.
  const longer = await send(low, `Hi${" ok".repeat(1200)}`);
  if (longer.outcome === "ok") return onlyOutput(low, "the largest accepted max_tokens, independent of the prompt");
  if (longer.outcome !== "request_error") return `not conclusive: ${longer.outcome}`;
  if (promptTokens === null) return "found a boundary, but the prompt size was not reported";
  return found(low + promptTokens, `largest accepted max_tokens ${low} plus ${promptTokens} prompt tokens`);
}
