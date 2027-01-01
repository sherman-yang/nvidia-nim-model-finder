import assert from "node:assert/strict";
import type http from "node:http";
import { test } from "node:test";
import { contextFromCard, inputsFromCard, parseTokens } from "../src/card.ts";
import { loadConfig } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { kindOf, matchByName } from "../src/identity.ts";
import { refresh } from "../src/sources.ts";
import { allViews } from "../src/view.ts";
import { parseCsv, readZipEntry } from "../src/zip.ts";
import { fakeNim, zipOf } from "./fake.ts";

const SCORES = 'Model,Display name,eci,eci_ci_low,eci_ci_high,date\nGLM-5.3-Flash,GLM-5.3-Flash,153.43,151.67,155.3,2026-08-20\n"Nemotron 3 Ultra","Nemotron 3 Ultra",146.85,144.85,148.8,2026-06-04\nBroken,Broken,,,,2026-01-01\n';

const card = (name: string, publisher: string, labels: string[], calls = "1000") => ({
  orgName: "org", name, dateCreated: "2026-09-15T19:46:42.256Z",
  labels: [{ key: "general", values: labels }, { key: "publisher", values: [publisher] }],
  attributes: [{ key: "lastMonthApiInvocationCount", value: calls }]
});

function files(models: Array<Record<string, unknown>>) {
  return {
    "/v1/models": { data: models },
    "/ngc/search/catalog/resources/ENDPOINT": {
      resultPageTotal: 1,
      results: [{ resources: [
        card("glm-5-3-flash", "z-ai", ["Free Endpoint", "Tool Use"], "68534192"),
        card("same-name", "somebody-else", ["Free Endpoint"]),
        { ...card("foreign", "x", []), orgName: "other" }
      ] }]
    },
    "/ngc/endpoints/org/glm-5-3-flash": { artifact: { description: "**Context Length:** 1M tokens\n**Input Types:** Text, Image\nLicense: [MIT](x)" } },
    "/models-dev": { nvidia: { models: { "z-ai/glm-5.3-flash": { tool_call: true, limit: { context: 1_000_000, output: 131_072 }, modalities: { input: ["text", "image"] } } } } },
    "/scores": zipOf("epoch_capabilities_index/eci_scores.csv", SCORES),
    "/aa/language/models/free": {
      pagination: { has_more: false },
      data: [
        { name: "GLM-5.3-Flash (Low)", evaluations: { artificial_analysis_intelligence_index: 20 } },
        { name: "GLM-5.3-Flash (Max)", evaluations: { artificial_analysis_intelligence_index: 29 } },
        { name: "Something else", evaluations: { artificial_analysis_intelligence_index: null } }
      ]
    }
  } as Record<string, unknown>;
}

/** NVIDIA's catalogue as it publishes it for machines: an index, a model page, an API reference. */
const SITE = {
  "/models.md": Buffer.from("- [Proteina](/org/rfd4-proteina.md) — Designs protein backbones\n- [Proteina](/org/rfd4-proteina.md) — listed twice, as NVIDIA does\n"),
  "/org/rfd4-proteina.md": Buffer.from(`---
title: "Proteina"
publisher: "nvidia"
updated: "2026-10-24T00:00:00Z"
description: "Designs protein backbones"
canonical: "https://build.nvidia.com/nvidia/rfd4-proteina"
---

**Context Length:** 32,768 tokens
`),
  "/org/rfd4-proteina/apireference.md": Buffer.from(`- POST \`https://health.api.nvidia.com/v1/biology/proteina/generate\`

### Request body

\`\`\`json
{"schema": {"$ref": "#/components/schemas/Request"}}
\`\`\`

Example:

\`\`\`json
{"length": 100}
\`\`\`
`)
};

async function setup(content: Record<string, unknown>, env: Record<string, string> = {}) {
  // The test changes `content` later, so the fake must hold that same object.
  const fake = await fakeNim({}, Object.assign(content, SITE));
  const config = loadConfig({
    NIM_API_BASE: `${fake.base}/v1`, NIM_SITE_BASE: fake.base, NGC_BASE: `${fake.base}/ngc`, NGC_ORG: "org", MODELS_DEV_URL: `${fake.base}/models-dev`,
    EPOCH_URL: `${fake.base}/scores`, ARTIFICIAL_ANALYSIS_BASE: `${fake.base}/aa`, ...env
  });
  return { fake, config, store: new Store(":memory:") };
}

