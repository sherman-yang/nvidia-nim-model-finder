// Every text the page can show has a Chinese version.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ROOT } from "../src/config.ts";
import { ANY_PURPOSE, evaluate, loadRules } from "../src/rules.ts";
import type { ModelView, Rate } from "../src/view.ts";

const load = (name: string) => import(path.join(ROOT, "web", name));
const { matcher, translator } = await load("i18n.js");
const { TEXTS, REASONS, DETAILS } = await load("zh.js") as Record<string, Record<string, string>>;
const read = (name: string) => fs.readFileSync(path.join(ROOT, name), "utf8");
const HAN = /[\u4e00-\u9fff]/;

/** The template and string literals of a source file, with {0}, {1} for the values, and what stands before each. */
function literals(source: string): Array<{ key: string; before: string; template: boolean }> {
  const found: Array<{ key: string; before: string; template: boolean }> = [];
  const code = (start: number, nested: boolean): number => {
    let depth = 0;
    let last = "";
    for (let i = start; i < source.length; i += 1) {
      const c = source[i];
      if (nested && c === "}" && depth === 0) return i;
      if (c === "{") depth += 1;
      if (c === "}") depth -= 1;
      if (source.startsWith("//", i)) { i = source.indexOf("\n", i); continue; }
      if (source.startsWith("/*", i)) { i = source.indexOf("*/", i) + 1; continue; }
      if (c === "/" && "(,=:[!&|?{};".includes(last)) {
        for (let set = false; source[++i] !== "/" || set;) {
          if (source[i] === "\\") i += 1;
          else if (source[i] === "[") set = true;
          else if (source[i] === "]") set = false;
        }
      } else if (c === '"' || c === "'" || c === "`") {
        const before = source.slice(Math.max(0, i - 40), i);
        let key = "";
        let holes = 0;
        for (i += 1; source[i] !== c; i += 1) {
          if (source[i] === "\\") key += source[++i];
          else if (c === "`" && source.startsWith("${", i)) {
            i = code(i + 2, true);
            key += `{${holes++}}`;
          } else key += source[i];
        }
        found.push({ key, before, template: c === "`" });
      }
      if (c.trim()) last = c;
    }
    return source.length;
  };
  code(0, false);
  return found;
}

const holes = (text: string) => [...new Set([...text.matchAll(/\{\d+\}/g)].map((m) => m[0]))].sort();

