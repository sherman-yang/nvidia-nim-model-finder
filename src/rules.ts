// Turns the evidence into a verdict with reasons. There is no combined score: each rule is
// checked on its own, the weakest result decides, and every result is explained in words.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.ts";
import type { Kind } from "./db.ts";
import type { ModelView, Rate } from "./view.ts";

export const SORTS = ["intelligence", "reliability", "speed", "context", "popularity"] as const;
export type Sort = (typeof SORTS)[number];
export type Need = "tools" | "multiStep" | "vision" | "structuredOutput";
export type Verdict = "recommended" | "usable" | "avoid" | "not-enough-data" | "does-not-fit";

export interface Preset {
  id: string;
  title: string;
  description: string;
  kind: Kind;
  needs: Need[];
  minContext: number;
  sort: Sort;
}

export interface Thresholds {
  minHeartbeats: number;
  minToolTasks: number;
  minMultiStep: number;
  uptime: { good: number; usable: number };
  tools: { good: number; usable: number };
  multiStep: { good: number; usable: number };
}

export interface Rules {
  thresholds: Thresholds;
  presets: Preset[];
}

export interface Reason {
  level: "good" | "limit" | "bad" | "unknown" | "mismatch";
  text: string;
  /** Set when only samples are missing, for example "7 of 20". */
  samples?: string;
}

export interface Finding {
  model: ModelView;
  verdict: Verdict;
  reasons: Reason[];
}

export interface FindOptions {
  minContext?: number;
  vision?: boolean;
  freeOnly?: boolean;
  sort?: Sort;
}

export interface FindResult {
  preset: Preset;
  sort: Sort;
  thresholds: Thresholds;
  /** The first model and up to two alternatives, or none while nothing passed the tests. */
  picks: Finding[];
  results: Finding[];
}

export function loadRules(file = path.join(ROOT, "rules", "presets.json")): Rules {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Rules;
}

/** Models that NVIDIA has taken down, with the day it named when it was asked. */
export function loadRetired(file = path.join(ROOT, "rules", "retired.json")): Record<string, string> {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>;
}

export const percent = (value: number): string => {
  const shown = Math.floor(value * 1000) / 10;
  return `${Number.isInteger(shown) ? shown : shown.toFixed(1)}%`;
};

export const tokens = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  return value >= 1000 ? `${Math.floor(value / 1000)}K` : String(value);
};

function rateReason(name: string, r: Rate, minimum: number, limits: { good: number; usable: number }): Reason {
  if (r.rate === null || r.total < minimum) {
    return { level: "unknown", text: `${name}: ${r.total} of ${minimum} needed samples`, samples: `${name.toLowerCase()} ${r.total} of ${minimum}` };
  }
  // Often such a model is simply not served on the standard endpoint, which "0%" would not tell.
  const text = r.ok === 0 ? `${name}: never succeeded in ${r.total} tries` : `${name}: ${percent(r.rate)} (${r.ok} of ${r.total})`;
  if (r.rate >= limits.good) return { level: "good", text };
  return r.rate >= limits.usable ? { level: "limit", text } : { level: "bad", text };
}

function capabilityReason(model: ModelView, name: "tools" | "vision" | "structuredOutput", label: string): Reason {
  const c = model.capabilities[name];
  if (c.measured === true) return { level: "good", text: `${label}: works in our test` };
  if (c.measured === false) return { level: "mismatch", text: `${label}: does not work in our test` };
  const claimed = c.claims.some((x) => x.value === true);
  if (!claimed && c.claims.some((x) => x.value === false)) return { level: "mismatch", text: `${label}: not offered` };
  return { level: "unknown", text: `${label}: ${claimed ? "claimed, not tested yet" : "not known"}` };
}