const GLM = { id: "z-ai/glm-5.3-flash" };
const ULTRA = { id: "nvidia/nemotron-3-ultra-550b-a55b" };

test("joins all sources and keeps every claim with its source", async () => {
  const { fake, config, store } = await setup(files([GLM, ULTRA, { id: "x/same-name" }, GLM]), { ARTIFICIAL_ANALYSIS_API_KEY: "aa" });
  const results = await refresh(store, config);
  await fake.close();
  assert.ok(results.every((r) => r.ok), JSON.stringify(results));
  const views = allViews(store);
  const view = (id: string) => views.find((m) => m.id === id)!;
  const [ultra, other, glm] = [view(ULTRA.id), view("x/same-name"), view(GLM.id)];
  assert.equal(glm.id, GLM.id);
  assert.equal(glm.callStyle, "chat", "a model on the shared list is called with messages");
  assert.deepEqual(glm.context, {
    value: 1_000_000, basis: "claimed", measuredAt: null, detail: "",
    claims: [{ source: "models.dev", value: 1_000_000 }, { source: "nvidia-card", value: 1_048_576 }]
  });
  assert.equal(glm.freeEndpoint, true);
  assert.equal(glm.monthlyCalls, 68_534_192);
  assert.equal(glm.license, "MIT");
  assert.equal(glm.intelligence?.value, 153.43);
  assert.deepEqual(glm.artificialAnalysis, { value: 29, scoredName: "GLM-5.3-Flash (Max)" });
  assert.equal(glm.agentCandidate, true);
  assert.equal(ultra.intelligence?.scoredName, "Nemotron 3 Ultra");
  assert.equal(other.freeEndpoint, null, "a card of another publisher is not used");
  const site = view("nvidia/rfd4-proteina");
  assert.equal(site.title, "Proteina", "a model that is only in the catalogue is listed too");
  assert.equal(site.access, "endpoint");
  assert.equal(site.callStyle, "address", "it is checked at its own address, not with messages");
  assert.deepEqual(site.endpoint, { url: "https://health.api.nvidia.com/v1/biology/proteina/generate", method: "POST", example: '{\n  "length": 100\n}' });
  assert.equal(site.kind, "biology");
  assert.equal(site.context.value, 32_768);
  assert.deepEqual(store.changes(), [], "the first reading is the starting point");
  assert.equal(fake.requests.filter((r) => r.path === "/aa/language/models/free")[0].headers["x-api-key"], "aa");
  store.close();
});

test("notes what came, went and changed, and survives a failing source", async () => {
  const content = files([GLM, ULTRA]);
  const { fake, config, store } = await setup(content);
  await refresh(store, config);
  content["/v1/models"] = { data: [GLM, { id: "new/model-1" }] };
  content["/models-dev"] = { nvidia: { models: { [GLM.id]: { tool_call: true, limit: { context: 262_144 } } } } };
  delete content["/scores"];
  const results = await refresh(store, config);
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => r.source), ["epoch"]);
  const news = store.changes().map((c) => [c.modelId, c.type, c.field, c.oldValue, c.newValue]);
  assert.equal(news.length, 4);
  for (const expected of [
    [ULTRA.id, "removed", "", null, null], ["new/model-1", "added", "", null, null],
    [GLM.id, "claim", "context", 1_000_000, 262_144], [GLM.id, "claim", "maxOutput", 131_072, null]
  ]) assert.ok(news.some((n) => JSON.stringify(n) === JSON.stringify(expected)), JSON.stringify(expected));
  assert.equal(allViews(store).find((m) => m.id === GLM.id)?.intelligence?.value, 153.43, "the earlier score stays");

  content["/v1/models"] = { data: [] };
  assert.equal((await refresh(store, config))[0].ok, false, "an empty list is a failure");
  assert.equal(allViews(store).filter((m) => m.listed).length, 3, "the catalogue still holds its own model");
  content["/v1/models"] = { data: [GLM, ULTRA, { id: "new/model-1" }] };
  await refresh(store, config);
  assert.equal(store.changes()[0].type, "returned");
  await fake.close();
  store.close();
});

