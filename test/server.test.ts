import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { Limiter } from "../src/limiter.ts";
import { Monitor } from "../src/monitor.ts";
import { NimClient } from "../src/nim.ts";
import { loadRules } from "../src/rules.ts";
import { createServer } from "../src/server.ts";
import { readSettings } from "../src/settings.ts";
import { fail, fakeNim, good } from "./fake.ts";
import type { Behaviour, Fake } from "./fake.ts";
import { sse, delta } from "./fake.ts";

interface Running { port: number; monitor: Monitor; store: Store; fake: Fake }

async function run(work: (r: Running) => Promise<void>, { key = "k", models = { "x/chat": good } as Record<string, Behaviour> } = {}): Promise<void> {
  const fake = await fakeNim(models, {
    "/models-dev": { nvidia: { models: { "x/chat": { tool_call: true, limit: { context: 131_072 }, modalities: { input: ["text"] } } } } }
  });
  const config = loadConfig({
    NVIDIA_API_KEY: key, NIM_API_BASE: `${fake.base}/v1`, NIM_SITE_BASE: fake.base, NVCF_BASE: `${fake.base}/nvcf`,
    NGC_BASE: `${fake.base}/ngc`, MODELS_DEV_URL: `${fake.base}/models-dev`, EPOCH_URL: `${fake.base}/scores`
  });
  const store = new Store(":memory:");
  const client = new NimClient({ ...config, baseUrl: config.nimBase, limiter: new Limiter(60_000), backoff429Ms: 5 });
  const monitor = new Monitor(store, client, config);
  const server = createServer({ store, monitor, client, config, rules: loadRules() });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await work({ port: (server.address() as AddressInfo).port, monitor, store, fake });
  } finally {
    await monitor.whenIdle();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await fake.close();
  }
}

