// Local web server: a small JSON API and the page that uses it.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { ROOT } from "./config.ts";
import type { Config } from "./config.ts";
import type { Store } from "./db.ts";
import { OURS } from "./errors.ts";
import { SUITES } from "./monitor.ts";
import type { Monitor, Suite } from "./monitor.ts";
import { find, SORTS } from "./rules.ts";
import type { FindOptions, Rules, Sort } from "./rules.ts";
import { snippets } from "./snippets.ts";
import { allViews, DAY } from "./view.ts";

const WEB = path.join(ROOT, "web");
const FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"]
};

export interface App {
  store: Store;
  monitor: Monitor;
  config: Config;
  rules: Rules;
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
}

async function readJson(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new HttpError(415, "send application/json");
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 10_000) throw new HttpError(413, "too much data");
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
  const probes = app.store.probes({ modelId: id, since: new Date(Date.now() - 30 * DAY).toISOString() });
  const tasks: Record<string, Record<string, number>> = {};
  for (const p of probes) {
    if (p.suite !== "agent") continue;
    const outcomes = (tasks[p.task] ??= {});
    outcomes[p.outcome] = (outcomes[p.outcome] ?? 0) + 1;
  }
  return {
    model,
    heartbeats: probes.filter((p) => p.suite === "heartbeat").map((p) => ({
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

function status(app: App) {
  const models = allViews(app.store);
  const beats = models.map((m) => m.stats.lastHeartbeat).filter((b) => b !== null);
  const newest = beats.reduce<string | null>((max, b) => (!max || b.at > max ? b.at : max), null);
  const recent = beats.filter((b) => newest && Date.parse(newest) - Date.parse(b.at) < 10 * 60_000);
  return {
    keySet: app.config.apiKey !== "",
    keyRefused: recent.length > 0 && recent.every((b) => b.outcome === "auth_error"),
    monitoring: app.monitor.active && app.config.apiKey !== "",
    refreshing: app.monitor.refreshing,
    heartbeatMinutes: app.config.heartbeatMinutes,
    listed: models.filter((m) => m.listed).length,
    agentCandidates: models.filter((m) => m.listed && m.agentCandidate).length,
    lastHeartbeatAt: newest,
    sources: app.store.sourceRuns(),
    jobs: app.monitor.jobs().slice(0, 30)
  };
}

async function api(app: App, request: http.IncomingMessage, url: URL): Promise<unknown> {
  const route = `${request.method} ${url.pathname}`;
  switch (route) {
    case "GET /api/status": return status(app);
    case "GET /api/rules": return app.rules;
    case "GET /api/models": return allViews(app.store);
    case "GET /api/model": return modelDetail(app, url.searchParams.get("id") ?? "");
    case "GET /api/changes": return app.store.changes();
    case "GET /api/find": {
      const id = url.searchParams.get("preset") ?? app.rules.presets[0].id;
      const preset = app.rules.presets.find((p) => p.id === id);
      if (!preset) throw new HttpError(400, `preset must be one of ${app.rules.presets.map((p) => p.id).join(", ")}`);
      return find(allViews(app.store), preset, app.rules.thresholds, findOptions(url.searchParams));
    }
    case "POST /api/refresh":
      await readJson(request);
      return app.monitor.refresh();
    case "POST /api/test": {
      const body = await readJson(request);
      if (!app.config.apiKey) throw new HttpError(409, "NVIDIA_API_KEY is not set");
      const model = allViews(app.store).find((m) => m.id === body.model);
      if (!model) throw new HttpError(404, "unknown model");
      const possible: readonly Suite[] = model.kind === "chat" ? SUITES : model.kind === "embedding" ? ["heartbeat"] : [];
      const wanted = body.suite === "all" ? possible : possible.filter((s) => s === body.suite);
      if (wanted.length === 0) throw new HttpError(400, `possible tests for this model: ${possible.join(", ") || "none"}`);
      return wanted.map((suite) => app.monitor.add(model.id, suite, true));
    }
    default: throw new HttpError(404, "not found");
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
        const url = new URL(request.url ?? "/", "http://local");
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