test("a source read for the first time brings no news, and a failing catalogue changes no kind", async () => {
  const content = files([GLM]);
  const { fake, config, store } = await setup(content);
  const index = content["/models.md"];
  delete content["/models.md"];
  await refresh(store, config);
  assert.equal(store.models().length, 1);
  content["/models.md"] = index;
  await refresh(store, config);
  assert.equal(store.models().length, 2);
  assert.deepEqual(store.changes(), [], "the model was there before, only our source is new");
  const kinds = store.models().map((m) => [m.id, m.kind, m.access]);
  delete content["/models.md"];
  await refresh(store, config);
  assert.deepEqual(store.models().map((m) => [m.id, m.kind, m.access]), kinds);
  await fake.close();
  store.close();
});

test("the state of a service is matched to its model, whatever prefix it has", async () => {
  const fn = (name: string, status: string) => ({ name, status });
  const { fake, config, store } = await setup({
    ...files([GLM, { id: "x/ai-thing" }, { id: "y/thing" }]),
    "/nvcf/nvcf/functions": { functions: [fn("ai-glm-5-3-flash", "DEGRADED"), fn("ai-glm-5-3-flash", "ACTIVE"), fn("kumo-rfd4-proteina", "INACTIVE"), fn("ai-thing", "ERROR"), fn("shadow-y-thing", "ACTIVE")] }
  }, { NVIDIA_API_KEY: "k", NVCF_BASE: "" });
  let turns = 0;
  await refresh(store, { ...config, nvcfBase: `${fake.base}/nvcf` }, async () => { turns += 1; });
  assert.equal(turns, 2, "both requests with the key wait for their turn");
  await fake.close();
  assert.deepEqual(Object.fromEntries(allViews(store).map((m) => [m.id, m.runtimeStatus])), {
    [GLM.id]: "ACTIVE", "nvidia/rfd4-proteina": "INACTIVE", "x/ai-thing": "ERROR", "y/thing": "ERROR"
  });
  store.close();
});

test("skips names that could smuggle a command into the examples", async () => {
  const bad = ["x/a'; echo INJECTED; echo '", 'x/b"', "x/$(id)", "x/`id`", "x/a b", "x/a\nb", "x/a\n", "x/a\\", ""].map((id) => ({ id }));
  const good = await setup(files([...bad, GLM]));
  assert.ok((await refresh(good.store, good.config)).every((r) => r.ok));
  await good.fake.close();
  assert.deepEqual(good.store.models().map((m) => m.id).filter((id) => id !== "nvidia/rfd4-proteina"), [GLM.id]);

  const onlyBad = await setup(files(bad));
  assert.equal((await refresh(onlyBad.store, onlyBad.config)).find((r) => r.source === "nvidia-list")?.ok, false);
  await onlyBad.fake.close();
  assert.deepEqual(onlyBad.store.models().map((m) => m.id), ["nvidia/rfd4-proteina"], "no unsafe name is kept");
});

test("matches names only when they are unambiguous", () => {
  const match = (ids: string[], names: string[]) => Object.fromEntries(matchByName(ids, names, (n) => n));
  assert.deepEqual(match(["a/glm-5.3-flash"], ["glm-5-3-flash"]), { "a/glm-5.3-flash": "glm-5-3-flash" });
  assert.deepEqual(match(["g/gemma-3-12b-it", "g/gemma-3-4b-it"], ["Gemma 3 12B", "Gemma 3"]), { "g/gemma-3-12b-it": "Gemma 3 12B" });
  assert.deepEqual(match(["n/nemotron-3-ultra-550b-a55b"], ["Nemotron 3 Ultra"]), { "n/nemotron-3-ultra-550b-a55b": "Nemotron 3 Ultra" });
  assert.deepEqual(match(["q/qwen4-35b-a3b"], ["Qwen4-Max", "Qwen4-9B"]), {});
  assert.deepEqual(match(["a/one"], ["One", "one"]), {});
});

