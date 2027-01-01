// The command line as people and agents start it: a process of its own with its own data folder.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ROOT } from "../src/config.ts";
import { Store } from "../src/db.ts";
import { fakeNim, good } from "./fake.ts";
import type { Behaviour, Fake } from "./fake.ts";

interface Answer { code: number; out: string; err: string }

async function terminal(models: Record<string, Behaviour>, work: (t: { nim: (...args: string[]) => Promise<Answer>; folder: string; fake: Fake }) => Promise<void>): Promise<void> {
  const fake = await fakeNim(models, { "/models-dev": { nvidia: { models: {} } } });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nim-cli-"));
  const env = {
    PATH: process.env.PATH, NIM_DATA_DIR: folder, NIM_API_BASE: `${fake.base}/v1`, NIM_SITE_BASE: fake.base, NVCF_BASE: `${fake.base}/nvcf`,
    NGC_BASE: `${fake.base}/ngc`, MODELS_DEV_URL: `${fake.base}/models-dev`, EPOCH_URL: `${fake.base}/scores`, ARTIFICIAL_ANALYSIS_BASE: `${fake.base}/aa`
  };
  const nim = (...args: string[]) => new Promise<Answer>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", path.join(ROOT, "src/cli.ts"), ...args], { env, timeout: 30_000 },
      (error, out, err) => resolve({ code: error ? Number(error.code ?? -1) : 0, out, err }));
  });
  try {
    await work({ nim, folder, fake });
  } finally {
    await fake.close();
    fs.rmSync(folder, { recursive: true });
  }
}

test("a complete name is never ambiguous, whatever else contains it", () => terminal({ "x/m3.1": good, "x/m3.1-flash": good, "y/other": good, "z/other": good }, async ({ nim }) => {
  const { code, out, err } = await nim("compare", "m3.1", "M3.1-flash", "--json");
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out).map((m: { id: string }) => m.id), ["x/m3.1", "x/m3.1-flash"]);
  // Two publishers with the same name are a real question.
  const two = await nim("show", "other");
  assert.deepEqual([two.code, /"other" matches y\/other, z\/other/.test(two.err)], [1, true]);
}));

test("an old model list is read again, and one that cannot be read is called old", () => {
  const models: Record<string, Behaviour> = { "x/chat": good, "x/old": good };
  return terminal(models, async ({ nim, folder, fake }) => {
    const ids = async () => {
      const r = await nim("list", "--kind", "all", "--json");
      return { ids: JSON.parse(r.out).map((m: { id: string }) => m.id).sort(), err: r.err };
    };
    const age = (hours: number) => {
      const store = new Store(path.join(folder, "history.sqlite"));
      const at = new Date(Date.now() - hours * 3_600_000).toISOString();
      for (const source of ["nvidia-list", "nvidia-site"] as const) store.noteSourceRun({ source, at, ok: true, count: 2, detail: "" });
      store.close();
    };
    assert.deepEqual((await ids()).ids, ["x/chat", "x/old"]);
    delete models["x/old"];
    age(1);
    const before = fake.requests.length;
    assert.deepEqual(await ids(), { ids: ["x/chat", "x/old"], err: "" });
    assert.equal(fake.requests.length, before, "a fresh list is not read again");
    age(13);
    const fresh = await ids();
    assert.deepEqual(fresh.ids, ["x/chat"]);
    assert.match(fresh.err, /reading it again/);
    age(13);
    delete models["x/chat"]; // an empty list counts as a failure
    const old = await ids();
    assert.deepEqual(old.ids, ["x/chat"]);
    assert.match(old.err, /The model list is from \d{4}-\d{2}-\d{2}/);
  });
});
