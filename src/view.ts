// Joins claimed values, measured values and test history into one record per model.
import type { Access, Fact, Kind, Measurement, ModelRecord, Probe, Store } from "./db.ts";
import { OURS } from "./errors.ts";
import { TOOL_TASKS } from "./probes.ts";
import { readSettings } from "./settings.ts";

export interface Rate {
  ok: number;
  total: number;
  /** null when there is no sample. */
  rate: number | null;
}

export interface Claim {
  source: string;
  value: unknown;
}

export interface Capability {
  /** What our test found, or null when it was not tested or not conclusive. */
  measured: unknown;
  detail: string;
  measuredAt: string | null;
  claims: Claim[];
}

export interface ModelView {
  id: string;
  publisher: string;
  name: string;
  kind: Kind;
  access: Access;
  /** How this model is tested: with messages, with a text to embed, by asking its address, or not at all. */
  callStyle: CallStyle;
  endpoint: { url: string; method: string; example: string | null } | null;
  /** What NVIDIA's own function list says about the service behind the model. */
  runtimeStatus: string | null;
  onSite: boolean;
  onApiList: boolean;
  title: string;
  description: string;
  /** NVIDIA's own subject tags, without those that only name hardware or an offer. */
  topics: string[];
  downloadable: boolean;
  partnerEndpoint: boolean;
  /** The day NVIDIA names for the end of this endpoint, when it names one. */
  deprecatedAt: string | null;
  listed: boolean;
  firstSeen: string;
  lastSeen: string;
  freeEndpoint: boolean | null;
  deprecated: boolean;
  monthlyCalls: number | null;
  license: string | null;
  endpoints: string[] | null;
  cardUrl: string;
  releaseDate: string | null;
  context: {
    /** The value to work with, and how it is known. */
    value: number | null;
    basis: "measured" | "at least" | "claimed" | null;
    claims: Claim[];
    measuredAt: string | null;
    detail: string;
  };
  intelligence: { value: number; low: number | null; high: number | null; scoredName: string } | null;
  artificialAnalysis: { value: number; scoredName: string } | null;
  capabilities: Record<CapabilityName, Capability>;
  agentCandidate: boolean;
  stats: {
    /** All figures cover the period that the user keeps. */
    uptime24h: Rate;
    uptime: Rate;
    /** How many of the newest automatic checks failed without an answer in between. */
    failedInARow: number;
    tools: Rate;
    multiStep: Rate;
    ttftMs: number | null;
    /** Number of answers behind the typical speed. */
    ttftCount: number;
    ttftSlowMs: number | null;
    tokensPerSecond: number | null;
    failures: Record<string, number>;
    /** The newest check, automatic or started by a person. `tool` is the outcome of its tool call, if it made one. */
    now: { at: string; outcome: string; ttftMs: number | null; tool: string | null; detail: string } | null;
  };
}

const NO_TOPIC = /endpoint$|^download available$|^(nvidia )?nim$|^run-on-rtx$|^dgx |^rtx |^(a|b|h|l|t|gb|gh)\d+/i;

/** Tags are written by hand, so "Biology" and "biology" are one topic. */
function topicsOf(labels: string[]): string[] {
  return [...new Set(labels.filter((l) => !NO_TOPIC.test(l)).map((l) => l.toLowerCase()))].sort();
}

export type CallStyle = "chat" | "embed" | "address" | "none";

/**
 * How the model is called. The route NVIDIA documents decides it; for a model that is only on the
 * shared list, the routes that list names do.
 */
export function callStyleOf(access: Access, url: string | null, endpoints: string[] | null, kind: Kind): CallStyle {
  if (access === "none") return "none";
  if (url) {
    if (url.endsWith("/chat/completions")) return "chat";
    if (url.endsWith("/embeddings")) return "embed";
    return "address";
  }
  if (access !== "api") return "none";
  const named = (endpoints ?? []).map((e) => e.toLowerCase());
  if (named.some((e) => e.includes("chat"))) return "chat";
  if (named.some((e) => e.includes("embed"))) return "embed";
  return kind === "embedding" ? "embed" : "chat";
}