test("sorts models into kinds by name", () => {
  assert.equal(kindOf("nvidia/nemotron-3.5-embed-8b"), "embedding");
  assert.equal(kindOf("nvidia/llama-3.1-nemotron-safety-guard-8b-v3"), "safety");
  assert.equal(kindOf("perplexity-ai/pplx-decider-v1.3"), "decision");
  assert.equal(kindOf("moonshotai/kimi-k3.1-pro"), "chat");
  assert.equal(kindOf("nvidia/nemotron-3-nano-omni", ["chat", "PII"], "understands speech"), "chat", "NVIDIA's chat label decides");
  assert.equal(kindOf("nvidia/nvidia-cuopt", ["Route Optimization"], "World-record accuracy"), "science");
  assert.equal(kindOf("nvidia/kumo-tabular", ["Tabular Models"], "classification and regression over tables"), "science");
  assert.equal(kindOf("nvidia/lipsync", ["translation", "dubbing"], "syncs lips in a video to input audio"), "video");
  assert.equal(kindOf("nvidia/nemotron-transcribe", ["Automatic Speech Translation"], "speech transcription and speech translation"), "speech");
  assert.equal(kindOf("nvidia/riva-translate-1_6b", ["Text Translation"]), "translation");
});

test("reads limits from the wordings of real cards", () => {
  const cases: Array<[string, number | null]> = [
    ["**Context Length:** 262,144 tokens", 262_144], ["Context length up to 128K", 131_072], ["Up to 128k tokens context length", 131_072],
    ["Input + Output Token: 128K", 131_072], ["Maximum context length of 1 million tokens", 1_000_000], ["Total input context of 32K tokens", 32_768],
    ["supports up to 1M tokens of context", 1_048_576], ["| **Context Length** | Up to 1M tokens |", 1_048_576], ["1M-token context", 1_048_576],
    ["natively supports context lengths of up to 262,144 tokens", 262_144], ["clips of 20 seconds", null], ["Context length: 12", null]
  ];
  for (const [text, expected] of cases) assert.equal(contextFromCard(text), expected, text);
  assert.equal(parseTokens("1.5M"), 1_572_864);
  assert.deepEqual(inputsFromCard("**Input Type(s):** Text, Images"), ["text", "image"]);
  assert.equal(inputsFromCard("nothing here"), null);
});

test("reads ZIP and CSV, and says what is wrong with them", () => {
  const zip = zipOf("a/b.csv", 'x,y\n"one, ""two""",3\n');
  assert.deepEqual(parseCsv(readZipEntry(zip, "a/b.csv").toString()), [{ x: 'one, "two"', y: "3" }]);
  assert.throws(() => readZipEntry(zip, "missing"), /not in the archive/);
  assert.throws(() => readZipEntry(Buffer.from("<html>"), "x"), /not a ZIP/);
});

test("refuses settings that make no sense", () => {
  assert.throws(() => loadConfig({ NIM_RPM: "60" }), /NIM_RPM must be a number from 1 to 39/);
  assert.throws(() => loadConfig({ PORT: "abc" }), /PORT/);
  for (const host of ["0.0.0.0", "::", "192.168.1.20", "example.com"]) assert.throws(() => loadConfig({ HOST: host }), /HOST must be 127\.0\.0\.1 or localhost/, host);
  assert.equal(loadConfig({}).host, "127.0.0.1");
  assert.equal(loadConfig({ HOST: "localhost" }).host, "localhost");
  assert.equal(loadConfig({}).rpm, 39);
});

test("a key never follows a redirect to another address", async () => {
  const { fake, config, store } = await setup({
    ...files([GLM]),
    "/aa/language/models/free": (_: http.IncomingMessage, response: http.ServerResponse) => { response.writeHead(302, { Location: "/stolen" }); response.end(); }
  }, { ARTIFICIAL_ANALYSIS_API_KEY: "aa" });
  const results = await refresh(store, config);
  await fake.close();
  assert.equal(results.find((r) => r.source === "artificial-analysis")?.ok, false);
  assert.equal(fake.requests.some((r) => r.path === "/stolen"), false);
});