test("every text of the page has a Chinese version, and none is left over", () => {
  const page = literals(read("web/app.js"));
  const used = page.filter((l) => l.template && /(^|[^\w])(t|rich)$/.test(l.before)).map((l) => l.key);
  assert.ok(used.length > 300, `only ${used.length} texts found`);
  assert.deepEqual([...new Set(used)].filter((key) => !(key in TEXTS)), []);

  // Words that reach the page as values: kinds, presets, and what was measured or claimed.
  const kinds = [...read("src/db.ts").match(/export type Kind =([^;]+);/)![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const presets = [ANY_PURPOSE, ...loadRules().presets].flatMap((p) => (p === ANY_PURPOSE ? [p.title] : [p.title, p.description]));
  const values = ["Image input", "measured", "claimed", "at least", "not known", "not seen", "on by default", "can be switched on"];
  const nav = [...read("web/index.html").matchAll(/<a href="#[^"]+">([^<]+)<\/a>/g)].map((m) => m[1]);
  const known = [...used, ...kinds, ...presets, ...values, ...nav];
  assert.deepEqual(known.filter((key) => !(key in TEXTS)), []);
  assert.deepEqual(Object.keys(TEXTS).filter((key) => !known.includes(key)), []);
});

test("no sentence of the page is written without a translation", () => {
  const plain = literals(read("web/app.js")).filter((l) => !/(^|[^\w])(t|rich)$/.test(l.before));
  const sentence = (key: string) => /^\W*[A-Z][a-z]+(\W|$)/.test(key.replace(/\{\d+\}/g, ""));
  const names = ["NIM Model Finder", "Content-Type", "Escape", "Enter", "Epoch AI", "Artificial Analysis", "Epoch Capabilities Index", "English"];
  assert.deepEqual(plain.map((l) => l.key).filter((key) => sentence(key) && !names.includes(key)), []);
});

test("nothing in the page hides the translating functions", () => {
  const page = read("web/app.js");
  for (const name of ["t", "rich", "fromServer", "reason", "comma", "stop"]) {
    assert.doesNotMatch(page, new RegExp(`\\b(const|let) ${name}\\b|[(,] ?${name}\\) =>|\\(${name}, [^()]*\\) =>|function \\w+\\([^)]*\\b${name}\\b(?!\`)`), name);
  }
});

test("a translation keeps every value", () => {
  for (const [english, chinese] of [TEXTS, REASONS, DETAILS].flatMap((list) => Object.entries(list))) {
    if (english === "{0} {1} picked") continue; // "models" has no plural in Chinese
    assert.deepEqual(holes(chinese), holes(english), english);
  }
});

test("the reasons of every verdict can be translated", () => {
  const { reason } = translator("zh");
  const rates: Rate[] = [{ ok: 0, total: 0, rate: null }, { ok: 3, total: 3, rate: 1 }, { ok: 0, total: 40, rate: 0 }, { ok: 36, total: 40, rate: 0.9 }, { ok: 40, total: 40, rate: 1 }];
  const abilities = [{ measured: true, claims: [] }, { measured: false, claims: [] }, { measured: null, claims: [{ value: true }] }, { measured: null, claims: [{ value: false }] }, { measured: null, claims: [] }];
  const contexts = [{ value: null, basis: null }, ...["measured", "claimed", "at least"].flatMap((basis) => [{ value: 1000, basis }, { value: 1_000_000, basis }])];
  let seen = 0;
  const purpose = { ...loadRules().presets[0], needs: ["tools", "multiStep", "vision", "structuredOutput"] as const, minContext: 128_000 };
  for (const uptime of rates) for (const ability of abilities) for (const context of contexts) for (const now of [null, { outcome: "unavailable" }]) for (const freeEndpoint of [true, false, null]) {
    const model = {
      freeEndpoint, deprecated: true, context, capabilities: { tools: ability, vision: ability, structuredOutput: ability }, stats: { now, uptime, tools: uptime, multiStep: uptime }
    } as unknown as ModelView;
    for (const r of evaluate(model, { ...purpose, needs: [...purpose.needs] }, loadRules().thresholds, { freeOnly: true }).reasons) {
      for (const text of [r.text, r.samples].filter((x) => x !== undefined)) {
        seen += 1;
        const chinese = reason(text);
        assert.match(chinese, HAN, text);
        assert.doesNotMatch(chinese.replace(/JSON schema/g, ""), /[a-z]{4,}/, `${text} → ${chinese}`);
      }
    }
  }
  assert.ok(seen > 1000);
});

test("what the server reports can be translated, and NVIDIA's own words stay", () => {
  const { said } = translator("zh");
  const find = matcher(DETAILS);
  const wanted = ["src/server.ts", "src/settings.ts", "src/monitor.ts", "src/sources.ts", "src/nim.ts", "src/probes.ts"].flatMap((file) =>
    literals(read(file)).filter((l) => /(HttpError\(\d+, |new Error\(|finish\("\w+", |stop\(|bad\("\w+", |return |summary[:=] |= |\? |: |, )$/.test(l.before)
      && /^[a-z{][^A-Z_]*[a-z]+ [a-z]+/.test(l.key) && !/^\s*[.\w-]+$/.test(l.key)).map((l) => ({ file, key: l.key })));
  // The last value may be an addition that is often empty.
  const missing = wanted.filter(({ key }) => key !== "design review" && !(key in TEXTS)
    && !find(key.replace(/\{\d+\}/g, "7")) && !find(key.replace(/\{\d+\}$/, "").replace(/\{\d+\}/g, "7")));
  assert.ok(wanted.length > 60, `only ${wanted.length} texts found`);
  assert.deepEqual(missing, []);
  assert.equal(said("no data for 60000 ms"), "60000 毫秒内没有数据");
  assert.equal(said("not conclusive: not found within 40 requests"), "没有明确结果：40 个请求内没有找到");
  assert.equal(said("DEGRADED function cannot be invoked"), "DEGRADED function cannot be invoked");
});

test("English stays as it is written", () => {
  const { t, rich, said, reason } = translator("en");
  assert.equal(t`${3} of ${5} models`, "3 of 5 models");
  assert.deepEqual(rich`All limits are in ${"x"}.`, ["All limits are in ", "x", "."]);
  assert.equal(said("stopped"), "stopped");
  assert.equal(reason("Uptime: not known"), "Uptime: not known");
  assert.equal(translator("zh").t`${3} of ${5} models`, "5 个模型中的 3 个");
});
