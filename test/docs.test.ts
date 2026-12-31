// The documents must match the code, and the Chinese version must match the English one.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ROOT } from "../src/config.ts";
import { loadRules, percent } from "../src/rules.ts";

const read = (name: string) => fs.readFileSync(path.join(ROOT, name), "utf8");
const english = fs.readdirSync(ROOT).filter((name) => name.endsWith(".md") && !name.endsWith(".zh-CN.md"));

/** Everything that has to be the same in both languages. */
function shape(text: string) {
  const code = [...text.matchAll(/^```[\s\S]*?^```/gm)].map((m) => m[0]);
  const prose = text.replace(/^```[\s\S]*?^```/gm, "");
  return {
    headings: [...prose.matchAll(/^(#+) /gm)].map((m) => m[1].length),
    code,
    tableRows: [...prose.matchAll(/^\|/gm)].length,
    listItems: [...prose.matchAll(/^(-|\d+\.) /gm)].length,
    links: [...prose.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1].replace(".zh-CN.md", ".md")).sort(),
    inlineCode: [...new Set([...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]))].sort()
  };
}

for (const name of english) {
  test(`${name} and its Chinese version have the same structure`, () => {
    const chinese = name.replace(/\.md$/, ".zh-CN.md");
    const a = shape(read(name));
    const b = shape(read(chinese));
    assert.deepEqual(b, a);
    for (const [file, text] of [[name, read(name)], [chinese, read(chinese)]]) {
      for (const [, target] of text.matchAll(/\]\((?!https?:|#)([^)#]+)\)/g)) assert.ok(fs.existsSync(path.join(ROOT, target)), `${file} links to ${target}`);
    }
  });
}

test("the README lists every setting with its default, and every command", () => {
  const readme = read("README.md");
  const config = read("src/config.ts");
  const documented = new Map([...readme.matchAll(/^\| `([A-Z0-9_]+)` \| (?:`([^`]*)`|none) \|/gm)].map((m) => [m[1], m[2] ?? ""]));
  for (const [, name, fallback] of config.matchAll(/num\(env, "([A-Z0-9_]+)", ([\w_]+)/g)) {
    const expected = fallback === "MAX_RPM" ? "39" : fallback.replaceAll("_", "");
    assert.equal(documented.get(name), expected, name);
  }
  for (const [, name] of config.matchAll(/env\.([A-Z0-9_]+)/g)) {
    // Addresses of the sources are only meant for tests.
    if (!/_(BASE|URL|ORG)$/.test(name)) assert.ok(documented.has(name), name);
  }
  for (const [, command] of read("src/cli.ts").matchAll(/^    case "([a-z]+)":/gm)) assert.match(readme, new RegExp(`^\\| \`${command}\``, "m"), command);
});

test("the method page names the limits that are really used", () => {
  const { thresholds: t } = loadRules();
  const page = read("METHODOLOGY.md");
  for (const [name, limit, samples] of [
    ["Uptime, 7 days", t.uptime, t.minHeartbeats], ["Tool-call success", t.tools, t.minToolTasks], ["Multi-step success", t.multiStep, t.minMultiStep]
  ] as const) {
    assert.ok(page.includes(`| ${name} | ${percent(limit.good)} | ${percent(limit.usable)} | ${samples} |`), name);
  }
});

test("DESIGN.md lists every source file", () => {
  const design = read("DESIGN.md");
  for (const file of fs.readdirSync(path.join(ROOT, "src"))) assert.ok(design.includes(`\`src/${file}\``), file);
});