export const CAPABILITIES = ["tools", "structuredOutput", "vision", "reasoning", "parallelTools", "requiredTool"] as const;
export type CapabilityName = (typeof CAPABILITIES)[number];

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

const rate = (ok: number, total: number): Rate => ({ ok, total, rate: total === 0 ? null : ok / total });

/** Share of successful requests. Our own quota, key and connection problems are left out. */
function uptime(beats: Probe[], since: string): Rate {
  const counted = beats.filter((p) => p.at >= since && !OURS.has(p.outcome));
  return rate(counted.filter((p) => p.outcome === "ok").length, counted.length);
}

/** Counts back from the newest check. Our own quota, key and connection problems say nothing about the model. */
function failedInARow(beats: Probe[]): number {
  const counted = beats.filter((p) => !OURS.has(p.outcome));
  return counted.length - 1 - counted.findLastIndex((p) => p.outcome === "ok");
}

/** A single question, which shows whether and how fast the model answers. */
export const isCheck = (p: Probe): boolean => ["heartbeat", "quick", "address"].includes(p.suite) && ["count", "embed", "address"].includes(p.task);

/** The task that needs two lookups, the second built on the first. */
export const MULTI_STEP_TASKS: ReadonlySet<string> = new Set(["multi_step"]);

const TRANSPORT = new Set(["timeout", "server_error", "broken_stream", "empty", "unavailable", "request_error"]);

/** Only answered tasks count: outages are already in the uptime, and a cut-off answer proves nothing. */
export function taskRate(probes: Probe[], tasks: ReadonlySet<string>): Rate {
  const counted = probes.filter((p) => tasks.has(p.task) && !OURS.has(p.outcome) && !TRANSPORT.has(p.outcome) && p.outcome !== "truncated");
  return rate(counted.filter((p) => p.outcome === "ok").length, counted.length);
}

