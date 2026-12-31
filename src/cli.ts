#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
// Command line: the same data and rules as the page, for terminals, scripts and AI agents.
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.ts";
import { Store } from "./db.ts";
import type { Change } from "./db.ts";
import { Limiter } from "./limiter.ts";
import { Monitor, SUITES } from "./monitor.ts";
import type { Suite } from "./monitor.ts";
import { NimClient } from "./nim.ts";
import { compareModels, find, loadRules, percent, SORTS, tokens } from "./rules.ts";
import type { FindOptions, Sort } from "./rules.ts";
import { createServer } from "./server.ts";
import { snippets } from "./snippets.ts";
import { allViews, CAPABILITIES } from "./view.ts";
import type { Capability, ModelView, Rate } from "./view.ts";

const HELP = `NIM Model Finder: find a good model on NVIDIA NIM (build.nvidia.com)

  serve                      Start the page and the regular tests (http://localhost:4920)
  refresh                    Read the model list, cards and scores again
  find [preset]              Recommend a model; without a preset, list the presets
  list                       All models that are offered now
  show <model>               Everything known about one model
  compare <model> <model>…   Two to four models side by side
  test <model>               Test one model now
  test --agents              Test every model that claims tool calling
  changes                    What was added, removed or changed

Options
  --json                     Machine-readable output
  --sort <key>               ${SORTS.join(", ")}
  --kind <kind>              For list: chat (default), embedding, … or all
  --min-context <tokens>     For find: 200000 or 200k
  --vision                   For find: must read images
  --free                     For find: must be labelled as a free endpoint
  --suite <name>             For test: ${SUITES.join(", ")} or all (default)
  --no-monitor               For serve: no regular tests

Tests need NVIDIA_API_KEY in the environment.`;

class UsageError extends Error {}

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        json: { type: "boolean" }, sort: { type: "string" }, kind: { type: "string" }, "min-context": { type: "string" },
        vision: { type: "boolean" }, free: { type: "boolean" }, suite: { type: "string" }, agents: { type: "boolean" },
        "no-monitor": { type: "boolean" }, help: { type: "boolean", short: "h" }
      }
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function table(rows: string[][]): string {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((cell, i) => (i === r.length - 1 ? cell : cell.padEnd(widths[i]))).join("  ").trimEnd()).join("\n");
}

const NONE = "-";
const showRate = (r: Rate): string => (r.rate === null ? NONE : `${percent(r.rate)} (${r.ok}/${r.total})`);
const showMs = (ms: number | null): string => (ms === null ? NONE : `${(ms / 1000).toFixed(2)} s`);
const showContext = (m: ModelView): string => (m.context.value === null ? NONE : `${tokens(m.context.value)} ${m.context.basis}`);
const showScore = (m: ModelView): string => m.intelligence?.value.toFixed(1) ?? "no score";

function showCapability(c: Capability): string {
  if (c.measured !== null) return `${c.measured === true ? "yes" : c.measured === false ? "no" : c.measured} (measured)`;
  const values = new Set(c.claims.map((x) => x.value));
  if (values.size === 0) return NONE;
  if (values.size > 1) return "sources disagree";
  return `${values.has(true) ? "yes" : "no"} (claimed)`;
}

function modelColumns(models: ModelView[]): string[][] {
  return [
    ["MODEL", "SCORE", "UPTIME 7D", "TOOL CALLS", "MULTI-STEP", "FIRST TOKEN", "CONTEXT"],
    ...models.map((m) => [m.id, showScore(m), showRate(m.stats.uptime7d), showRate(m.stats.tools), showRate(m.stats.multiStep), showMs(m.stats.ttftMs), showContext(m)])
  ];
}

