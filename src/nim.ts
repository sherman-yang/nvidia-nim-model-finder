// Streaming client for the hosted OpenAI-compatible API. Every request passes the limiter.
import { isApiAddress } from "./catalog.ts";
import { classifyAddress, classifyHttpError, shorten } from "./errors.ts";
import type { Outcome } from "./errors.ts";
import type { Limiter } from "./limiter.ts";

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null | Array<Record<string, unknown>>;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  max_tokens?: number;
  [extra: string]: unknown;
}

export interface ChatResult {
  outcome: Outcome;
  httpStatus: number | null;
  /** Time to the first piece of answer, reasoning or tool call. */
  ttftMs: number | null;
  totalMs: number;
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Full error text, because limits are parsed from it. */
  error: string;
}

export interface NimClientOptions {
  baseUrl: string;
  /** A function when the key can change while the app runs. */
  apiKey: string | (() => string);
  limiter: Limiter;
  idleTimeoutMs: number;
  hardTimeoutMs: number;
  maxRetries429: number;
  backoff429Ms: number;
  /** Asked before every request. When it says true, nothing more is sent. */
  stopped?: () => boolean;
}

export class Stopped extends Error {
  constructor() {
    super("stopped");
  }
}

interface StreamState {
  content: string;
  reasoning: string;
  calls: Map<number, ToolCall>;
  finishReason: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  done: boolean;
  error: string;
  firstAt: number | null;
}

type Json = Record<string, any>;

function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
  const delta = Date.parse(header) - Date.now();
  return delta > 0 ? delta : null;
}

function addUsage(state: StreamState, usage: Json | null | undefined): void {
  if (Number.isFinite(usage?.prompt_tokens)) state.promptTokens = usage!.prompt_tokens;
  if (Number.isFinite(usage?.completion_tokens)) state.completionTokens = usage!.completion_tokens;
}