/** Plain http, because fetch does not let a test set the Host header. */
function request(port: number, path: string, { method = "GET", headers = {}, body = "" }: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; json: any; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ port, host: "127.0.0.1", path, method, headers }, async (response) => {
      let text = "";
      for await (const chunk of response) text += chunk;
      let json: unknown = null;
      try { json = JSON.parse(text); } catch { /* a page, not data */ }
      resolve({ status: response.statusCode ?? 0, json, headers: response.headers });
    });
    r.on("error", reject);
    r.end(body);
  });
}
const post = (port: number, path: string, data: unknown, headers: Record<string, string> = {}) =>
  request(port, path, { method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json", ...headers } });

test("serves the page and nothing outside of it", () => run(async ({ port }) => {
  const page = await request(port, "/");
  assert.equal(page.status, 200);
  assert.match(String(page.headers["content-security-policy"]), /default-src 'self'/);
  for (const path of ["/app.js", "/i18n.js", "/sort.js", "/zh.js", "/styles.css", "/icon.svg"]) assert.equal((await request(port, path)).status, 200, path);
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/data/history.sqlite"]) assert.equal((await request(port, path)).status, 404, path);
}));

test("refuses other websites, other host names and forms", () => run(async ({ port, monitor }) => {
  assert.equal((await request(port, "/api/status", { headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await post(port, "/api/test", { models: ["x/chat"], suite: "all" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await request(port, "/api/refresh", { method: "POST", body: "{}", headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal(monitor.jobs().length, 0);
}));

test("tests a model on request and explains the result", () => run(async ({ port, monitor }) => {
  assert.equal((await post(port, "/api/refresh", {})).status, 200);
  assert.equal((await post(port, "/api/test", { models: ["x/chat"], suite: "nope" })).status, 400);
  assert.equal((await post(port, "/api/test", { models: ["x/chat", "x/none"], suite: "all" })).status, 404);
  const jobs = await post(port, "/api/test", { models: ["x/chat"], suite: "all" });
  assert.deepEqual(jobs.json.map((j: { suite: string }) => j.suite), ["quick", "agent", "capability", "context"]);
  assert.equal((await post(port, "/api/test", { models: ["x/chat"], suite: "agent" })).json[0].id, jobs.json[1].id, "a waiting test is not queued twice");
  await monitor.whenIdle();
  assert.ok(monitor.jobs().every((j) => j.state === "done"), JSON.stringify(monitor.jobs()));
  const detail = (await request(port, "/api/model?id=x%2Fchat")).json;
  assert.equal(detail.model.context.value, 131_072);
  assert.equal(detail.tasks.multi_step.ok, 3);
  assert.equal(detail.heartbeats.length, 0, "a test by hand is no uptime sample");
  assert.deepEqual([detail.model.stats.uptime.total, detail.model.stats.now.outcome, detail.model.stats.now.tool], [0, "ok", "ok"]);
  assert.match(detail.snippets[0].code, /\$NVIDIA_API_KEY/);
  const found = (await request(port, "/api/find?preset=tool-agent")).json;
  assert.equal(found.results[0].verdict, "not-enough-data");
  assert.equal(found.results[0].reasons.find((r: { text: string }) => r.text.startsWith("Uptime")).text, "Uptime: 0 of 20 needed samples");
  assert.equal((await request(port, "/api/find?minContext=many")).status, 400);
}));

test("shows data without a key, but tests nothing", () => run(async ({ port, monitor, fake }) => {
  await monitor.tick();
  await monitor.whenIdle();
  assert.equal((await request(port, "/api/status")).json.keySet, false);
  assert.equal((await request(port, "/api/models")).json.length, 1);
  assert.equal((await post(port, "/api/test", { models: ["x/chat"], suite: "all" })).status, 409);
  assert.ok(fake.requests.every((r) => r.path !== "/v1/chat/completions"));
}, { key: "" }));

test("a provoked refusal is not listed as a problem", () => run(async ({ port, store }) => {
  store.syncModels([{ id: "x/chat", publisher: "x", name: "chat" }], new Date().toISOString());
  const probe = { modelId: "x/chat", at: new Date().toISOString(), httpStatus: 400, ttftMs: null, totalMs: 5, tokensPerSecond: null, detail: "" };
  store.addProbe({ ...probe, suite: "context", task: "huge_output", outcome: "request_error" });
  store.addProbe({ ...probe, suite: "context", task: "long_input", outcome: "timeout" });
  store.addProbe({ ...probe, suite: "heartbeat", task: "count", outcome: "request_error" });
  const { json } = await request(port, "/api/model?id=x/chat");
  assert.deepEqual(json.recentFailures.map((p: { suite: string; outcome: string }) => [p.suite, p.outcome]), [["heartbeat", "request_error"], ["context", "timeout"]]);
}));

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

test("nothing is tested after the start until automatic tests are switched on", () => run(async ({ port, monitor, fake }) => {
  await monitor.tick();
  assert.equal((await post(port, "/api/automatic", { on: true })).status, 409, "no model is picked");
  assert.equal((await post(port, "/api/settings", { watch: ["x/chat"] })).status, 200);
  await monitor.tick();
  await monitor.whenIdle();
  assert.equal(monitor.jobs().length, 0);
  assert.ok(fake.requests.every((r) => r.path !== "/v1/chat/completions"));

  assert.equal((await post(port, "/api/automatic", { on: true })).json.automatic, true);
  await monitor.whenIdle();
  assert.deepEqual(monitor.jobs().map((j) => [j.modelId, j.suite]), [["x/chat", "heartbeat"]], "the other model was not picked");
  await monitor.tick();
  await monitor.whenIdle();
  assert.deepEqual(monitor.jobs().map((j) => j.suite).sort(), ["agent", "capability", "context", "heartbeat"]);
  await monitor.tick();
  assert.equal(monitor.jobs().length, 4, "nothing is due again");
  await monitor.tick(Date.now() + 30 * MINUTE);
  await monitor.whenIdle();
  assert.equal(monitor.jobs().length, 5);

  assert.equal((await post(port, "/api/automatic", { on: false })).json.automatic, false);
  await monitor.tick(Date.now() + 90 * MINUTE);
  assert.equal(monitor.jobs().length, 5);
}, { models: { "x/chat": good, "x/other": good } }));

test("an interval of zero switches one kind of test off, and a refused key goes no deeper", async () => {
  await run(async ({ port, monitor }) => {
    await monitor.tick();
    await post(port, "/api/settings", { watch: ["x/chat"], every: { tools: 0, capabilities: 0 } });
    monitor.setAutomatic(true);
    await monitor.whenIdle();
    await monitor.tick();
    await monitor.whenIdle();
    assert.deepEqual(monitor.jobs().map((j) => j.suite), ["heartbeat"]);
  });
  await run(async ({ monitor, port }) => {
    await monitor.tick();
    await post(port, "/api/settings", { watch: ["x/chat"] });
    monitor.setAutomatic(true);
    await monitor.whenIdle();
    await monitor.tick();
    await monitor.whenIdle();
    assert.deepEqual(monitor.jobs().map((j) => j.suite), ["heartbeat"]);
    assert.equal((await request(port, "/api/status")).json.keyRefused, true);
  }, { models: { "x/chat": (_b, res) => fail(res, 401, "Unauthorized") } });
});

test("Stop drops waiting tests and ends a running one before its next request", () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const slow: Behaviour = async (body, res, count) => { await held; await good(body, res, count); };
  const names = Array.from({ length: 10 }, (_, i) => `x/m${i}`);
  return run(async ({ port, monitor, fake }) => {
    await monitor.tick();
    await post(port, "/api/test", { models: names, suite: "agent" });
    const chats = () => fake.requests.filter((r) => r.path === "/v1/chat/completions").length;
    while (chats() < 8) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual([monitor.jobs().filter((j) => j.state === "running").length, monitor.jobs().filter((j) => j.state === "waiting").length], [8, 2]);
    await post(port, "/api/stop", {});
    release();
    await monitor.whenIdle();
    assert.ok(monitor.jobs().every((j) => j.state === "stopped"));
    assert.equal(chats(), 8);
  }, { models: Object.fromEntries(names.map((n) => [n, slow])) });
});

test("the choices are checked and remembered, but not that tests were running", () => run(async ({ port, monitor, store }) => {
  await monitor.tick();
  for (const wrong of [{ watch: ["x/none"] }, { watch: "x/chat" }, { every: { availability: 7 } }, { every: { sleep: 5 } }, { keepDays: 2 }]) {
    assert.equal((await post(port, "/api/settings", wrong)).status, 400, JSON.stringify(wrong));
  }
  assert.deepEqual(readSettings(store), { watch: [], every: { availability: 30, tools: 1440, capabilities: 10_080 }, keepDays: 14 });
  const often = await post(port, "/api/settings", { every: { tools: 180, capabilities: 1440 } });
  assert.deepEqual([often.json.settings.every.tools, often.json.settings.every.capabilities], [180, 1440]);
  const { json } = await post(port, "/api/settings", { watch: ["x/chat"], every: { availability: 5, tools: 1440, capabilities: 10_080 }, keepDays: 30 });
  assert.deepEqual(json.settings, { watch: ["x/chat"], every: { availability: 5, tools: 1440, capabilities: 10_080 }, keepDays: 30 });
  assert.equal(json.requestsPerDay, 288 + 22 + 2);
  assert.deepEqual(readSettings(store), json.settings);
  monitor.setAutomatic(true);
  await monitor.whenIdle();
  monitor.close();
  monitor.open();
  assert.equal(monitor.automatic, false);
  monitor.close();
}));

test("old results are counted first and then deleted, and no figure uses them", () => run(async ({ port, monitor, store }) => {
  await monitor.tick();
  const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  const probe = { modelId: "x/chat", suite: "heartbeat" as const, task: "count", outcome: "ok", httpStatus: 200, ttftMs: 5, totalMs: 5, tokensPerSecond: null, detail: "" };
  for (const days of [0.5, 2, 5, 20]) store.addProbe({ ...probe, at: at(days) });
  store.measure({ modelId: "x/chat", field: "context", value: 65_536, detail: "", measuredAt: at(2) });
  const model = async () => (await request(port, "/api/models")).json[0];
  assert.equal((await model()).stats.uptime.total, 3, "twenty days are more than the fourteen that are kept");
  assert.deepEqual([(await model()).context.value, (await model()).context.basis], [65_536, "measured"]);
  assert.equal((await request(port, "/api/plan?keepDays=1")).json.olderThanKeep, 4);
  assert.equal(store.probes().length, 4, "asking deletes nothing");
  await post(port, "/api/settings", { keepDays: 1 });
  assert.equal(store.probes().length, 1);
  assert.deepEqual([(await model()).context.value, (await model()).context.basis], [131_072, "claimed"]);
  assert.equal((await post(port, "/api/clear", { model: "x/none" })).status, 404);
  assert.equal((await post(port, "/api/clear", { model: "x/chat" })).json.deleted, 1);
  assert.equal((await model()).stats.uptime.total, 0);
}));

test("a removed model disappears at once and its data a day later", () => {
  const models: Record<string, Behaviour> = { "x/chat": good, "x/old": good };
  return run(async ({ port, monitor, store }) => {
    await monitor.tick();
    await post(port, "/api/settings", { watch: ["x/chat", "x/old"] });
    await post(port, "/api/test", { models: ["x/old"], suite: "quick" });
    await monitor.whenIdle();
    delete models["x/old"];
    await monitor.refresh();
    monitor.setAutomatic(true);
    await monitor.whenIdle();
    assert.deepEqual(readSettings(store).watch, ["x/chat"]);
    assert.deepEqual((await request(port, "/api/table")).json.map((r: { model: { id: string } }) => r.model.id), ["x/chat"]);
    assert.deepEqual(monitor.cleanUp(Date.now() + 0.9 * DAY).models, []);
    assert.deepEqual(monitor.cleanUp(Date.now() + 1.1 * DAY).models, ["x/old"]);
    assert.equal(store.probes({ modelId: "x/old" }).length + store.facts("x/old").length, 0);
    assert.deepEqual(store.changes().map((c) => [c.modelId, c.type]), [["x/old", "removed"]]);
    monitor.setAutomatic(false);

    // An unreadable list removes nothing.
    delete models["x/chat"];
    await monitor.refresh();
    assert.deepEqual(store.models().map((m) => [m.id, m.listed]), [["x/chat", true]]);
  }, { models });
});

test("asks NVIDIA about a name that is gone, and remembers the day", () => run(async ({ port, fake, store }) => {
  const ask = (name: string) => post(port, "/api/lookup", { name });
  const chats = () => fake.requests.filter((r) => r.path === "/v1/chat/completions").length;
  assert.deepEqual((({ state, endedOn }) => [state, endedOn])((await ask("old/one")).json), ["retired", "2026-09-14"]);
  assert.equal((await ask("never/heard-of")).json.state, "unknown");
  assert.equal((await ask("x/hidden")).json.state, "answers");
  assert.equal((await ask("no slash")).status, 400);
  const sent = chats();

  assert.equal((await request(port, "/api/lookup?name=old/one")).status, 404, "a plain link asks nothing");
  for (const site of ["cross-site", "same-site"]) assert.equal((await request(port, "/api/status", { headers: { "Sec-Fetch-Site": site } })).status, 403, site);
  assert.equal((await request(port, "/", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 200, "a link to the page itself works");
  assert.equal(chats(), sent);

  const names = async () => (await request(port, "/api/retired")).json.map((r: { name: string }) => r.name);
  assert.ok((await names()).includes("old/one"));
  assert.ok((await names()).includes("deepseek-ai/deepseek-v4-pro"), "names that came with the app");
  store.syncModels([{ id: "old/one", publisher: "old", name: "one" }], new Date().toISOString());
  assert.ok(!(await names()).includes("old/one"), "a model that is offered again is not called retired");
}, {
  models: {
    "old/one": (_b, res) => fail(res, 410, "The model 'old/one' has reached its end of life on 2026-09-14T08:00:00Z and is no longer available."),
    "x/hidden": (_b, res) => sse(res, [delta({ content: "Hi" }, "stop")])
  }
}));

test("a model with its own address gets an address check that counts for nothing", () => run(async ({ port, monitor, store, fake }) => {
  const at = new Date().toISOString();
  store.syncModels([{ id: "x/own", publisher: "x", name: "own" }, { id: "x/file", publisher: "x", name: "file" }], at);
  store.setShape("x/own", "biology", "endpoint");
  store.setShape("x/file", "biology", "none");
  store.syncFacts("nvidia-site", new Map([["x/own", { endpointUrl: `${fake.base}/v1/own/run`, endpointMethod: "POST" }]]), at, new Set());
  assert.equal((await post(port, "/api/test", { models: ["x/own"], suite: "check" })).status, 200);
  assert.equal((await post(port, "/api/test", { models: ["x/file"], suite: "check" })).status, 400, "a download has nothing to test");
  await monitor.whenIdle();
  const { model, heartbeats } = (await request(port, "/api/model?id=x/own")).json;
  assert.deepEqual([model.stats.now.outcome, model.stats.uptime.total, heartbeats.length], ["unavailable", 0, 1]);
  assert.deepEqual(fake.requests.filter((r) => r.path === "/v1/own/run").map((r) => r.body), [{}]);
}));

test("a list that could not be read is tried again after 15 minutes", () => run(async ({ monitor, fake }) => {
  const reads = () => fake.requests.filter((r) => r.path === "/models.md").length;
  await monitor.tick();
  assert.equal(reads(), 1);
  await monitor.tick(Date.now() + 5 * 60_000);
  assert.equal(reads(), 1);
  await monitor.tick(Date.now() + 16 * 60_000);
  assert.equal(reads(), 2);
}));

test("the table judges every kind of model for one purpose", () => run(async ({ port, monitor }) => {
  await monitor.tick();
  const any = (await request(port, "/api/table")).json;
  assert.deepEqual(any[0].reasons.map((r: { text: string }) => r.text), ["Uptime: 0 of 20 needed samples"]);
  const agent = (await request(port, "/api/table?purpose=coding-agent")).json;
  assert.ok(agent[0].reasons.some((r: { text: string }) => r.text.startsWith("Multi-step")));
}));
