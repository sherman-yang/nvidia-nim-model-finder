// What the user chooses on the page. It is kept in the history file, so it survives a restart.
// Whether automatic tests are running is not kept: they are off after every start.
import type { Store } from "./db.ts";
import type { ModelView } from "./view.ts";

/** Possible minutes between automatic tests. 0 means "off". */
export const INTERVALS = {
  availability: [0, 5, 10, 15, 30, 60, 120, 360],
  tools: [0, 180, 360, 720, 1440, 10_080],
  capabilities: [0, 1440, 10_080, 43_200]
} as const;
export type AutoTest = keyof typeof INTERVALS;
export const KEEP_DAYS = [1, 3, 7, 14, 30] as const;
/** The periods the Compare page can show, in hours. */
export const COMPARE_HOURS = [3, 6, 12, 24, 168] as const;
export const MAX_COMPARED = 12;
/** The tests that can be ticked for a run over many models, and the requests each one takes per model. */
export const RUN_TESTS = { quick: 1, agent: 22, capability: 7, context: 6 } as const;
export type RunTest = keyof typeof RUN_TESTS;

export interface Settings {
  /** Models that are tested automatically. */
  watch: string[];
  every: Record<AutoTest, number>;
  /** Results older than this are deleted, and no figure uses them. */
  keepDays: number;
  /** Models ticked for the Compare page, and the period it shows. */
  compare: string[];
  compareHours: number;
  /** What a run over many models consists of. */
  tests: RunTest[];
}

const DEFAULTS: Settings = { watch: [], every: { availability: 30, tools: 1440, capabilities: 10_080 }, keepDays: 14, compare: [], compareHours: 24, tests: ["quick"] };

/** Unknown or outdated values fall back to the default, so an old file never stops the app. */
export function readSettings(store: Store): Settings {
  const saved = (store.setting("settings") ?? {}) as Partial<Settings>;
  const every = { ...DEFAULTS.every };
  for (const name of Object.keys(INTERVALS) as AutoTest[]) {
    const minutes = saved.every?.[name];
    if (minutes !== undefined && (INTERVALS[name] as readonly number[]).includes(minutes)) every[name] = minutes;
  }
  const keepDays = (KEEP_DAYS as readonly number[]).includes(saved.keepDays as number) ? saved.keepDays as number : DEFAULTS.keepDays;
  const names = (list: unknown) => (Array.isArray(list) ? list.filter((id) => typeof id === "string") : []);
  const tests = names(saved.tests).filter((name): name is RunTest => Object.hasOwn(RUN_TESTS, name));
  return {
    watch: names(saved.watch), every, keepDays, compare: names(saved.compare).slice(0, MAX_COMPARED),
    compareHours: (COMPARE_HOURS as readonly number[]).includes(saved.compareHours as number) ? saved.compareHours as number : DEFAULTS.compareHours,
    tests: tests.length ? tests : DEFAULTS.tests
  };
}

/**
 * Checks a change from the page and saves it. The error text is shown to the user.
 * `testable` names the models that can be tested automatically, `known` all models; the caller works them out.
 * The page always sends the whole choice. A model in it that NVIDIA has removed since is dropped, not refused.
 */
export function changeSettings(store: Store, change: Record<string, unknown>, testable: ReadonlySet<string>, known: ReadonlySet<string> = testable): Settings {
  const next = readSettings(store);
  if (change.watch !== undefined) {
    const before = new Set<unknown>(next.watch);
    if (!Array.isArray(change.watch) || !change.watch.every((id) => testable.has(id) || before.has(id))) throw new Error("watch must be a list of models that can be tested automatically");
    next.watch = [...new Set(change.watch as string[])].filter((id) => testable.has(id)).sort();
  }
  if (change.every !== undefined) {
    for (const [name, minutes] of Object.entries((change.every ?? {}) as Record<string, unknown>)) {
      const allowed = INTERVALS[name as AutoTest] as readonly unknown[] | undefined;
      if (!allowed?.includes(minutes)) throw new Error(`${name}: this interval is not possible`);
      next.every[name as AutoTest] = minutes as number;
    }
  }
  if (change.keepDays !== undefined) {
    if (!(KEEP_DAYS as readonly unknown[]).includes(change.keepDays)) throw new Error(`keepDays must be one of ${KEEP_DAYS.join(", ")}`);
    next.keepDays = change.keepDays as number;
  }
  if (change.compare !== undefined) {
    if (!Array.isArray(change.compare) || !change.compare.every((id) => known.has(id))) throw new Error("compare must be a list of models");
    next.compare = [...new Set(change.compare as string[])];
    if (next.compare.length > MAX_COMPARED) throw new Error(`at most ${MAX_COMPARED} models can be compared`);
  }
  if (change.compareHours !== undefined) {
    if (!(COMPARE_HOURS as readonly unknown[]).includes(change.compareHours)) throw new Error(`compareHours must be one of ${COMPARE_HOURS.join(", ")}`);
    next.compareHours = change.compareHours as number;
  }
  if (change.tests !== undefined) {
    if (!Array.isArray(change.tests) || change.tests.length === 0 || !change.tests.every((name) => Object.hasOwn(RUN_TESTS, name))) throw new Error(`tests must name at least one of ${Object.keys(RUN_TESTS).join(", ")}`);
    next.tests = (Object.keys(RUN_TESTS) as RunTest[]).filter((name) => (change.tests as unknown[]).includes(name));
  }
  store.saveSetting("settings", next);
  return next;
}

/** One round of tool tasks when every answer is right: 5 + 5 + 3, and 3 tasks of 3 requests. */
const TOOL_REQUESTS = 22;
/** The most that one round of capabilities and context normally takes. */
const CAPABILITY_REQUESTS = 11;

export function requestsPerDay(settings: Settings, models: ModelView[]): number {
  const perDay = (minutes: number, requests: number) => (minutes === 0 ? 0 : (1440 / minutes) * requests);
  let sum = 0;
  for (const m of models) {
    if (!m.listed || !settings.watch.includes(m.id)) continue;
    sum += perDay(settings.every.availability, 1);
    if (m.agentCandidate) sum += perDay(settings.every.tools, TOOL_REQUESTS);
    if (m.kind === "chat" && m.callStyle === "chat") sum += perDay(settings.every.capabilities, CAPABILITY_REQUESTS);
  }
  return Math.round(sum);
}
