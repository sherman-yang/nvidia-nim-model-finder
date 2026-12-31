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
import { fail, fakeNim, good } from "./fake.ts";
import type { Behaviour, Fake } from "./fake.ts";

interface Running { port: number; monitor: Monitor; store: Store; fake: Fake }

async function run(work: (r: Running) => Promise<void>, { key = "k", models = { "x/chat": good } as Record<string, Behaviour> } = {}): Promise<void> {
  const fake = await fakeNim(models, {
    "/models-dev": { nvidia: { models: { "x/chat": { tool_call: true, limit: { context: 131_072 }, modalities: { input: ["text"] } } } } }
  });
  const config = loadConfig({
    NVIDIA_API_KEY: key, NIM_API_BASE: `${fake.base}/v1`, NGC_BASE: `${fake.base}/ngc`, MODELS_DEV_URL: `${fake.base}/models-dev`, EPOCH_URL: `${fake.base}/scores`
  });
  const store = new Store(":memory:");
  const client = new NimClient({ ...config, baseUrl: config.nimBase, limiter: new Limiter(60_000), backoff429Ms: 5 });
  const monitor = new Monitor(store, client, config);
  const server = createServer({ store, monitor, config, rules: loadRules() });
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
  for (const path of ["/app.js", "/styles.css", "/icon.svg"]) assert.equal((await request(port, path)).status, 200, path);
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/data/history.sqlite"]) assert.equal((await request(port, path)).status, 404, path);
}));

test("refuses other websites, other host names and forms", () => run(async ({ port, monitor }) => {
  assert.equal((await request(port, "/api/status", { headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await post(port, "/api/test", { model: "x/chat", suite: "all" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await request(port, "/api/refresh", { method: "POST", body: "{}", headers: { "Content-Type": "text/plain" } })).status, 415);
  assert.equal(monitor.jobs().length, 0);
}));

test("tests a model on request and explains the result", () => run(async ({ port, monitor }) => {
  assert.equal((await post(port, "/api/refresh", {})).status, 200);
  assert.equal((await post(port, "/api/test", { model: "x/chat", suite: "nope" })).status, 400);
  assert.equal((await post(port, "/api/test", { model: "x/none", suite: "all" })).status, 404);
  const jobs = await post(port, "/api/test", { model: "x/chat", suite: "all" });
  assert.deepEqual(jobs.json.map((j: { suite: string }) => j.suite), ["heartbeat", "agent", "capability", "context"]);
  assert.equal((await post(port, "/api/test", { model: "x/chat", suite: "agent" })).json[0].id, jobs.json[1].id, "a waiting test is not queued twice");
  await monitor.whenIdle();
  assert.ok(monitor.jobs().every((j) => j.state === "done"), JSON.stringify(monitor.jobs()));
  const detail = (await request(port, "/api/model?id=x%2Fchat")).json;
  assert.equal(detail.model.context.value, 131_072);
  assert.equal(detail.tasks.multi_step.ok, 3);
  assert.equal(detail.heartbeats.length, 1);
  assert.match(detail.snippets[0].code, /\$NVIDIA_API_KEY/);
  const found = (await request(port, "/api/find?preset=tool-agent")).json;
  assert.equal(found.results[0].verdict, "not-enough-data");
  assert.equal(found.results[0].reasons.find((r: { text: string }) => r.text.startsWith("Uptime")).text, "Uptime, 7 days: 1 of 20 needed samples");
  assert.equal((await request(port, "/api/find?minContext=many")).status, 400);
}));

test("shows data without a key, but tests nothing", () => run(async ({ port, monitor, fake }) => {
  await monitor.tick();
  await monitor.whenIdle();
  assert.equal((await request(port, "/api/status")).json.keySet, false);
  assert.equal((await request(port, "/api/models")).json.length, 1);
  assert.equal((await post(port, "/api/test", { model: "x/chat", suite: "all" })).status, 409);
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

test("the regular tests start with a heartbeat and go deeper only when it is fine", async () => {
  await run(async ({ monitor }) => {
    await monitor.tick();
    await monitor.whenIdle();
    assert.deepEqual(monitor.jobs().map((j) => j.suite), ["heartbeat"]);
    await monitor.tick();
    await monitor.whenIdle();
    assert.deepEqual(monitor.jobs().map((j) => j.suite).sort(), ["agent", "capability", "context", "heartbeat"]);
    await monitor.tick();
    assert.equal(monitor.jobs().length, 4, "nothing is due again");
    await monitor.tick(Date.now() + 30 * 60_000);
    await monitor.whenIdle();
    assert.equal(monitor.jobs().length, 5);
  });
  await run(async ({ monitor, port }) => {
    for (let i = 0; i < 2; i += 1) {
      await monitor.tick();
      await monitor.whenIdle();
    }
    assert.deepEqual(monitor.jobs().map((j) => j.suite), ["heartbeat"]);
    assert.equal((await request(port, "/api/status")).json.keyRefused, true);
  }, { models: { "x/chat": (_b, res) => fail(res, 401, "Unauthorized") } });
});
