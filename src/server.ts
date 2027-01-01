// Local web server: a small JSON API and the page that uses it.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ROOT } from "./config.ts";
import type { Config } from "./config.ts";
import { comparison } from "./compare.ts";
import type { Store } from "./db.ts";
import { OURS, shorten } from "./errors.ts";
import { checkArtificialAnalysis, checkNvidia, isKeyName, looksLikeKey, sourceOf } from "./keys.ts";
import type { KeyName, Keys, Verdict } from "./keys.ts";
import { canRunAutomatically, suitesFor } from "./monitor.ts";
import type { Monitor, Suite } from "./monitor.ts";
import type { NimClient } from "./nim.ts";
import { ANY_PURPOSE, find, judgeAll, loadRetired, SORTS } from "./rules.ts";
import type { FindOptions, Rules, Sort } from "./rules.ts";
import { changeSettings, INTERVALS, KEEP_DAYS, readSettings, requestsPerDay, RUN_TESTS } from "./settings.ts";
import { snippets } from "./snippets.ts";
import { allViews, DAY } from "./view.ts";

const WEB = path.join(ROOT, "web");
const FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/i18n.js": ["i18n.js", "text/javascript; charset=utf-8"],
  "/sort.js": ["sort.js", "text/javascript; charset=utf-8"],
  "/zh.js": ["zh.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"]
};

export interface App {
  store: Store;
  monitor: Monitor;
  client: NimClient;
  config: Config;
  rules: Rules;
  keys: Keys;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Only this machine may use the API, because a test spends the owner's request quota. */
function checkCaller(request: http.IncomingMessage, config: Config): void {
  const hostname = (value: string): string => {
    try {
      return new URL(`http://${value}`).hostname;
    } catch {
      return "";
    }
  };
  const allowed = new Set(["localhost", "127.0.0.1", "[::1]", config.host]);
  // A foreign name that points to this machine is an attack from a web page.
  if (!allowed.has(hostname(request.headers.host ?? ""))) throw new HttpError(403, "unknown host name");
  const origin = request.headers.origin;
  if (origin && origin !== `http://${request.headers.host}`) throw new HttpError(403, "requests from other websites are refused");
  // Pictures and scripts of a foreign page send no origin, but the browser says where they come from.
  const from = request.headers["sec-fetch-site"];
  if (request.url?.startsWith("/api/") && from !== undefined && from !== "same-origin" && from !== "none") {
    throw new HttpError(403, "requests from other websites are refused");
  }
}

async function readJson(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "send application/json");
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 100_000) throw new HttpError(413, "too much data");
  }
  try {
    const value = JSON.parse(text || "{}");
    if (value && typeof value === "object") return value;
  } catch { /* reported below */ }
  throw new HttpError(400, "not valid JSON");
}

export function findOptions(query: URLSearchParams): FindOptions {
  const options: FindOptions = {};
  const minContext = query.get("minContext");
  if (minContext) {
    options.minContext = Number(minContext);
    if (!Number.isInteger(options.minContext) || options.minContext < 0) throw new HttpError(400, "minContext must be a whole number");
  }
  const sort = query.get("sort");
  if (sort) {
    if (!SORTS.includes(sort as Sort)) throw new HttpError(400, `sort must be one of ${SORTS.join(", ")}`);
    options.sort = sort as Sort;
  }
  if (query.get("vision") === "1") options.vision = true;
  if (query.get("free") === "1") options.freeOnly = true;
  return options;
}

function modelDetail(app: App, id: string) {
  const model = allViews(app.store).find((m) => m.id === id);
  if (!model) throw new HttpError(404, "unknown model");
  const probes = app.store.probes({ modelId: id, since: new Date(Date.now() - readSettings(app.store).keepDays * DAY).toISOString() });
  const tasks: Record<string, Record<string, number>> = {};
  for (const p of probes) {
    if (p.suite !== "agent") continue;
    const outcomes = (tasks[p.task] ??= {});
    outcomes[p.outcome] = (outcomes[p.outcome] ?? 0) + 1;
  }
  return {
    model,
    // An address check is this model's availability check, so both belong in the same history.
    heartbeats: probes.filter((p) => p.suite === "heartbeat" || p.suite === "address").map((p) => ({
      at: p.at, outcome: p.outcome, ttftMs: p.ttftMs, tokensPerSecond: p.tokensPerSecond, ours: OURS.has(p.outcome)
    })),
    tasks,
    // The context test provokes refusals on purpose. They are results, not problems.
    recentFailures: probes.filter((p) => p.outcome !== "ok" && !(p.suite === "context" && p.outcome === "request_error")).slice(-20).reverse(),
    measurements: app.store.measurements(id),
    facts: app.store.facts(id),
    changes: app.store.changes(1000).filter((c) => c.modelId === id),
    snippets: snippets(model)
  };
}

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/**
 * Asks NVIDIA about a name that is not in the catalogue. A model that has been taken down answers
 * with the day its endpoint ended, so a search for it can say so instead of showing nothing.
 */
