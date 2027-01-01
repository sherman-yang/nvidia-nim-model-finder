// What the Compare page draws: one period, cut into columns of equal length, for a handful of models.
import type { Store } from "./db.ts";
import { OURS } from "./errors.ts";
import { MAX_COMPARED, readSettings } from "./settings.ts";
import { allViews, buildView, DAY } from "./view.ts";
import type { ModelView } from "./view.ts";

const MINUTE = 60_000;
/** Minutes per column for each period in hours. */
export const COLUMN_MINUTES: Record<number, number> = { 3: 30, 6: 30, 12: 30, 24: 60, 168: 360 };

export interface Compared {
  model: ModelView;
  /** Automatic checks per column, oldest first: how many succeeded, and how many there were. */
  columns: Array<[ok: number, total: number]>;
  /** The figures of the model page, for this period only. */
  stats: ModelView["stats"];
}

export interface Comparison {
  hours: number;
  columnMinutes: number;
  from: number;
  to: number;
  /** The oldest stored test of these models, or null without any. */
  begins: string | null;
  /** True when the user ticked these models. Otherwise they are the ones tested automatically. */
  picked: boolean;
  /** How many models there were to choose from. */
  outOf: number;
  models: Compared[];
}

export function comparison(store: Store, now = Date.now()): Comparison {
  const { compare, compareHours: hours, watch, keepDays } = readSettings(store);
  const length = COLUMN_MINUTES[hours] * MINUTE;
  const from = now - hours * 60 * MINUTE;
  const kept = new Date(now - keepDays * DAY).toISOString();
  const views = new Map(allViews(store, now).map((m) => [m.id, m]));
  const ticked = compare.filter((id) => views.has(id));
  const ids = ticked.length ? ticked : watch.filter((id) => views.has(id));
  let begins: string | null = null;

  let models = ids.map((id): Compared => {
    const all = store.probes({ modelId: id, since: kept });
    if (all.length && (begins === null || all[0].at < begins)) begins = all[0].at;
    const probes = all.filter((p) => Date.parse(p.at) >= from && Date.parse(p.at) <= now);
    const columns = Array.from({ length: (hours * 60 * MINUTE) / length }, (): [number, number] => [0, 0]);
    for (const p of probes) {
      // Our own quota, key and connection problems say nothing about the model.
      if (p.suite !== "heartbeat" || OURS.has(p.outcome)) continue;
      const column = columns[Math.min(columns.length - 1, Math.floor((Date.parse(p.at) - from) / length))];
      column[1] += 1;
      if (p.outcome === "ok") column[0] += 1;
    }
    const model = views.get(id)!;
    return { model, columns, stats: buildView(model, [], [], probes, now).stats };
  });
  if (ticked.length === 0 && models.length > MAX_COMPARED) {
    const rate = (m: Compared) => m.stats.uptime.rate ?? -1;
    models = models.sort((a, b) => rate(b) - rate(a) || b.stats.uptime.total - a.stats.uptime.total || a.model.id.localeCompare(b.model.id)).slice(0, MAX_COMPARED);
  }
  return { hours, columnMinutes: COLUMN_MINUTES[hours], from, to: now, begins, picked: ticked.length > 0, outOf: ids.length, models };
}
