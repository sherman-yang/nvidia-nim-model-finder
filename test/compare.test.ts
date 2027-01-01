// The figures of the Compare page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COLUMN_MINUTES, comparison } from "../src/compare.ts";
import { Store } from "../src/db.ts";
import type { Probe } from "../src/db.ts";
import { COMPARE_HOURS } from "../src/settings.ts";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

function filled(count: number): { store: Store; add: (id: string, minutesAgo: number, more?: Partial<Probe>) => void } {
  const store = new Store(":memory:");
  store.syncModels(Array.from({ length: count }, (_, i) => ({ id: `x/m${i}`, publisher: "x", name: `m${i}` })), at(0));
  const add = (modelId: string, minutesAgo: number, more: Partial<Probe> = {}) =>
    store.addProbe({ modelId, suite: "heartbeat", task: "count", at: at(minutesAgo), outcome: "ok", httpStatus: 200, ttftMs: 100, totalMs: 1000, tokensPerSecond: 50, detail: "", ...more });
  return { store, add };
}

test("every period is cut into whole columns", () => {
  for (const hours of COMPARE_HOURS) assert.equal((hours * 60) % COLUMN_MINUTES[hours], 0, String(hours));
});

test("the rate counts automatic checks, the speed every answer, and nothing from before the period", () => {
  const { store, add } = filled(1);
  store.saveSetting("settings", { compare: ["x/m0"], compareHours: 3 });
  add("x/m0", 300, { totalMs: 99_000 });
  add("x/m0", 170);
  add("x/m0", 10, { outcome: "timeout", ttftMs: null, totalMs: 60_000, tokensPerSecond: null });
  add("x/m0", 5, { outcome: "rate_limited", ttftMs: null, tokensPerSecond: null });
  add("x/m0", 0, { suite: "quick", ttftMs: 300, totalMs: 3000, tokensPerSecond: 70 });
  const c = comparison(store, NOW);
  assert.deepEqual([c.picked, c.columnMinutes, c.begins], [true, 30, at(300)]);
  const [m] = c.models;
  assert.deepEqual(m.columns, [[1, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 1]]);
  assert.deepEqual(m.stats.uptime, { ok: 1, total: 2, rate: 0.5 });
  assert.deepEqual(m.durationMs, { mean: 2000, low: 1000, high: 3000, count: 2 });
  assert.deepEqual(m.firstTokenMs, { mean: 200, low: 100, high: 300, count: 2 });
  assert.deepEqual(m.tokensPerSecond, { mean: 60, low: 50, high: 70, count: 2 });
  store.close();
});

test("without a tick the automatic models are shown, at most twelve, the most reliable first", () => {
  const { store, add } = filled(15);
  const watch = Array.from({ length: 15 }, (_, i) => `x/m${i}`);
  store.saveSetting("settings", { watch });
  for (const [i, id] of watch.entries()) for (let n = 0; n < 15; n += 1) add(id, 30 + n, n < i ? {} : { outcome: "timeout" });
  const c = comparison(store, NOW);
  assert.deepEqual([c.picked, c.outOf, c.models.length], [false, 15, 12]);
  assert.deepEqual(c.models.map((m) => m.model.id), watch.slice(3).reverse());
  store.saveSetting("settings", { watch, compare: ["x/m1", "x/gone"] });
  assert.deepEqual(comparison(store, NOW).models.map((m) => m.model.id), ["x/m1"]);
  store.close();
});

test("nothing chosen and nothing tested is not an error", () => {
  const { store } = filled(1);
  assert.deepEqual([comparison(store, NOW).models, comparison(store, NOW).begins], [[], null]);
  store.saveSetting("settings", { compare: ["x/m0"] });
  const [m] = comparison(store, NOW).models;
  assert.deepEqual([m.durationMs, m.stats.uptime.rate, m.columns.length], [null, null, 24]);
  store.close();
});