async function lookup(app: App, raw: unknown) {
  const name = String(raw ?? "").trim();
  if (!MODEL_NAME.test(name)) throw new HttpError(400, "give a name of the form publisher/model");
  if (!app.config.apiKey) throw new HttpError(409, "there is no NVIDIA key yet");
  if (allViews(app.store).some((m) => m.id === name)) throw new HttpError(409, "this model is in the catalogue already");
  const r = await app.client.chat({ model: name, messages: [{ role: "user", content: "Hi" }], max_tokens: 1 });
  const endedOn = /end of life on\s+(\d{4}-\d{2}-\d{2})/i.exec(r.error)?.[1] ?? null;
  if (endedOn) app.store.saveSetting("retired", { ...(app.store.setting("retired") ?? {}), [name]: endedOn });
  const state = endedOn ? "retired" : r.outcome === "unavailable" ? "unknown" : r.outcome === "ok" ? "answers" : "error";
  return { name, state, endedOn, httpStatus: r.httpStatus, detail: shorten(r.error) };
}

/** How many models a key is tried on before the answer stays unclear. */
const KEY_TRIES = 5;

/** Tries a key on a model only when NVIDIA's list refuses it, because a key may be limited to models. */
async function checkKey(app: App, name: KeyName, key: string): Promise<Verdict> {
  if (name === "artificialAnalysis") return checkArtificialAnalysis(app.config, key);
  await app.client.reserve();
  const answer = await checkNvidia(app.config, key);
  const models = allViews(app.store).filter((m) => m.listed && m.callStyle === "chat");
  if (answer === "accepted" || models.length === 0) return answer;
  const works = (m: (typeof models)[number]) => m.stats.now?.outcome === "ok";
  const client = app.client.forJob(() => false, { apiKey: key });
  // NVIDIA also lists models that an account cannot call. Such an answer says nothing about the key.
  for (const model of [...models.filter(works), ...models.filter((m) => !works(m))].slice(0, KEY_TRIES)) {
    // No server can grant this many tokens, so the request ends before the model does any work.
    const { outcome } = await client.chat({ model: model.id, messages: [{ role: "user", content: "Hi" }], max_tokens: 99_999_999 });
    if (outcome === "auth_error") return "refused";
    if (["ok", "request_error", "rate_limited"].includes(outcome)) return "accepted";
    if (outcome !== "unavailable") return "unclear";
  }
  return "unclear";
}

/** Reads what the new key opens, or forgets what the removed one had opened. */
async function applyKey(app: App, name: KeyName): Promise<void> {
  // A reading that is under way still uses the earlier key.
  if (app.monitor.refreshing) await app.monitor.refresh();
  if (app.keys.state()[name]) await app.monitor.refresh();
  else app.store.forgetSource(sourceOf(name));
}

async function saveKey(app: App, { name, key }: Record<string, unknown>) {
  if (!isKeyName(name)) throw new HttpError(400, "unknown kind of key");
  const text = typeof key === "string" ? key.trim() : key;
  if (!looksLikeKey(text)) throw new HttpError(400, "this does not look like a key");
  const answer = await checkKey(app, name, text);
  if (answer === "refused") throw new HttpError(422, "the provider refuses this key, so it was not saved");
  if (answer === "unclear") throw new HttpError(502, "the key could not be checked just now, so it was not saved");
  app.keys.save(name, text);
  void applyKey(app, name).catch((error: Error) => console.error(`After the key change: ${shorten(error.message)}`));
  return status(app);
}

function removeKey(app: App, { name }: Record<string, unknown>) {
  if (!isKeyName(name)) throw new HttpError(400, "unknown kind of key");
  app.keys.remove(name);
  if (!app.client.hasKey) {
    app.monitor.setAutomatic(false);
    app.monitor.stop(true);
  }
  void applyKey(app, name).catch((error: Error) => console.error(`After the key change: ${shorten(error.message)}`));
  return status(app);
}

