import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "../src/db.ts";
import { Limiter } from "../src/limiter.ts";
import { NimClient } from "../src/nim.ts";
import { agentSuite, capabilitySuite, contextSuite, embeddingHeartbeat, heartbeat } from "../src/probes.ts";
import type { Tester } from "../src/probes.ts";
import { allViews } from "../src/view.ts";
import { call, fail, fakeNim, good, say, sloppy } from "./fake.ts";
import type { Behaviour, Fake } from "./fake.ts";

async function withModel<T>(behaviour: Behaviour, work: (t: Tester, fake: Fake) => Promise<T>): Promise<T> {
  const fake = await fakeNim({ "x/m": behaviour });
  const store = new Store(":memory:");
  store.syncModels([{ id: "x/m", publisher: "x", name: "m" }], new Date().toISOString());
  const client = new NimClient({
    baseUrl: `${fake.base}/v1`, apiKey: "k", limiter: new Limiter(60_000), idleTimeoutMs: 10_000, hardTimeoutMs: 20_000, maxRetries429: 0, backoff429Ms: 5
  });
  try {
    return await work({ client, store }, fake);
  } finally {
    store.close();
    await fake.close();
  }
}
const measured = (t: Tester) => Object.fromEntries(t.store.measurements("x/m").map((m) => [m.field, m.value]));
const view = (t: Tester) => allViews(t.store)[0];

test("heartbeat repeats without an option the backend refuses", () => withModel(
  (b, res) => (b.stream_options ? fail(res, 400, "Unknown parameter: stream_options") : say(res, "1 2 3")),
  async (t) => {
    assert.equal(await heartbeat(t, "x/m"), "ok");
    assert.deepEqual(view(t).stats.uptime24h, { ok: 1, total: 1, rate: 1 });
  }
));

test("heartbeat counts an outage but not our own quota", async () => {
  await withModel((_b, res, n) => (n === 1 ? fail(res, 503, "busy") : n === 2 ? fail(res, 429, "Too Many Requests") : say(res, "1 2")), async (t) => {
    for (let i = 0; i < 3; i += 1) await heartbeat(t, "x/m");
    const { uptime24h, failures } = view(t).stats;
    assert.deepEqual(uptime24h, { ok: 1, total: 2, rate: 0.5 });
    assert.deepEqual(failures, { server_error: 1, rate_limited: 1 });
  });
});

test("embedding heartbeat wants a vector", () => withModel((_b, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }], usage: { prompt_tokens: 9 } }));
}, async (t, fake) => {
  assert.equal(await embeddingHeartbeat(t, "x/m"), "ok");
  assert.equal(fake.requests[0].path, "/v1/embeddings");
}));

test("a good model passes every tool task", () => withModel(good, async (t) => {
  assert.equal(await agentSuite(t, "x/m"), "16 of 16 answered tasks correct");
  assert.equal(measured(t).tools, true);
  assert.deepEqual(view(t).stats.tools, { ok: 13, total: 13, rate: 1 });
  assert.deepEqual(view(t).stats.multiStep, { ok: 3, total: 3, rate: 1 });
}));

test("each kind of mistake is named", () => withModel(sloppy, async (t) => {
  await agentSuite(t, "x/m");
  const outcomes = Object.groupBy(t.store.probes({ suite: "agent" }), (p) => p.task);
  assert.ok(outcomes.single_tool!.every((p) => p.outcome === "ok"));
  assert.ok(outcomes.pick_tool!.every((p) => p.outcome === "bad_arguments"));
  assert.ok(outcomes.no_tool!.every((p) => p.outcome === "needless_call"));
  assert.ok(outcomes.multi_step!.every((p) => p.outcome === "no_call"));
  assert.equal(view(t).stats.tools.ok, 5);
}));

test("a backend without tool support is found at once", () => withModel(
  (b, res) => (b.tools ? fail(res, 400, '"auto" tool choice requires --enable-auto-tool-choice') : say(res, "hi")),
  async (t, fake) => {
    await agentSuite(t, "x/m");
    assert.equal(measured(t).tools, false);
    assert.equal(fake.requests.length, 1);
  }
));

test("an outage during the tool test says nothing about tool calling", () => withModel((_b, res) => fail(res, 500, "Internal server error"), async (t, fake) => {
  await agentSuite(t, "x/m");
  assert.deepEqual(measured(t), {});
  assert.equal(view(t).stats.tools.rate, null);
  assert.equal(fake.requests.length, 3, "stops after three failures in a row");
}));

test("a call written as text and a cut-off answer are told apart", async () => {
  await withModel((_b, res) => say(res, '<tool_call>{"name": "get_weather", "arguments": {}}</tool_call>'), async (t) => {
    await agentSuite(t, "x/m");
    assert.equal(t.store.probes()[0].outcome, "text_call");
    assert.equal(measured(t).tools, false);
  });
  await withModel((_b, res) => say(res, "Let me think", { finish: "length" }), async (t) => {
    await agentSuite(t, "x/m");
    assert.equal(t.store.probes()[0].outcome, "truncated");
    assert.equal(measured(t).tools, undefined);
    assert.equal(view(t).stats.tools.total, 0);
  });
});

test("gives reasoning back to a backend that asks for it", () => withModel((b, res, n) => {
  const assistant = b.messages.find((m: { role: string }) => m.role === "assistant");
  if (assistant && assistant.reasoning_content === undefined) return fail(res, 400, "thinking is enabled but reasoning_content is missing");
  return good(b, res, n);
}, async (t) => {
  await agentSuite(t, "x/m");
  assert.equal(view(t).stats.multiStep.rate, 1);
}));

