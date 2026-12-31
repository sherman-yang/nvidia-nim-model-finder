import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { isApiAddress, parseApiReference, parseCard, parseIndex } from "../src/catalog.ts";
import { snippets } from "../src/snippets.ts";
import { callStyleOf } from "../src/view.ts";
import type { ModelView } from "../src/view.ts";

const NIM = "https://integrate.api.nvidia.com/v1";
const page = (url: string, example = "{}", method = "POST") => `- ${method} \`${url}\`\n\n### Request body\n\n\`\`\`json\n${example}\n\`\`\`\n`;
const model = (example: string | null, method = "POST") => ({
  id: "x/y", callStyle: "address", cardUrl: "https://build.nvidia.com/x/y", endpoint: { url: "https://health.api.nvidia.com/v1/run", method, example }
}) as ModelView;
/** Runs the example in a real shell, with a curl that only prints what it was given. */
const shell = (code: string) => execFileSync("bash", ["-c", `curl() { printf '[%s]\\n' "$@"; }\n${code}`], { encoding: "utf8" });

test("accepts only plain addresses of NVIDIA or of the API in use", () => {
  for (const url of [`${NIM}/chat/completions`, "https://health.api.nvidia.com/v1/biology/arc/evo2-40b/generate"]) assert.ok(isApiAddress(url, NIM), url);
  for (const url of [`${NIM}/x;echo\${IFS}hi;#`, `${NIM}/x'`, `${NIM}/$(id)`, "https://evil.example/v1/x", "https://health.api.nvidia.com.evil.example/x", "http://health.api.nvidia.com/x"]) {
    assert.ok(!isApiAddress(url, NIM), url);
    assert.equal(parseApiReference(page(url), NIM), null, url);
  }
});

test("reads the index, a model page and the route that takes a request", () => {
  assert.deepEqual(parseIndex("- [A](/org/a.md) — first\n- [A](/org/a.md)\n- [B](/org/../b.md) — bad\n- [C](/other/c.md)\n", "org"), [{ slug: "a", title: "A", description: "first" }]);
  const card = parseCard('---\ntitle: "T"\ncanonical: "https://build.nvidia.com/pub/name"\nupdated: "2026-10-24T00:00:00Z"\n---\nText', "slug");
  assert.deepEqual([card?.publisher, card?.name, card?.updated], ["pub", "name", "2026-10-24"]);
  assert.equal(parseCard('---\npublisher: "a b"\n---\n', "slug"), null);
  const api = parseApiReference(`${page("https://ai.api.nvidia.com/v1/models", "{}", "GET")}\n${page("https://ai.api.nvidia.com/v1/predict", '{"model": "x/y", "n": 1}')}`, NIM);
  assert.deepEqual([api?.method, api?.url, api?.modelId], ["POST", "https://ai.api.nvidia.com/v1/predict", "x/y"]);
});

test("the documented route decides how a model is called", () => {
  assert.equal(callStyleOf("api", `${NIM}/chat/completions`, null, "safety"), "chat");
  assert.equal(callStyleOf("api", `${NIM}/embeddings`, null, "chat"), "embed");
  assert.equal(callStyleOf("endpoint", "https://ai.api.nvidia.com/v1/x", null, "chat"), "address");
  assert.equal(callStyleOf("none", null, null, "chat"), "none");
  assert.equal(callStyleOf("api", null, null, "embedding"), "embed");
});

test("an example can only ever call curl, whatever text it carries", () => {
  const text = `it's "fine"; $(echo INJECTED) \`echo INJECTED\` '; echo INJECTED; echo '`;
  const out = shell(snippets(model(JSON.stringify({ text })))[0].code);
  assert.deepEqual(JSON.parse(out.slice(out.lastIndexOf("[{") + 1, out.lastIndexOf("]"))), { text });
  assert.ok(out.startsWith("[https://health.api.nvidia.com/v1/run]"));
  assert.doesNotMatch(out, /^INJECTED/m);
});

test("the Python example is Python, not JSON", () => {
  const python = snippets(model('{"a": true, "b": [false, null], "c": {"d": "true"}, "e": []}'))[1].code;
  for (const part of ['"a": True,', "False,", "None,", '"d": "true",', '"e": [],']) assert.ok(python.includes(part), part);
  assert.match(snippets(model(null))[1].code, /^# Fill in the request/);
  assert.deepEqual(snippets(model(null, "GET")).map((s) => s.id), ["curl"]);
  assert.deepEqual(snippets({ ...model(null), callStyle: "none" }), []);
});