/** The names that came with the app, and those NVIDIA has answered for since. */
function retired(app: App): Array<{ name: string; endedOn: string }> {
  const listed = new Set(app.store.models().filter((m) => m.listed).map((m) => m.id));
  const all = { ...loadRetired(), ...(app.store.setting("retired") as Record<string, string> | null) };
  return Object.entries(all).filter(([name]) => !listed.has(name)).map(([name, endedOn]) => ({ name, endedOn })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Asked for every second while tests run, so it reads only what it needs. */
function status(app: App) {
  const latest = app.store.latestProbes(5);
  const jobs = app.monitor.jobs();
  return {
    keySet: app.config.apiKey !== "",
    keys: app.keys.state(),
    keyRefused: latest.length > 0 && Date.now() - Date.parse(latest[0].at) < 10 * 60_000 && Date.parse(latest[0].at) > app.keys.changedAt && latest.every((p) => p.outcome === "auth_error"),
    automatic: app.monitor.automatic,
    settings: readSettings(app.store),
    refreshing: app.monitor.refreshing,
    /** An answer that starts later than this counts as a failure in an automatic check. */
    slowMs: app.config.idleTimeoutMs,
    listed: app.store.models().filter((m) => m.listed).length,
    lastTestAt: latest[0]?.at ?? null,
    sources: app.store.sourceRuns(),
    rpm: app.config.rpm,
    /** The API wants no requests before this time. */
    pausedUntil: app.client.pausedUntil === null ? null : new Date(app.client.pausedUntil).toISOString(),
    requests: RUN_TESTS,
    run: app.monitor.run(),
    nextCheckAt: app.monitor.nextCheckAt(),
    jobs: [...jobs.filter((j) => !j.finishedAt), ...jobs.filter((j) => j.finishedAt).slice(0, 60)]
  };
}

/** What the settings panel needs to explain the choice. */
function plan(app: App, keepDays: number) {
  const settings = readSettings(app.store);
  return {
    settings, intervals: INTERVALS, keepChoices: KEEP_DAYS,
    requestsPerDay: requestsPerDay(settings, allViews(app.store)),
    stored: app.store.countBefore("9999"),
    olderThanKeep: app.store.countBefore(new Date(Date.now() - keepDays * DAY).toISOString())
  };
}

/** "check" is the short test for a model, whichever one that is. */
const SHORT: readonly Suite[] = ["quick", "address"];

/** One run over many models. A test that a model cannot take is left out. */
function startRun(app: App, ids: unknown[], tests: unknown) {
  if (!Array.isArray(tests) || tests.length === 0 || !tests.every((name) => Object.hasOwn(RUN_TESTS, name))) throw new HttpError(400, `suites must name at least one of ${Object.keys(RUN_TESTS).join(", ")}`);
  const known = new Map(allViews(app.store).map((m) => [m.id, m]));
  const jobs = ids.flatMap((id) => {
    const model = known.get(id as string);
    if (!model) throw new HttpError(404, `unknown model: ${String(id).slice(0, 100)}`);
    return suitesFor(model).filter((s) => tests.includes(SHORT.includes(s) ? "quick" : s)).map((suite) => ({ modelId: model.id, suite }));
  });
  if (jobs.length === 0) throw new HttpError(400, "none of these models can take these tests");
  return app.monitor.addRun(jobs);
}

function startTests(app: App, body: Record<string, unknown>) {
  if (!app.config.apiKey) throw new HttpError(409, "there is no NVIDIA key yet");
  if (!Array.isArray(body.models) || body.models.length === 0) throw new HttpError(400, "models must be a list of model names");
  if (body.suites !== undefined) return startRun(app, body.models, body.suites);
  const known = new Map(allViews(app.store).map((m) => [m.id, m]));
  // Check everything first, so that a wrong name does not leave half of the tests started.
  const wanted = body.models.map((id) => {
    const model = known.get(id as string);
    if (!model) throw new HttpError(404, `unknown model: ${String(id).slice(0, 100)}`);
    const possible = suitesFor(model);
    const suites = body.suite === "all" ? possible
      : body.suite === "check" ? possible.filter((s) => SHORT.includes(s))
      : possible.filter((s) => s === body.suite);
    if (suites.length === 0) throw new HttpError(400, `possible tests for ${model.id}: ${possible.join(", ") || "none"}`);
    return { model, suites };
  });
  return wanted.flatMap(({ model, suites }) => suites.map((suite) => app.monitor.add(model.id, suite, true)));
}

async function api(app: App, request: http.IncomingMessage, url: URL): Promise<unknown> {
  const route = `${request.method} ${url.pathname}`;
  switch (route) {
    case "GET /api/status": return status(app);
    case "GET /api/rules": return app.rules;
    case "GET /api/models": return allViews(app.store);
    case "GET /api/table": {
      const id = url.searchParams.get("purpose") ?? ANY_PURPOSE.id;
      const purpose = [ANY_PURPOSE, ...app.rules.presets].find((p) => p.id === id) ?? ANY_PURPOSE;
      return judgeAll(allViews(app.store), purpose, app.rules.thresholds);
    }
    case "GET /api/compare": return comparison(app.store);
    case "GET /api/model": return modelDetail(app, url.searchParams.get("id") ?? "");
    case "GET /api/changes": return app.store.changes();
    case "GET /api/retired": return retired(app);
    case "POST /api/lookup": return await lookup(app, (await readJson(request)).name);
    case "GET /api/find": {
      const id = url.searchParams.get("preset") ?? app.rules.presets[0].id;
      const preset = app.rules.presets.find((p) => p.id === id);
      if (!preset) throw new HttpError(400, `preset must be one of ${app.rules.presets.map((p) => p.id).join(", ")}`);
      return find(allViews(app.store), preset, app.rules.thresholds, findOptions(url.searchParams));
    }
    case "POST /api/refresh":
      await readJson(request);
      return app.monitor.refresh();
    case "POST /api/test": return startTests(app, await readJson(request));
    case "POST /api/stop":
      await readJson(request);
      app.monitor.stop(true);
      return status(app);
    case "POST /api/automatic": {
      const { on } = await readJson(request);
      if (typeof on !== "boolean") throw new HttpError(400, "on must be true or false");
      if (on && !app.config.apiKey) throw new HttpError(409, "there is no NVIDIA key yet");
      if (on && readSettings(app.store).watch.length === 0) throw new HttpError(409, "pick at least one model first");
      app.monitor.setAutomatic(on);
      return status(app);
    }
    case "GET /api/plan": return plan(app, Number(url.searchParams.get("keepDays")) || readSettings(app.store).keepDays);
    case "POST /api/settings": {
      const change = await readJson(request);
      try {
        changeSettings(app.store, change, new Set(allViews(app.store).filter((m) => m.listed && canRunAutomatically(m)).map((m) => m.id)), new Set(app.store.models().map((m) => m.id)));
      } catch (error) {
        throw new HttpError(400, (error as Error).message);
      }
      if (change.keepDays !== undefined) app.monitor.cleanUp();
      if (app.monitor.automatic && (change.watch !== undefined || change.every !== undefined)) app.monitor.setAutomatic(readSettings(app.store).watch.length > 0);
      return plan(app, readSettings(app.store).keepDays);
    }
    case "POST /api/keys": return await saveKey(app, await readJson(request));
    case "POST /api/keys/remove": return removeKey(app, await readJson(request));
    case "POST /api/clear": {
      const { model } = await readJson(request);
      if (model !== undefined && !app.store.models().some((m) => m.id === model)) throw new HttpError(404, "unknown model");
      return { deleted: app.store.clearResults(model as string | undefined) };
    }
    default: throw new HttpError(404, "not found");
  }
}

/**
 * The address of a request. A target that is not a path on this server, such as `*` or
 * `//elsewhere/path`, is not found: `//` alone has no host for `new URL` to fall back on, and
 * `//host/path` names another site.
 */
function requestUrl(target: string | undefined): URL {
  if (!target || !target.startsWith("/") || target.startsWith("//")) {
    throw new HttpError(404, "not found");
  }
  try {
    return new URL(target, "http://local");
  } catch {
    throw new HttpError(404, "not found");
  }
}

export function createServer(app: App): http.Server {
  return http.createServer((request, response) => {
    const send = (code: number, type: string, body: string | Buffer) => {
      response.writeHead(code, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    const json = (code: number, value: unknown) => send(code, "application/json; charset=utf-8", JSON.stringify(value));

    void (async () => {
      try {
        checkCaller(request, app.config);
        const url = requestUrl(request.url);
        if (url.pathname.startsWith("/api/")) return json(200, await api(app, request, url));
        const file = FILES[url.pathname];
        if (!file || (request.method !== "GET" && request.method !== "HEAD")) throw new HttpError(404, "not found");
        send(200, file[1], await fs.promises.readFile(path.join(WEB, file[0])));
      } catch (error) {
        if (!(error instanceof HttpError)) console.error(error);
        json(error instanceof HttpError ? error.status : 500, { error: (error as Error).message });
      }
    })();
  });
}