function sheet(models: ModelView[]): string {
  const row = (name: string, value: (m: ModelView) => string) => [name, ...models.map(value)];
  return table([
    row("", (m) => m.id),
    row("Offered now", (m) => (m.listed ? "yes" : `no, last seen ${m.lastSeen.slice(0, 10)}`)),
    row("Free endpoint label", (m) => (m.freeEndpoint === null ? NONE : m.freeEndpoint ? "yes" : "no")),
    row("Intelligence (ECI)", showScore),
    ...(models.some((m) => m.artificialAnalysis) ? [row("Artificial Analysis", (m) => String(m.artificialAnalysis?.value ?? "no score"))] : []),
    row("Uptime 24 hours", (m) => showRate(m.stats.uptime24h)),
    row("Uptime 7 days", (m) => showRate(m.stats.uptime7d)),
    row("Uptime 30 days", (m) => showRate(m.stats.uptime30d)),
    row("Tool-call success", (m) => showRate(m.stats.tools)),
    row("Multi-step success", (m) => showRate(m.stats.multiStep)),
    row("First token, typical", (m) => showMs(m.stats.ttftMs)),
    row("First token, slowest 5%", (m) => showMs(m.stats.ttftSlowMs)),
    row("Tokens per second", (m) => String(m.stats.tokensPerSecond ?? NONE)),
    row("Context window", showContext),
    row("Context, claimed", (m) => m.context.claims.map((c) => `${c.source} ${c.value}`).join(", ") || NONE),
    ...CAPABILITIES.map((name) => row(name, (m) => showCapability(m.capabilities[name]))),
    row("Calls last month", (m) => m.monthlyCalls?.toLocaleString("en-US") ?? NONE),
    row("Released", (m) => m.releaseDate ?? NONE)
  ]);
}

function showChange(c: Change): string {
  const value = (v: unknown) => (v === null ? "nothing" : typeof v === "string" ? v : JSON.stringify(v));
  const what = c.type === "claim" || c.type === "measured" ? `${c.field} (${c.source}): ${value(c.oldValue)} → ${value(c.newValue)}` : c.type;
  return `${new Date(c.at).toLocaleString("sv-SE").slice(0, 16)}  ${c.modelId}  ${what}`;
}

function parseCount(text: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(text);
  if (!m) throw new UsageError(`"${text}" is not a number of tokens`);
  return Math.round(Number(m[1]) * ({ k: 1000, m: 1_000_000 }[m[2].toLowerCase()] ?? 1));
}

