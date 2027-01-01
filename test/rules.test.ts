import assert from "node:assert/strict";
import { test } from "node:test";
import type { Fact, Measurement, Probe } from "../src/db.ts";
import { evaluate, find, loadRules } from "../src/rules.ts";
import type { Preset } from "../src/rules.ts";
import { buildView, percentile } from "../src/view.ts";
import type { ModelView } from "../src/view.ts";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const { presets, thresholds } = loadRules();
const preset = (id: string) => presets.find((p) => p.id === id) as Preset;

interface Setup { beats?: [ok: number, failed: number]; tasks?: [ok: number, failed: number]; multi?: [ok: number, failed: number]; context?: number; claimed?: number; score?: number; tools?: boolean }

function model(id: string, x: Setup = {}): ModelView {
  const [publisher, name] = id.split("/");
  const at = (i: number) => new Date(NOW - i * 60_000).toISOString();
  const probes: Probe[] = [];
  const add = (suite: Probe["suite"], task: string, [ok, failed]: [number, number], bad: string) => {
    for (let i = 0; i < ok + failed; i += 1) {
      probes.push({ modelId: id, suite, task, at: at(i), outcome: i < ok ? "ok" : bad, httpStatus: 200, ttftMs: 100 + i, totalMs: 500, tokensPerSecond: 50, detail: "" });
    }
  };
  add("heartbeat", "count", x.beats ?? [30, 0], "server_error");
  add("agent", "single_tool", x.tasks ?? [13, 0], "bad_arguments");
  add("agent", "multi_step", x.multi ?? [3, 0], "wrong_answer");
  const measurement = (field: string, value: unknown): Measurement => ({ modelId: id, field, value, detail: "", measuredAt: at(0) });
  const fact = (field: string, value: unknown, source: Fact["source"]): Fact => ({ modelId: id, source, field, value, fetchedAt: at(0) });
  return buildView(
    { id, publisher, name, kind: "chat", access: "api", listed: true, firstSeen: at(0), lastSeen: at(0) },
    [...(x.score ? [fact("intelligence", x.score, "epoch")] : []), ...(x.claimed ? [fact("context", x.claimed, "models.dev")] : [])],
    [measurement("tools", x.tools ?? true), ...(x.claimed ? [] : [measurement("context", x.context ?? 262_144)])],
    probes, NOW
  );
}
const verdict = (x: Setup, id = "coding-agent") => evaluate(model("a/m", x), preset(id), thresholds).verdict;

test("the weakest rule decides", () => {
  assert.equal(verdict({}), "recommended");
  assert.equal(verdict({ beats: [27, 3] }), "usable");
  assert.equal(verdict({ beats: [20, 10] }), "avoid");
  assert.equal(verdict({ tasks: [9, 4] }), "avoid");
  assert.equal(verdict({ multi: [2, 1] }), "usable");
  assert.equal(verdict({ claimed: 262_144 }), "usable", "a claimed window is not enough for a recommendation");
  assert.equal(verdict({ context: 65_536 }), "does-not-fit");
  assert.equal(verdict({ tools: false }), "does-not-fit");
});

test("a listed model that is not found is ruled out at once", () => {
  const m = model("a/m", { beats: [0, 0] });
  m.stats.now = { at: "", outcome: "unavailable", ttftMs: null, tool: null, detail: "" };
  assert.equal(evaluate(m, preset("coding-agent"), thresholds).verdict, "avoid");
});

test("few samples are never a good result", () => {
  assert.equal(verdict({ beats: [19, 0] }), "not-enough-data");
  assert.equal(verdict({ tasks: [12, 0] }), "not-enough-data");
  assert.equal(verdict({ multi: [2, 0] }), "not-enough-data");
  assert.equal(verdict({ tasks: [0, 0], multi: [0, 0] }, "fast-chat"), "recommended", "tools do not matter for chat");
});

test("extra wishes are checked too", () => {
  const m = model("a/m");
  assert.equal(evaluate(m, preset("coding-agent"), thresholds, { vision: true }).verdict, "not-enough-data");
  assert.equal(evaluate(m, preset("coding-agent"), thresholds, { freeOnly: true }).verdict, "does-not-fit");
  assert.equal(evaluate(m, preset("coding-agent"), thresholds, { minContext: 500_000 }).verdict, "does-not-fit");
});

test("sorts by verdict, then by the chosen value, with missing values last", () => {
  const models = [model("a/none"), model("b/low", { score: 100 }), model("c/high-but-down", { score: 170, beats: [1, 29] }), model("d/high", { score: 150 })];
  const result = find(models, preset("coding-agent"), thresholds);
  assert.deepEqual(result.results.map((r) => r.model.id), ["d/high", "b/low", "a/none", "c/high-but-down"]);
});

test("offers alternatives from other publishers first", () => {
  const picks = (ids: string[]) => find(ids.map((id, i) => model(id, { score: 200 - i })), preset("coding-agent"), thresholds).picks.map((p) => p.model.id);
  assert.deepEqual(picks(["a/1", "a/2", "b/1", "a/3", "c/1"]), ["a/1", "b/1", "c/1"]);
  assert.deepEqual(picks(["a/1", "a/2", "b/1"]), ["a/1", "b/1", "a/2"]);
  assert.deepEqual(picks(["a/1", "a/2"]), ["a/1", "a/2"]);
  assert.deepEqual(find([model("a/1", { beats: [0, 0] })], preset("coding-agent"), thresholds).picks, []);
});

test("percentiles need enough values", () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(values, 0.5, 5), 50);
  assert.equal(percentile(values, 0.95, 20), 95);
  assert.equal(percentile([1, 2, 3], 0.5, 5), null);
});

test("failures in a row are counted back from the newest check, without our own problems", () => {
  const count = (...outcomes: string[]) => buildView(
    { id: "a/m", publisher: "a", name: "m", kind: "chat", access: "api", listed: true, firstSeen: "", lastSeen: "" }, [], [],
    outcomes.map((outcome, i) => ({ modelId: "a/m", suite: "heartbeat", task: "count", at: new Date(NOW + i * 60_000).toISOString(), outcome, httpStatus: 200, ttftMs: null, totalMs: 1, tokensPerSecond: null, detail: "" })), NOW
  ).stats.failedInARow;
  assert.equal(count(), 0);
  assert.equal(count("timeout", "timeout", "ok"), 0);
  assert.equal(count("ok", "timeout", "server_error", "timeout"), 3);
  assert.equal(count("timeout", "timeout"), 2, "a model that never answered");
  assert.equal(count("ok", "timeout", "network_error", "rate_limited", "timeout", "auth_error"), 2);
});