/** Nearest-rank percentile, or null when there are too few values for it to mean anything. */
export function percentile(values: number[], share: number, minimum: number): number | null {
  if (values.length < minimum) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

const numbers = (values: Array<number | null>): number[] => values.filter((v): v is number => v !== null);

export function buildView(m: ModelRecord, facts: Fact[], measurements: Measurement[], probes: Probe[], now: number): ModelView {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const claims = (field: string): Claim[] => facts.filter((f) => f.field === field).map((f) => ({ source: f.source, value: f.value }));
  const fact = <T>(field: string, source?: string): T | null =>
    (facts.find((f) => f.field === field && (!source || f.source === source))?.value as T | undefined) ?? null;
  const test = (field: string) => measurements.find((x) => x.field === field);

  const exact = test("context");
  const atLeast = test("contextAtLeast");
  const claimed = claims("context").map((c) => c.value).filter((v): v is number => typeof v === "number");
  const best = exact ?? atLeast;
  const context: ModelView["context"] = {
    // When sources disagree the smallest claim is the safe one to plan with.
    value: best ? (best.value as number) : claimed.length ? Math.min(...claimed) : null,
    basis: exact ? "measured" : atLeast ? "at least" : claimed.length ? "claimed" : null,
    claims: claims("context"),
    measuredAt: best?.measuredAt ?? null,
    detail: best?.detail ?? ""
  };

  const capabilities = Object.fromEntries(CAPABILITIES.map((name) => {
    const found = test(name);
    const claimsHere = name === "vision"
      ? claims("inputs").map((c) => ({ source: c.source, value: Array.isArray(c.value) && c.value.includes("image") }))
      : claims(name);
    return [name, { measured: found?.value ?? null, detail: found?.detail ?? "", measuredAt: found?.measuredAt ?? null, claims: claimsHere }];
  })) as Record<CapabilityName, Capability>;

  const beats = probes.filter((p) => p.suite === "heartbeat");
  const quick = probes.filter((p) => p.suite === "quick");
  const checks = probes.filter(isCheck);
  const answered = checks.filter((p) => p.outcome === "ok");
  const agent = probes.filter((p) => p.suite === "agent");
  const failures: Record<string, number> = {};
  for (const p of probes) {
    if (p.outcome !== "ok" && p.suite !== "context" && p.suite !== "capability") {
      failures[p.outcome] = (failures[p.outcome] ?? 0) + 1;
    }
  }
  const last = checks.at(-1);
  const toolCall = last?.suite === "quick" ? quick.find((p) => p.task === "single_tool" && p.at >= last.at) : undefined;
  const score = fact<number>("intelligence", "epoch");
  const aa = fact<number>("intelligence", "artificial-analysis");
  const cardName = fact<string>("cardName");
  const endpointUrl = fact<string>("endpointUrl");
  const callStyle = callStyleOf(m.access, endpointUrl, fact<string[]>("endpoints"), m.kind);
  const deprecatedAt = fact<string>("deprecatedAt");

  return {
    id: m.id, publisher: m.publisher, name: m.name, kind: m.kind, access: m.access, listed: m.listed, firstSeen: m.firstSeen, lastSeen: m.lastSeen,
    callStyle,
    endpoint: endpointUrl ? { url: endpointUrl, method: fact<string>("endpointMethod") ?? "POST", example: fact<string>("exampleBody") } : null,
    runtimeStatus: fact<string>("runtimeStatus"),
    onSite: fact<boolean>("onSite") === true,
    onApiList: fact<boolean>("onApiList") === true,
    title: fact<string>("title") ?? m.name,
    description: fact<string>("description") ?? "",
    topics: topicsOf(fact<string[]>("labels") ?? []),
    downloadable: fact<boolean>("downloadable") === true,
    partnerEndpoint: fact<boolean>("partnerEndpoint") === true,
    deprecatedAt,
    freeEndpoint: fact<boolean>("freeEndpoint"),
    deprecated: fact<boolean>("deprecated") === true || deprecatedAt !== null,
    monthlyCalls: fact<number>("monthlyCalls"),
    license: fact<string>("license"),
    endpoints: fact<string[]>("endpoints"),
    cardUrl: fact<string>("pageUrl") ?? `https://build.nvidia.com/${m.publisher}/${cardName ?? m.name}`,
    releaseDate: fact<string>("releaseDate") ?? fact<string>("cardDate"),
    context,
    intelligence: score === null ? null : {
      value: score, low: fact("intelligenceLow", "epoch"), high: fact("intelligenceHigh", "epoch"), scoredName: fact<string>("scoredName", "epoch") ?? ""
    },
    artificialAnalysis: aa === null ? null : { value: aa, scoredName: fact<string>("scoredName", "artificial-analysis") ?? "" },
    capabilities,
    agentCandidate: callStyle === "chat" && m.kind === "chat" && (capabilities.tools.measured ?? capabilities.tools.claims.some((c) => c.value === true)) === true,
    stats: {
      uptime24h: uptime(beats, ago(DAY)),
      uptime: uptime(beats, ""),
      failedInARow: failedInARow(beats),
      tools: taskRate(agent, TOOL_TASKS),
      multiStep: taskRate(agent, MULTI_STEP_TASKS),
      ttftMs: percentile(numbers(answered.map((p) => p.ttftMs)), 0.5, 1),
      ttftCount: numbers(answered.map((p) => p.ttftMs)).length,
      ttftSlowMs: percentile(numbers(beats.filter((p) => p.outcome === "ok").map((p) => p.ttftMs)), 0.95, 20),
      tokensPerSecond: percentile(numbers(answered.map((p) => p.tokensPerSecond)), 0.5, 1),
      failures,
      now: last ? { at: last.at, outcome: last.outcome, ttftMs: last.ttftMs, tool: toolCall?.outcome ?? null, detail: last.detail } : null
    }
  };
}

function group<T extends { modelId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const list = map.get(item.modelId);
    if (list) list.push(item);
    else map.set(item.modelId, [item]);
  }
  return map;
}

export function allViews(store: Store, now = Date.now()): ModelView[] {
  const since = new Date(now - readSettings(store).keepDays * DAY).toISOString();
  const facts = group(store.facts());
  const measurements = group(store.measurements().filter((m) => m.measuredAt >= since));
  const probes = group(store.probes({ since }));
  return store.models().map((m) => buildView(m, facts.get(m.id) ?? [], measurements.get(m.id) ?? [], probes.get(m.id) ?? [], now));
}