test("capabilities are measured, not believed", async () => {
  await withModel(good, async (t) => {
    await capabilitySuite(t, "x/m", { images: true, tools: true });
    assert.deepEqual(measured(t), {
      structuredOutput: true, parallelTools: true, requiredTool: true, vision: true, reasoning: "can be switched on"
    });
  });
  await withModel((b, res, n) => (b.response_format ? say(res, "Vancouver lies on the coast.") : b.tool_choice ? say(res, "Hello!") : good(b, res, n)), async (t) => {
    await capabilitySuite(t, "x/m", { images: false, tools: true });
    assert.equal(measured(t).structuredOutput, false);
    assert.equal(measured(t).requiredTool, false);
    assert.equal(measured(t).vision, undefined);
  });
  await withModel((_b, res) => fail(res, 502, "bad gateway"), async (t) => {
    assert.equal(await capabilitySuite(t, "x/m", { images: true, tools: true }), "nothing conclusive");
    assert.deepEqual(measured(t), {});
  });
});

const options = { claimed: 262_144, sendLongInput: true };

test("the window is read from the refusal", () => withModel(good, async (t, fake) => {
  await contextSuite(t, "x/m", options);
  assert.equal(measured(t).context, 131_072);
  assert.equal(fake.requests.length, 1);
  assert.equal(view(t).context.basis, "measured");
}));

test("the window is found by search when the refusal names no number", () => withModel((b, res) => {
  const prompt = 7 + (b.messages[0].content.length > 100 ? 1200 : 0);
  return b.max_tokens + prompt > 32_768 ? fail(res, 400, "max_tokens is too large") : say(res, "Hi", { prompt });
}, async (t) => {
  await contextSuite(t, "x/m", options);
  assert.equal(measured(t).context, 32_768);
}));

test("a boundary that ignores the prompt is an output limit", () => withModel(
  (b, res) => (b.max_tokens > 8192 ? fail(res, 400, "max_tokens is too large") : say(res, "Hi")),
  async (t) => {
    await contextSuite(t, "x/m", { ...options, sendLongInput: false });
    assert.deepEqual(measured(t), { outputLimit: 8192 });
  }
));

test("the gateway's own output limit is read, and a long input finds the window", () => withModel((b, res) => {
  if (b.max_tokens > 1_048_576) return fail(res, 400, `Validation: Max tokens must not exceed 1048576, got ${b.max_tokens}`);
  return fail(res, 400, "This model's maximum context length is 262144 tokens. However, your messages resulted in 301020 tokens.");
}, async (t, fake) => {
  assert.equal(await contextSuite(t, "x/m", options), "output limit: 1048576 tokens, context: 262144 tokens");
  assert.deepEqual(measured(t), { context: 262_144, outputLimit: 1_048_576 });
  assert.equal(fake.requests.length, 2);
}));

test("a date with typographic hyphens is a correct answer", () => withModel((b, res) => {
  const lookups = b.messages.filter((m: { role: string }) => m.role === "tool").length;
  if (lookups === 0) return call(res, [["lookup_order", { order_id: "A-1042" }]]);
  if (lookups === 1) return call(res, [["get_shipment", { tracking_number: "TRK-88315" }]]);
  return say(res, "It arrives on **2027\u201102\u201119**.");
}, async (t) => {
  await agentSuite(t, "x/m");
  assert.deepEqual([...new Set(t.store.probes().filter((p) => p.task === "multi_step").map((p) => p.outcome))], ["ok"]);
}));

test("a backend that accepts everything is asked with a long input", async () => {
  const clamp: Behaviour = (b, res) => (b.messages[0].content.length > 100_000
    ? fail(res, 400, "You passed 301000 input tokens and requested 16 output tokens. However, the model's context length is only 202752 tokens")
    : say(res, "Hi"));
  await withModel(clamp, async (t) => {
    await contextSuite(t, "x/m", options);
    assert.equal(measured(t).context, 202_752);
  });
  await withModel(clamp, async (t, fake) => {
    await contextSuite(t, "x/m", { ...options, sendLongInput: false });
    assert.equal(fake.requests.length, 1);
    assert.deepEqual(measured(t), {});
  });
  await withModel((b, res) => {
    if (b.messages[0].content.length > 1000) assert.deepEqual(b.stream_options, { include_usage: true });
    say(res, "OK", { prompt: b.messages[0].content.length > 1000 ? 301_466 : 5 });
  }, async (t) => {
    await contextSuite(t, "x/m", options);
    assert.deepEqual(measured(t), { contextAtLeast: 301_466 });
    assert.equal(view(t).context.basis, "at least");
  });
});

test("a newer test replaces a window that was disproved", () => withModel((b, res, n) => (n === 1
  ? good(b, res, n)
  : say(res, "OK", { prompt: b.messages[0].content.length > 1000 ? 301_466 : 5 })), async (t) => {
  await contextSuite(t, "x/m", options);
  assert.equal(view(t).context.value, 131_072);
  await contextSuite(t, "x/m", options);
  assert.deepEqual([view(t).context.value, view(t).context.basis], [301_466, "at least"]);
}));

test("reasoning that stopped is noticed", () => withModel((_b, res) => say(res, "5 cents"), async (t) => {
  t.store.measure({ modelId: "x/m", field: "reasoning", value: "on by default", detail: "", measuredAt: "2026-01-01T00:00:00.000Z" });
  await capabilitySuite(t, "x/m", { images: false, tools: false });
  assert.equal(measured(t).reasoning, "not seen");
  assert.deepEqual(t.store.changes().map((c) => [c.type, c.oldValue, c.newValue]), [["measured", "on by default", "not seen"]]);
}));

test("the call helper produces what the client expects", () => withModel((_b, res) => call(res, [["lookup_order", {}]]), async (t) => {
  await agentSuite(t, "x/m");
  assert.equal(t.store.probes()[0].outcome, "wrong_tool");
}));
