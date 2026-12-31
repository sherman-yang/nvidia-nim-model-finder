// Where the claimed values come from. Each source is read completely or not used at all,
// and a failing source leaves its earlier values, with their dates, in place.
import type { Config } from "./config.ts";
import type { Source, Store } from "./db.ts";
import { contextFromCard, inputsFromCard, licenseFromCard } from "./card.ts";
import { shorten } from "./errors.ts";
import { kindOf, matchByName, splitId, squash } from "./identity.ts";
import { parseCsv, readZipEntry } from "./zip.ts";

type Json = Record<string, any>;
type Facts = Map<string, Record<string, unknown>>;

/** Changes of these fields are news for somebody who uses the model. */
const WATCHED = new Set(["context", "maxOutput", "tools", "structuredOutput", "freeEndpoint", "endpoints", "deprecated"]);

async function get(url: string, headers: Record<string, string> = {}, timeoutMs = 60_000): Promise<Response> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
  return response;
}

async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]);
    }
  }));
  return results;
}

async function nvidiaList(config: Config): Promise<Array<Json & { id: string }>> {
  const body = (await (await get(`${config.nimBase}/models`, config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {})).json()) as Json;
  const list = Array.isArray(body.data) ? body.data.filter((m: Json) => typeof m?.id === "string" && m.id) : [];
  // An empty list would mark every model as removed. That is never a plausible answer.
  if (list.length === 0) throw new Error("the model list is empty");
  return list;
}

function listFacts(list: Array<Json & { id: string }>): Facts {
  return new Map(list.map((m) => [m.id, {
    context: m.context_window ?? null,
    tools: m.supports_tools ?? null,
    reasoning: m.supports_thinking ?? null,
    structuredOutput: m.supports_structured_output ?? null,
    endpoints: m.supported_endpoints ?? null
  }]));
}

const labelsOf = (entry: Json, key: string): string[] => entry.labels?.find((l: Json) => l.key === key)?.values ?? [];
const attribute = (entry: Json, key: string): string | undefined => entry.attributes?.find((a: Json) => a.key === key)?.value;

async function nvidiaCards(config: Config, ids: string[]): Promise<Facts> {
  const entries = new Map<string, Json>();
  for (let page = 0; page < 50; page += 1) {
    const q = JSON.stringify({ query: "*", filters: [{ field: "orgName", value: config.ngcOrg }], page, pageSize: 200 });
    const body = (await (await get(`${config.ngcBase}/search/catalog/resources/ENDPOINT?q=${encodeURIComponent(q)}`)).json()) as Json;
    const found: Json[] = (body.results ?? []).flatMap((group: Json) => group.resources ?? []);
    for (const entry of found) if (entry.orgName === config.ngcOrg) entries.set(entry.name, entry);
    if (found.length === 0 || page + 1 >= Number(body.resultPageTotal ?? 1)) break;
  }
  if (entries.size === 0) throw new Error("the catalog search returned no cards");

  const matches = matchByName(ids, [...entries.values()], (entry) => entry.name);
  const facts: Facts = new Map();
  await mapLimited([...matches], 6, async ([id, entry]) => {
    const publishers = labelsOf(entry, "publisher");
    if (publishers.length && !publishers.some((p) => squash(p) === squash(splitId(id).publisher))) return;
    const detail = (await (await get(`${config.ngcBase}/endpoints/${config.ngcOrg}/${encodeURIComponent(entry.name)}`)).json()) as Json;
    const text = String(detail.artifact?.description ?? "");
    const labels = labelsOf(entry, "general");
    const calls = Number(attribute(entry, "lastMonthApiInvocationCount"));
    facts.set(id, {
      context: contextFromCard(text),
      inputs: inputsFromCard(text),
      license: licenseFromCard(text),
      tools: labels.includes("Tool Use") ? true : null,
      labels,
      freeEndpoint: labels.includes("Free Endpoint"),
      monthlyCalls: Number.isFinite(calls) ? calls : null,
      cardDate: typeof entry.dateCreated === "string" ? entry.dateCreated.slice(0, 10) : null,
      cardName: entry.name
    });
  });
  return facts;
}