function addDelta(state: StreamState, delta: Json): boolean {
  let added = false;
  if (typeof delta.content === "string" && delta.content) {
    state.content += delta.content;
    added = true;
  }
  // Backends use one name or the other. A chunk that repeats the text in both counts once.
  const reasoning = [delta.reasoning_content, delta.reasoning].find((v) => typeof v === "string" && v);
  if (reasoning) {
    state.reasoning += reasoning;
    added = true;
  }
  for (const part of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
    const index = Number.isInteger(part?.index) ? part.index : state.calls.size;
    const call = state.calls.get(index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
    if (typeof part?.id === "string" && part.id) call.id = part.id;
    if (typeof part?.function?.name === "string" && part.function.name) call.function.name = part.function.name;
    if (typeof part?.function?.arguments === "string") call.function.arguments += part.function.arguments;
    state.calls.set(index, call);
    added = true;
  }
  return added;
}

function handleEvent(state: StreamState, event: string): void {
  const data = event
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  if (!data) return;
  if (data === "[DONE]") {
    state.done = true;
    return;
  }
  let chunk: Json;
  try {
    chunk = JSON.parse(data);
  } catch {
    return;
  }
  if (chunk.error) {
    state.error = typeof chunk.error === "string" ? chunk.error : JSON.stringify(chunk.error);
    return;
  }
  addUsage(state, chunk.usage);
  const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
  if (!choice) return;
  if (typeof choice.finish_reason === "string" && choice.finish_reason) state.finishReason = choice.finish_reason;
  if (choice.delta && addDelta(state, choice.delta)) state.firstAt ??= performance.now();
}

export class NimClient {
  readonly #o: NimClientOptions;

  constructor(options: NimClientOptions) {
    this.#o = options;
  }

  get hasKey(): boolean {
    return this.#key() !== "";
  }

  #key(): string {
    return typeof this.#o.apiKey === "function" ? this.#o.apiKey() : this.#o.apiKey;
  }

  #auth(): Record<string, string> {
    return this.hasKey ? { Authorization: `Bearer ${this.#key()}` } : {};
  }

  /** Until when the API wants no requests, or null. */
  get pausedUntil(): number | null {
    return this.#o.limiter.pausedUntil();
  }

  /** Waits for a place in the shared queue, for a request that is sent elsewhere in the app. */
  reserve(): Promise<void> {
    return this.#o.limiter.reserve();
  }

  /** The same client for one job that can be stopped between two requests. */
  forJob(stopped: () => boolean, patch: Partial<NimClientOptions> = {}): NimClient {
    return new NimClient({ ...this.#o, ...patch, stopped });
  }

  chat(request: ChatRequest, { idleTimeoutMs = this.#o.idleTimeoutMs } = {}): Promise<ChatResult> {
    return this.#paced(() => this.#send("/chat/completions", { ...request, stream: true }, idleTimeoutMs));
  }

  /**
   * Asks a model's own address whether it is there, with an empty request, which is normally
   * refused before the model runs. Only NVIDIA's own addresses are called.
   */
  probe(url: string, method: string, { idleTimeoutMs = this.#o.idleTimeoutMs } = {}): Promise<ChatResult> {
    if (!isApiAddress(url, this.#o.baseUrl)) {
      return Promise.reject(new Error("this is not an address of NVIDIA's API"));
    }
    return this.#paced(async () => {
      const startedAt = performance.now();
      const blank: ChatResult = {
        outcome: "ok", httpStatus: null, ttftMs: null, totalMs: 0, content: "", reasoning: "",
        toolCalls: [], finishReason: null, promptTokens: null, completionTokens: null, error: ""
      };
      try {
        const response = await fetch(url, {
          method,
          redirect: "error",
          headers: {
            Accept: "application/json",
            ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
            ...this.#auth()
          },
          body: method === "POST" ? "{}" : undefined,
          signal: AbortSignal.timeout(idleTimeoutMs)
        });
        const text = (await response.text()).slice(0, 4000);
        const outcome = classifyAddress(response.status, text);
        const result = { ...blank, outcome, httpStatus: response.status, totalMs: Math.round(performance.now() - startedAt), error: outcome === "ok" ? "" : text };
        return { result, retryMs: response.status === 429 ? retryAfterMs(response.headers.get("retry-after")) : null };
      } catch (error) {
        const name = (error as Error).name;
        return {
          result: { ...blank, outcome: name === "TimeoutError" ? "timeout" : "network_error", totalMs: Math.round(performance.now() - startedAt), error: shorten((error as Error).message) },
          retryMs: null
        };
      }
    });
  }

  /** One short text to an embedding model. The answer counts as ok when it holds a vector. */
  embed(model: string, input: string): Promise<ChatResult> {
    return this.#paced(() => this.#send("/embeddings", { model, input: [input] }, this.#o.idleTimeoutMs));
  }

  async #paced(send: () => Promise<{ result: ChatResult; retryMs: number | null }>): Promise<ChatResult> {
    for (let attempt = 0; ; attempt += 1) {
      if (this.#o.stopped?.()) throw new Stopped();
      await this.#o.limiter.reserve(this.#o.stopped);
      if (this.#o.stopped?.()) throw new Stopped();
      const { result, retryMs } = await send();
      if (result.outcome !== "rate_limited") return result;
      this.#o.limiter.backoff(retryMs ?? this.#o.backoff429Ms * 2 ** attempt);
      if (attempt >= this.#o.maxRetries429) return result;
    }
  }

  async #send(route: string, payload: Json, idleTimeoutMs: number): Promise<{ result: ChatResult; retryMs: number | null }> {
    const controller = new AbortController();
    const startedAt = performance.now();
    const state: StreamState = {
      content: "", reasoning: "", calls: new Map(), finishReason: null,
      promptTokens: null, completionTokens: null, done: false, error: "", firstAt: null
    };
    let httpStatus: number | null = null;
    let timedOut = "";
    let endedAt: number | null = null;
    const stop = (why: string) => {
      timedOut ||= why;
      controller.abort();
    };
    let idle = setTimeout(() => stop(`no data for ${idleTimeoutMs} ms`), idleTimeoutMs);
    const rearm = () => {
      clearTimeout(idle);
      idle = setTimeout(() => stop(`no data for ${idleTimeoutMs} ms`), idleTimeoutMs);
    };
    const hard = setTimeout(() => stop(`not finished after ${this.#o.hardTimeoutMs} ms`), this.#o.hardTimeoutMs);

    const finish = (outcome: Outcome, error = "", retryMs: number | null = null) => ({
      result: {
        outcome,
        httpStatus,
        ttftMs: state.firstAt === null ? null : Math.round(state.firstAt - startedAt),
        totalMs: Math.round((endedAt ?? performance.now()) - startedAt),
        content: state.content,
        reasoning: state.reasoning,
        toolCalls: [...state.calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call),
        finishReason: state.finishReason,
        promptTokens: state.promptTokens,
        completionTokens: state.completionTokens,
        error
      },
      retryMs
    });

    try {
      const response = await fetch(`${this.#o.baseUrl}${route}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: payload.stream ? "text/event-stream" : "application/json",
          ...this.#auth()
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      httpStatus = response.status;
      rearm();

      if (!response.ok) {
        const text = await response.text();
        return finish(classifyHttpError(response.status, text), text || `HTTP ${response.status}`, retryAfterMs(response.headers.get("retry-after")));
      }
      if (response.status === 202) {
        await response.body?.cancel();
        return finish("server_error", "HTTP 202: the request was queued and no answer was streamed");
      }

      const raw = await this.#read(response, state, rearm);
      if (state.error) return finish("server_error", state.error);
      if (!state.done && !state.finishReason && raw) return this.#plainJson(raw, state, finish);
      if (!state.done && !state.finishReason) return finish("broken_stream", "the stream ended before the answer was complete");
      if (!state.content.trim() && !state.reasoning.trim() && state.calls.size === 0) {
        return finish("empty", "finished without any content");
      }
      return finish("ok");
    } catch (error) {
      endedAt = performance.now();
      if (timedOut) return finish("timeout", timedOut);
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      const text = shorten(`${(error as Error).message}${cause ? ` (${cause})` : ""}`);
      if (httpStatus !== null) return finish("broken_stream", text);
      // No answer at all: ask the same host for something cheap to see whose problem it is.
      return (await this.#hostReachable())
        ? finish("server_error", `connection dropped before an answer: ${text}`)
        : finish("network_error", text);
    } finally {
      clearTimeout(idle);
      clearTimeout(hard);
    }
  }

  /** Reads the event stream. Returns the raw text only if no event was found in it. */
  async #read(response: Response, state: StreamState, rearm: () => void): Promise<string> {
    const decoder = new TextDecoder();
    let buffer = "";
    let events = 0;
    for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
      rearm();
      buffer = (buffer + decoder.decode(bytes, { stream: true })).replace(/\r\n/g, "\n");
      for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (event.includes("data:")) events += 1;
        handleEvent(state, event);
      }
      // The answer is complete. A server may hold the connection open after `[DONE]`, so stop
      // reading instead of waiting for a close that may never come, and let go of the connection.
      if (state.done) break;
    }
    if (buffer.trimStart().startsWith("data:")) {
      handleEvent(state, buffer.trim());
      return "";
    }
    return events === 0 ? buffer : "";
  }

  /** Some backends ignore "stream" and answer with one JSON document. */
  #plainJson<T>(raw: string, state: StreamState, finish: (outcome: Outcome, error?: string) => T): T {
    try {
      const body = JSON.parse(raw) as Json;
      if (Array.isArray(body.data?.[0]?.embedding)) return finish(body.data[0].embedding.length > 0 ? "ok" : "empty");
      const choice = body.choices?.[0];
      if (!choice?.message) return finish("request_error", raw);
      addUsage(state, body.usage);
      state.finishReason = choice.finish_reason ?? null;
      const any = addDelta(state, choice.message);
      return any ? finish("ok") : finish("empty", "finished without any content");
    } catch {
      return finish("broken_stream", `unexpected answer: ${shorten(raw)}`);
    }
  }

  async #hostReachable(): Promise<boolean> {
    await this.reserve();
    try {
      const response = await fetch(`${this.#o.baseUrl}/models`, { signal: AbortSignal.timeout(10_000) });
      await response.body?.cancel();
      return true;
    } catch {
      return false;
    }
  }
}
