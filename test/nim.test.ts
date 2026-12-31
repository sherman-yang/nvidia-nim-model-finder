import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyHttpError, contextFromError, saysToolsUnsupported, shorten } from "../src/errors.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/db.ts";
import { Limiter } from "../src/limiter.ts";
import { NimClient } from "../src/nim.ts";
import type { NimClientOptions } from "../src/nim.ts";
import { call, delta, fail, fakeNim, say, sse } from "./fake.ts";
import type { Behaviour } from "./fake.ts";

async function ask(behaviour: Behaviour, options: Partial<NimClientOptions> = {}) {
  const fake = await fakeNim({ m: behaviour });
  try {
    const client = new NimClient({
      baseUrl: `${fake.base}/v1`, apiKey: "test-key", limiter: new Limiter(60_000), idleTimeoutMs: 300, hardTimeoutMs: 2000,
      maxRetries429: 1, backoff429Ms: 20, ...options
    });
    return { r: await client.chat({ model: "m", messages: [{ role: "user", content: "Hi" }] }), fake };
  } finally {
    await fake.close();
  }
}

test("puts a streamed answer together", async () => {
  const { r, fake } = await ask((_b, res) => say(res, "Hello from the model", { reasoning: "hmm" }));
  assert.equal(r.outcome, "ok");
  assert.equal(r.content, "Hello from the model");
  assert.equal(r.reasoning, "hmm");
  assert.equal(r.finishReason, "stop");
  assert.equal(r.completionTokens, 100);
  assert.ok(r.ttftMs !== null && r.ttftMs <= r.totalMs);
  assert.equal(fake.requests[0].body.stream, true);
  assert.equal(fake.requests[0].headers.authorization, "Bearer test-key");
});

test("puts split tool calls together", async () => {
  const { r } = await ask((_b, res) => call(res, [["a", { x: 1 }], ["b", { text: "two words" }]]));
  assert.deepEqual(r.toolCalls.map((c) => [c.function.name, JSON.parse(c.function.arguments)]), [["a", { x: 1 }], ["b", { text: "two words" }]]);
});

test("reads events whose bytes arrive in odd pieces", async () => {
  const { r } = await ask(async (_b, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const bytes = Buffer.from(`data: ${JSON.stringify(delta({ content: "température 你好" }, "stop"))}\r\n\r\ndata: [DONE]\r\n\r\n`);
    for (let i = 0; i < bytes.length; i += 7) {
      res.write(bytes.subarray(i, i + 7));
      await new Promise((resolve) => setImmediate(resolve));
    }
    res.end();
  });
  assert.equal(r.outcome, "ok");
  assert.equal(r.content, "température 你好");
});

test("accepts a backend that ignores streaming", async () => {
  const { r } = await ask((_b, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "Hi" }, finish_reason: "stop" }] }));
  });
  assert.equal(r.outcome, "ok");
  assert.equal(r.content, "Hi");
});

const cases: Array<[string, string, Behaviour]> = [
  ["a stream without an end", "broken_stream", (_b, res) => sse(res, [delta({ content: "Hel" })], { done: false })],
  ["a connection cut in the middle", "broken_stream", (_b, res) => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(`data: ${JSON.stringify(delta({ content: "x" }))}\n\n`, () => res.destroy()); }],
  ["a finished answer without content", "empty", (_b, res) => sse(res, [delta({}, "stop")])],
  ["an error inside the stream", "server_error", (_b, res) => sse(res, [{ error: { message: "EngineCore encountered an issue" } }])],
  ["no worker left", "server_error", (_b, res) => fail(res, 503, "All workers are busy")],
  ["a queued request", "server_error", (_b, res) => { res.writeHead(202); res.end(); }],
  ["a missing model", "unavailable", (_b, res) => fail(res, 404, "not found")],
  ["a refused key", "auth_error", (_b, res) => fail(res, 401, "Unauthorized")],
  ["silence", "timeout", () => {}],
  ["a dropped connection while the host is up", "server_error", (_b, res) => { res.destroy(); }]
];
for (const [name, outcome, behaviour] of cases) {
  test(`${name} is ${outcome}`, async () => assert.equal((await ask(behaviour)).r.outcome, outcome));
}

test("a host that cannot be reached is our problem, not the model's", async () => {
  const { r } = await ask(() => {}, { baseUrl: "http://127.0.0.1:9/v1" });
  assert.equal(r.outcome, "network_error");
});

test("waits and repeats after 429, then gives up", async () => {
  const recovers = await ask((_b, res, n) => (n === 1 ? fail(res, 429, "Too Many Requests") : say(res, "ok")));
  assert.equal(recovers.r.outcome, "ok");
  const never = await ask((_b, res) => fail(res, 429, "Too Many Requests"));
  assert.equal(never.r.outcome, "rate_limited");
  assert.equal(never.fake.requests.length, 2);
});

test("the limiter keeps its distance and honours a pause", async () => {
  const limiter = new Limiter(1200); // 50 ms
  const start = performance.now();
  await Promise.all([limiter.reserve(), limiter.reserve(), limiter.reserve()]);
  assert.ok(performance.now() - start >= 95);
  const waiting = limiter.reserve();
  limiter.backoff(150);
  const before = performance.now();
  await waiting;
  assert.ok(performance.now() - before >= 140);
});

test("two processes share one limit and one pause", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nim-finder-"));
  const stores = [new Store(path.join(folder, "h.sqlite")), new Store(path.join(folder, "h.sqlite"))];
  const [a, b] = stores.map((store) => new Limiter(1200, store)); // 50 ms
  const start = performance.now();
  await Promise.all([a.reserve(), b.reserve(), a.reserve(), b.reserve()]);
  assert.ok(performance.now() - start >= 145);
  a.backoff(150);
  const before = performance.now();
  await b.reserve();
  assert.ok(performance.now() - before >= 140);
  for (const store of stores) store.close();
  fs.rmSync(folder, { recursive: true });
});

test("reads the deployed window from every known wording", () => {
  assert.equal(contextFromError("max_tokens=99999999 cannot be greater than max_model_len=max_total_tokens=262144."), 262144);
  assert.equal(contextFromError("This model's maximum context length is 262144 tokens and your request has 13 input tokens"), 262144);
  assert.equal(contextFromError("However, the model's context length is only 202752 tokens"), 202752);
  assert.equal(contextFromError("Input length 597 exceeds maximum allowed token size 512"), 512);
  assert.equal(contextFromError("max_tokens is too large: 99999999"), null);
});

test("keeps the account and the key out of stored errors", () => {
  assert.equal(shorten("Function 'ab-12': Not found for account 'AbCdEfGh1234567890_-xyzXYZ'"), "Function 'ab-12': Not found for this account");
  assert.equal(shorten("invalid key nvapi-abc_DEF-123"), "invalid key nvapi-…");
});

test("tells a refused tool field from other refusals", () => {
  assert.ok(saysToolsUnsupported('"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set'));
  assert.ok(saysToolsUnsupported("This model does not support tools"));
  assert.ok(!saysToolsUnsupported("max_tokens must be positive"));
  assert.equal(classifyHttpError(400, "bad value"), "request_error");
  assert.equal(classifyHttpError(400, "Function id 'x': DEGRADED function cannot be invoked"), "server_error");
  assert.equal(classifyHttpError(400, "The model `x` does not exist"), "unavailable");
});