export function evaluate(model: ModelView, preset: Preset, t: Thresholds, options: FindOptions = {}): Finding {
  const reasons: Reason[] = [];
  const minContext = options.minContext ?? preset.minContext;
  const needs = new Set<Need>(preset.needs);
  if (options.vision) needs.add("vision");

  if (options.freeOnly && model.freeEndpoint !== true) {
    reasons.push({ level: "mismatch", text: model.freeEndpoint === false ? "Not labelled as a free endpoint" : "Not known whether it is a free endpoint" });
  }
  if (model.deprecated) reasons.push({ level: "limit", text: "Marked as deprecated" });

  if (minContext > 0) {
    const { value, basis } = model.context;
    if (value === null) reasons.push({ level: "unknown", text: "Context window: not known" });
    else if (value < minContext && basis !== "at least") {
      reasons.push({ level: "mismatch", text: `Context window: ${tokens(value)} (${basis}), needs ${tokens(minContext)}` });
    } else if (value < minContext) {
      reasons.push({ level: "unknown", text: `Context window: at least ${tokens(value)}, needs ${tokens(minContext)}` });
    } else {
      reasons.push({ level: basis === "claimed" ? "limit" : "good", text: `Context window: ${tokens(value)} (${basis === "claimed" ? "claimed, not measured" : basis})` });
    }
  }
  if (needs.has("tools")) reasons.push(capabilityReason(model, "tools", "Tool calling"));
  if (needs.has("vision")) reasons.push(capabilityReason(model, "vision", "Image input"));
  if (needs.has("structuredOutput")) reasons.push(capabilityReason(model, "structuredOutput", "JSON schema output"));

  // "Not found" is a clear answer. It needs no twenty samples.
  if (model.stats.now?.outcome === "unavailable") reasons.push({ level: "bad", text: "Listed, but not available: NVIDIA answered “not found”" });
  else reasons.push(rateReason("Uptime", model.stats.uptime, t.minHeartbeats, t.uptime));
  if (needs.has("tools")) reasons.push(rateReason("Tool-call success", model.stats.tools, t.minToolTasks, t.tools));
  if (needs.has("multiStep")) reasons.push(rateReason("Multi-step success", model.stats.multiStep, t.minMultiStep, t.multiStep));

  const has = (level: Reason["level"]) => reasons.some((r) => r.level === level);
  const verdict: Verdict = has("mismatch") ? "does-not-fit"
    : has("bad") ? "avoid"
    : has("unknown") ? "not-enough-data"
    : has("limit") ? "usable" : "recommended";
  return { model, verdict, reasons };
}

/** Larger is better. null means "no value" and always goes to the end. */
function sortValues(model: ModelView, sort: Sort): Array<number | null> {
  const s = model.stats;
  switch (sort) {
    case "intelligence": return [model.intelligence?.value ?? null];
    case "reliability": return [s.uptime.rate, s.multiStep.rate, s.tools.rate];
    case "speed": return [s.ttftMs === null ? null : -s.ttftMs, s.tokensPerSecond];
    case "context": return [model.context.value];
    case "popularity": return [model.monthlyCalls];
  }
}

export function compareModels(a: ModelView, b: ModelView, sort: Sort): number {
  const order: Sort[] = [sort, "intelligence", "popularity"];
  for (const key of order) {
    const left = sortValues(a, key);
    const right = sortValues(b, key);
    for (let i = 0; i < left.length; i += 1) {
      const [x, y] = [left[i], right[i]];
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      return y - x;
    }
  }
  return a.id.localeCompare(b.id);
}

/** For the page when no purpose is chosen: only the uptime is judged. */
export const ANY_PURPOSE: Omit<Preset, "kind"> = {
  id: "any", title: "Any purpose", description: "Every model, judged by its uptime only.", needs: [], minContext: 0, sort: "intelligence"
};

/** Every offered model with its verdict for one purpose, best first. The page filters this list. */
export function judgeAll(models: ModelView[], purpose: Omit<Preset, "kind">, thresholds: Thresholds): Finding[] {
  return models
    .filter((m) => m.listed)
    .map((m) => evaluate(m, { ...purpose, kind: m.kind }, thresholds))
    .sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || compareModels(a.model, b.model, purpose.sort));
}

const RANK: Record<Verdict, number> = { recommended: 0, usable: 1, "not-enough-data": 2, avoid: 3, "does-not-fit": 4 };

export function find(models: ModelView[], preset: Preset, thresholds: Thresholds, options: FindOptions = {}): FindResult {
  const sort = options.sort ?? preset.sort;
  const results = models
    .filter((m) => m.listed && m.kind === preset.kind)
    .map((m) => evaluate(m, preset, thresholds, options))
    .sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || compareModels(a.model, b.model, sort));

  const passed = results.filter((r) => r.verdict === "recommended" || r.verdict === "usable");
  const picks = passed.slice(0, 1);
  // Alternatives from other publishers first: they rarely fail together.
  const rest = passed.slice(1);
  for (const candidate of [...rest.filter((r) => r.model.publisher !== picks[0]?.model.publisher), ...rest]) {
    if (picks.length >= 3) break;
    if (picks.includes(candidate)) continue;
    const newPublisher = !picks.some((p) => p.model.publisher === candidate.model.publisher);
    const othersLeft = rest.some((r) => !picks.includes(r) && !picks.some((p) => p.model.publisher === r.model.publisher));
    if (newPublisher || !othersLeft) picks.push(candidate);
  }
  return { preset, sort, thresholds, picks, results };
}
