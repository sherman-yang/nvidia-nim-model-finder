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

export interface Settings {
  /** Models that are tested automatically. */
  watch: string[];
  every: Record<AutoTest, number>;
  /** Results older than this are deleted, and no figure uses them. */
  keepDays: number;
}

const DEFAULTS: Settings = { watch: [], every: { availability: 30, tools: 1440, capabilities: 10_080 }, keepDays: 14 };

/** Unknown or outdated values fall back to the default, so an old file never stops the app. */
export function readSettings(store: Store): Settings {
  const saved = (store.setting("settings") ?? {}) as Partial<Settings>;
  const every = { ...DEFAULTS.every };
  for (const name of Object.keys(INTERVALS) as AutoTest[]) {
    const minutes = saved.every?.[name];
    if (minutes !== undefined && (INTERVALS[name] as readonly number[]).includes(minutes)) every[name] = minutes;
  }
  const keepDays = (KEEP_DAYS as readonly number[]).includes(saved.keepDays as number) ? saved.keepDays as number : DEFAULTS.keepDays;
  return { watch: Array.isArray(saved.watch) ? saved.watch.filter((id) => typeof id === "string") : [], every, keepDays };
}

/**
 * Checks a change from the page and saves it. The error text is shown to the user.
 * `testable` names the models that can be tested automatically; the caller works them out.
 */
export function changeSettings(store: Store, change: Record<string, unknown>, testable: ReadonlySet<string>): Settings {
  const next = readSettings(store);
  if (change.watch !== undefined) {
    if (!Array.isArray(change.watch) || !change.watch.every((id) => testable.has(id))) throw new Error("watch must be a list of models that can be tested automatically");
    next.watch = [...new Set(change.watch as string[])].sort();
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