async function modelsDev(config: Config, ids: string[]): Promise<Facts> {
  const body = (await (await get(config.modelsDevUrl)).json()) as Json;
  const models = body.nvidia?.models as Record<string, Json> | undefined;
  if (!models || Object.keys(models).length === 0) throw new Error("no NVIDIA section found");
  const facts: Facts = new Map();
  for (const id of ids) {
    const m = models[id];
    if (!m) continue;
    facts.set(id, {
      context: m.limit?.context || null,
      maxOutput: m.limit?.output || null,
      tools: m.tool_call ?? null,
      reasoning: m.reasoning ?? null,
      structuredOutput: m.structured_output ?? null,
      inputs: m.modalities?.input ?? null,
      releaseDate: m.release_date ?? null,
      deprecated: m.status === "deprecated" ? true : null
    });
  }
  return facts;
}

async function epoch(config: Config, ids: string[]): Promise<Facts> {
  const zip = Buffer.from(await (await get(config.epochUrl, {}, 120_000)).arrayBuffer());
  const rows = parseCsv(readZipEntry(zip, "epoch_capabilities_index/eci_scores.csv").toString("utf8"))
    .filter((r) => r["Display name"] && Number.isFinite(Number.parseFloat(r.eci)));
  if (rows.length === 0) throw new Error("no scores found in the download");
  const facts: Facts = new Map();
  for (const [id, r] of matchByName(ids, rows, (row) => row["Display name"])) {
    facts.set(id, {
      intelligence: Number(r.eci),
      intelligenceLow: Number.parseFloat(r.eci_ci_low) || null,
      intelligenceHigh: Number.parseFloat(r.eci_ci_high) || null,
      scoredName: r["Display name"]
    });
  }
  return facts;
}

async function artificialAnalysis(config: Config, ids: string[]): Promise<Facts> {
  // One model has several entries, such as "GLM-5.3 (Max)", for different thinking effort. Keep the best.
  const best = new Map<string, { base: string; name: string; score: number }>();
  for (let page = 1; page <= 20; page += 1) {
    const body = (await (await get(`${config.artificialAnalysisBase}/language/models/free?page=${page}`, { "x-api-key": config.artificialAnalysisKey })).json()) as Json;
    for (const m of body.data ?? []) {
      const score = m.evaluations?.artificial_analysis_intelligence_index;
      if (typeof score !== "number") continue;
      const base = String(m.name).replace(/\s*\([^)]*\)\s*$/, "");
      const old = best.get(squash(base));
      if (!old || score > old.score) best.set(squash(base), { base, name: m.name, score });
    }
    if (!body.pagination?.has_more) break;
  }
  if (best.size === 0) throw new Error("no scores found in the answer");
  const facts: Facts = new Map();
  for (const [id, m] of matchByName(ids, [...best.values()], (entry) => entry.base)) {
    facts.set(id, { intelligence: m.score, scoredName: m.name });
  }
  return facts;
}

export interface RefreshResult {
  source: Source;
  ok: boolean;
  count: number;
  detail: string;
}

/** Reads every source. The model list comes first, because the others are matched to it. */
export async function refresh(store: Store, config: Config): Promise<RefreshResult[]> {
  const results: RefreshResult[] = [];
  const note = (source: Source, at: string, ok: boolean, count: number, detail: string) => {
    store.noteSourceRun({ source, at, ok, count, detail });
    results.push({ source, ok, count, detail });
  };

  try {
    const list = await nvidiaList(config);
    const at = new Date().toISOString();
    store.syncModels(list.map((m) => ({ id: m.id, ...splitId(m.id) })), at);
    for (const m of list) store.setKind(m.id, kindOf(m.id));
    store.syncFacts("nvidia-list", listFacts(list), at, WATCHED);
    note("nvidia-list", at, true, list.length, "");
  } catch (error) {
    note("nvidia-list", new Date().toISOString(), false, 0, shorten((error as Error).message));
    if (store.models().length === 0) return results;
  }

  const ids = store.models().filter((m) => m.listed).map((m) => m.id);
  const others: Array<[Source, () => Promise<Facts>]> = [
    ["nvidia-card", () => nvidiaCards(config, ids)],
    ["models.dev", () => modelsDev(config, ids)],
    ["epoch", () => epoch(config, ids)]
  ];
  if (config.artificialAnalysisKey) others.push(["artificial-analysis", () => artificialAnalysis(config, ids)]);

  await Promise.all(others.map(async ([source, read]) => {
    try {
      const facts = await read();
      const at = new Date().toISOString();
      store.syncFacts(source, facts, at, WATCHED);
      note(source, at, true, facts.size, "");
    } catch (error) {
      note(source, new Date().toISOString(), false, 0, shorten((error as Error).message));
    }
  }));
  return results;
}