async function main(): Promise<void> {
  const { values: opt, positionals } = parse();
  const [command = "help", ...rest] = positionals;
  if (opt.help || command === "help") return console.log(HELP);
  if (opt.sort && !SORTS.includes(opt.sort as Sort)) throw new UsageError(`--sort must be one of ${SORTS.join(", ")}`);

  const config = loadConfig();
  const store = new Store(path.join(config.dataDir, "history.sqlite"));
  const client = new NimClient({ ...config, baseUrl: config.nimBase, limiter: new Limiter(config.rpm, store) });
  const monitor = new Monitor(store, client, config);
  const rules = loadRules();
  const print = (value: unknown, text: () => string) => console.log(opt.json ? JSON.stringify(value, null, 2) : text());

  const refreshNow = async () => {
    const results = await monitor.refresh();
    if (results.some((r) => !r.ok)) process.exitCode = 1;
    return results;
  };
  /** Every reading command works on the first run, without an extra step. */
  const views = async (): Promise<ModelView[]> => {
    if (store.models().length === 0) {
      console.error("First run: reading the model list, cards and scores…");
      const failed = (await monitor.refresh()).filter((r) => !r.ok);
      for (const f of failed) console.error(`  ${f.source}: ${f.detail}`);
    }
    return allViews(store);
  };
  const pick = (models: ModelView[], name: string): ModelView => {
    const exact = models.find((m) => m.id === name);
    if (exact) return exact;
    const partial = models.filter((m) => m.id.toLowerCase().includes(name.toLowerCase()));
    if (partial.length === 1) return partial[0];
    throw new UsageError(partial.length === 0 ? `no model matches "${name}"` : `"${name}" matches ${partial.map((m) => m.id).join(", ")}`);
  };

  switch (command) {
    case "serve": {
      const server = createServer({ store, monitor, config, rules });
      await new Promise<void>((resolve, reject) => {
        server.once("error", (error: NodeJS.ErrnoException) =>
          reject(error.code === "EADDRINUSE" ? new UsageError(`port ${config.port} is in use. Stop the other program or set PORT.`) : error));
        server.listen(config.port, config.host, resolve);
      });
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : config.port;
      console.log(`NIM Model Finder: http://${config.host === "127.0.0.1" ? "localhost" : config.host}:${port}`);
      if (!config.apiKey) console.log("NVIDIA_API_KEY is not set, so only published data is shown and nothing is tested.");
      else if (!opt["no-monitor"]) console.log(`Testing agent models every ${config.heartbeatMinutes} minutes, at most ${config.rpm} requests per minute.`);
      if (opt["no-monitor"]) void views();
      else monitor.start();
      const stop = () => {
        monitor.stop();
        server.close();
        server.closeAllConnections();
        store.close();
        process.exit(0);
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      return;
    }
    case "refresh": {
      const results = await refreshNow();
      print(results, () => table([["SOURCE", "RESULT", "MODELS"], ...results.map((r) => [r.source, r.ok ? "ok" : `failed: ${r.detail}`, String(r.count)])]));
      break;
    }
    case "find": {
      const models = await views();
      const preset = rules.presets.find((p) => p.id === rest[0]);
      if (!rest[0]) {
        print(rules.presets, () => table([["PRESET", "FOR"], ...rules.presets.map((p) => [p.id, p.description])]));
        break;
      }
      if (!preset) throw new UsageError(`preset must be one of ${rules.presets.map((p) => p.id).join(", ")}`);
      const options: FindOptions = {};
      if (opt["min-context"]) options.minContext = parseCount(opt["min-context"]);
      if (opt.vision) options.vision = true;
      if (opt.free) options.freeOnly = true;
      if (opt.sort) options.sort = opt.sort as Sort;
      const result = find(models, preset, rules.thresholds, options);
      print(result, () => {
        const lines = [`${preset.title}, sorted by ${result.sort}`, ""];
        if (result.picks.length === 0) lines.push("No model has passed the tests for this yet.", "");
        result.picks.forEach((p, i) => {
          lines.push(`${i === 0 ? "Use" : "Backup"}: ${p.model.id} (${p.verdict})`, ...p.reasons.map((r) => `  ${r.text}`), "");
        });
        lines.push(table([["MODEL", "VERDICT", "SCORE", "WHY"], ...result.results.map((r) => [
          r.model.id, r.verdict, showScore(r.model),
          r.reasons.filter((x) => x.level !== "good").map((x) => x.text).join("; ") || "passed every rule"
        ])]));
        return lines.join("\n");
      });
      break;
    }
    case "list": {
      const kind = opt.kind ?? "chat";
      const models = (await views()).filter((m) => m.listed && (kind === "all" || m.kind === kind));
      models.sort((a, b) => compareModels(a, b, (opt.sort as Sort | undefined) ?? "intelligence"));
      print(models, () => (models.length ? table(modelColumns(models)) : "No models of this kind."));
      break;
    }
    case "show": {
      if (rest.length !== 1) throw new UsageError("show needs one model");
      const model = pick(await views(), rest[0]);
      print({ model, snippets: snippets(model) }, () => [sheet([model]), "", ...snippets(model).slice(0, 1).map((s) => s.code)].join("\n"));
      break;
    }
    case "compare": {
      if (rest.length < 2 || rest.length > 4) throw new UsageError("compare needs two to four models");
      const all = await views();
      const models = rest.map((name) => pick(all, name));
      print(models, () => sheet(models));
      break;
    }
    case "test": {
      if (!config.apiKey) throw new UsageError("NVIDIA_API_KEY is not set");
      const all = await views();
      const models = opt.agents ? all.filter((m) => m.listed && m.agentCandidate) : rest.map((name) => pick(all, name));
      if (models.length === 0) throw new UsageError("name a model or use --agents");
      const suite = opt.suite ?? "all";
      if (suite !== "all" && !SUITES.includes(suite as Suite)) throw new UsageError(`--suite must be one of ${SUITES.join(", ")}, all`);
      for (const m of models) {
        const possible: readonly Suite[] = m.kind === "chat" ? SUITES : m.kind === "embedding" ? ["heartbeat"] : [];
        const wanted = suite === "all" ? possible : possible.filter((s) => s === suite);
        if (wanted.length === 0) throw new UsageError(`${m.id} is a ${m.kind} model: this test does not apply`);
        for (const s of wanted) monitor.add(m.id, s, true);
      }
      await monitor.whenIdle();
      const jobs = monitor.jobs().reverse();
      if (jobs.some((j) => j.state === "failed")) process.exitCode = 1;
      print(jobs, () => table([["MODEL", "TEST", "RESULT"], ...jobs.map((j) => [j.modelId, j.suite, j.summary])]));
      break;
    }
    case "changes": {
      const changes = store.changes();
      print(changes, () => changes.map(showChange).join("\n") || "No changes noted yet. The first reading is the starting point.");
      break;
    }
    default: throw new UsageError(`unknown command "${command}"`);
  }
  store.close();
}

main().catch((error: Error) => {
  console.error(error instanceof UsageError ? `${error.message}\nRun "npm run nim -- help" for all commands.` : error.stack ?? error.message);
  process.exit(1);
});
