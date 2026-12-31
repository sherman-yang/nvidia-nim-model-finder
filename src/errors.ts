// How a request ended, and what an error text of the hosted API tells us.

export type Outcome =
  | "ok"
  | "timeout"
  | "server_error"
  | "broken_stream"
  | "empty"
  | "unavailable"
  | "request_error"
  | "rate_limited"
  | "auth_error"
  | "network_error"
  /** The address is there, but NVIDIA has taken the function behind it out of service. */
  | "degraded";

/** These say something about our key, quota or connection, not about the model. */
export const OURS: ReadonlySet<string> = new Set(["rate_limited", "auth_error", "network_error"]);

/** For storing and showing. NVIDIA names the caller's account in some errors; that stays out. */
export function shorten(text: unknown, max = 220): string {
  const clean = String(text ?? "").replace(/\baccount\s+(['"]?)[\w-]{16,}\1/gi, "this account").replace(/\bnvapi-[\w-]+/g, "nvapi-…").replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

/**
 * An address check sends an empty request on purpose. A complaint about the missing fields is the
 * proof that the address is there and takes our key, so it counts as a success.
 */
export function classifyAddress(status: number, text: string): Outcome {
  if (status >= 200 && status < 300) return "ok";
  const guess = classifyHttpError(status, text);
  if (guess !== "request_error" && guess !== "server_error") return guess;
  if (/degraded function/i.test(text)) return "degraded";
  if (status === 400 || status === 422) return "ok";
  return guess;
}

export function classifyHttpError(status: number, text: string): Outcome {
  const t = text.toLowerCase();
  if (status === 429 || t.includes("too many requests")) return "rate_limited";
  if (status === 401 || status === 403) return "auth_error";
  if (status === 404 || status === 410) return "unavailable";
  // NVIDIA answers 400 when the function behind a model is down.
  if (status >= 500 || t.includes("degraded function")) return "server_error";
  if (/does not exist|not found|not currently supported|has been (retired|removed|deprecated)|end of life/.test(t)) {
    return "unavailable";
  }
  return "request_error";
}

// Real wordings of the hosted backends. The number is the context window that is really deployed.
const CONTEXT_PATTERNS = [
  /max_model_len\s*=\s*(?:max_total_tokens\s*=\s*)?(\d+)/i,
  /maximum context length is\s+(\d+)\s+tokens/i,
  /context length is only\s+(\d+)\s+tokens/i,
  /exceeds maximum allowed token size\s+(\d+)/i
];

export function contextFromError(text: string): number | null {
  for (const pattern of CONTEXT_PATTERNS) {
    const value = Number(pattern.exec(text)?.[1]);
    if (Number.isInteger(value) && value > 0) return value;
  }
  return null;
}

/** NVIDIA's gateway names its own limit for max_tokens. It says nothing about the context window. */
export function outputLimitFromError(text: string): number | null {
  const value = Number(/max[_ ]tokens must not exceed\s+(\d+)/i.exec(text)?.[1]);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** True when the backend refuses the tool fields themselves, not this particular request. */
export function saysToolsUnsupported(text: string): boolean {
  return (
    /enable-auto-tool-choice|tool-call-parser|tool use has not been enabled/i.test(text) ||
    /does not support (tool|function)/i.test(text) ||
    /(tools?|tool_choice|tool[_ ]?calls?|functions?|function calling)['"`]?\s+(is|are)\s+not\s+(currently\s+)?(enabled|supported|available)/i.test(text) ||
    /(unknown|unsupported|unrecognized) (parameter|field|argument)[^.]{0,20}(tools|tool_choice)/i.test(text) ||
    (/extra inputs are not permitted|extra_forbidden/i.test(text) && /tools|tool_choice/i.test(text))
  );
}
