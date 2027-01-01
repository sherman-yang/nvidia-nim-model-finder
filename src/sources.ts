// Where the claimed values come from. Each source is read completely or not used at all,
// and a failing source leaves its earlier values, with their dates, in place.
import type { Config } from "./config.ts";
import type { Access, Source, Store } from "./db.ts";
import { contextFromCard, inputsFromCard, licenseFromCard } from "./card.ts";
import { parseApiReference, parseCard, parseIndex, SAFE_NAME } from "./catalog.ts";
import type { SiteApi } from "./catalog.ts";
import { shorten } from "./errors.ts";
import { kindOf, matchByName, splitId, squash } from "./identity.ts";
import { parseCsv, readZipEntry } from "./zip.ts";

type Json = Record<string, any>;
type Facts = Map<string, Record<string, unknown>>;

/** Changes of these fields are news for somebody who uses the model. */
const WATCHED = new Set(["context", "maxOutput", "tools", "structuredOutput", "freeEndpoint", "endpoints", "deprecated", "access", "endpointUrl", "runtimeStatus"]);

/** A request with headers carries a key, so it never follows a redirect to another address. */
async function get(url: string, headers: Record<string, string> = {}, timeoutMs = 60_000): Promise<Response> {
  const redirect = Object.keys(headers).length > 0 ? "error" : "follow";
  const response = await fetch(url, { headers, redirect, signal: AbortSignal.timeout(timeoutMs) });
  // An answer whose body is never read holds its connection open, so a failure is emptied first.
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
  }
  return response;
}

/** For pages that may not exist: a missing one is an answer, not a failure. */
async function maybeText(url: string): Promise<string | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
  }
  return await response.text();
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

/** Names are put into example commands that people copy, so only harmless characters are accepted. */
const VALID_ID = /^[A-Za-z0-9._:/-]+$/;

async function nvidiaList(config: Config, turn: Turn): Promise<Array<Json & { id: string }>> {
  await turn();
  const body = (await (await get(`${config.nimBase}/models`, config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {})).json()) as Json;
  const list = Array.isArray(body.data) ? body.data.filter((m: Json) => typeof m?.id === "string" && VALID_ID.test(m.id)) : [];
  // An empty list would mark every model as removed. That is never a plausible answer.
  if (list.length === 0) throw new Error("the model list has no valid names");
  return list;
}

function listFacts(list: Array<Json & { id: string }>): Facts {
  return new Map(list.map((m) => [m.id, {
    context: m.context_window ?? null,
    tools: m.supports_tools ?? null,
    reasoning: m.supports_thinking ?? null,
    structuredOutput: m.supports_structured_output ?? null,
    endpoints: m.supported_endpoints ?? null,
    onApiList: true
  }]));
}

// ---------- NVIDIA's catalogue, as it publishes it for machines ----------

export interface SiteModel {
  slug: string;
  publisher: string;
  name: string;
  title: string;
  description: string;
  updated: string | null;
  cardText: string;
  api: SiteApi | null;
}

/**
 * Reads /models.md and then, for every model it names, the model's own page and its API
 * reference. These pages are NVIDIA's documented interface for machines.
 */
async function readSite(config: Config): Promise<SiteModel[]> {
  const page = (path: string) => `${config.siteBase}/${config.ngcOrg}/${path}`;
  const index = parseIndex(await (await get(`${config.siteBase}/models.md`)).text(), config.ngcOrg);
  if (index.length === 0) throw new Error("the catalogue index names no models");

  const models = await mapLimited(index, 8, async (entry): Promise<SiteModel | null> => {
    const card = parseCard(await (await get(page(`${entry.slug}.md`))).text(), entry.slug);
    if (!card) return null;
    const reference = await maybeText(page(`${entry.slug}/apireference.md`));
    return {
      slug: entry.slug,
      publisher: card.publisher,
      name: card.name,
      // The index carries NVIDIA's display name; the page's own title field is often the slug.
      title: entry.title || card.title,
      description: card.description || entry.description,
      updated: card.updated,
      cardText: card.text,
      // No API reference means NVIDIA offers no web address for it here.
      api: reference ? parseApiReference(reference, config.nimBase) : null
    };
  });
  return models.filter((m): m is SiteModel => m !== null);
}

export interface Merged {
  id: string;
  publisher: string;
  name: string;
  slug: string | null;
  access: Access;
  site: SiteModel | null;
}

/** One entry per model, whether it is on the catalogue page, on the shared list, or on both. */
export function mergeModels(apiIds: string[], site: SiteModel[], nimBase: string): Merged[] {
  const onList = new Set(apiIds);
  const merged: Merged[] = [];
  const taken = new Set<string>();
  for (const m of site) {
    const url = m.api?.url ?? "";
    const access: Access = !m.api ? "none" : url.startsWith(`${nimBase}/`) ? "api" : "endpoint";
    // The API reference names the model as the API itself knows it. Only that name can be called.
    const id = access === "api" && m.api?.modelId ? m.api.modelId : `${m.publisher}/${m.name}`;
    if (taken.has(id)) continue;
    taken.add(id);
    merged.push({ id, publisher: splitId(id).publisher || m.publisher, name: splitId(id).name, slug: m.slug, access, site: m });
  }
  for (const id of onList) {
    if (taken.has(id)) continue;
    taken.add(id);
    merged.push({ id, ...splitId(id), slug: null, access: "api", site: null });
  }
  return merged;
}

function siteFacts(merged: Merged[]): Facts {
  const facts: Facts = new Map();
  for (const m of merged) {
    if (!m.site) continue;
    const s = m.site;
    facts.set(m.id, {
      onSite: true,
      slug: s.slug,
      pageUrl: `https://build.nvidia.com/${s.publisher}/${s.name}`,
      title: s.title,
      description: s.description,
      access: m.access,
      endpointUrl: s.api?.url ?? null,
      endpointMethod: s.api?.method ?? null,
      exampleBody: s.api?.example ?? null,
      context: contextFromCard(s.cardText),
      inputs: inputsFromCard(s.cardText),
      license: licenseFromCard(s.cardText),
      cardDate: s.updated
    });
  }
  return facts;
}

// ---------- The catalogue's own labels and usage counts ----------

const labelsOf = (entry: Json, key: string): string[] => entry.labels?.find((l: Json) => l.key === key)?.values ?? [];
const attribute = (entry: Json, key: string): string | undefined => entry.attributes?.find((a: Json) => a.key === key)?.value;

async function nvidiaCards(config: Config, merged: Merged[]): Promise<Facts> {
  const entries = new Map<string, Json>();
  for (let page = 0; page < 50; page += 1) {
    const q = JSON.stringify({ query: "*", filters: [{ field: "orgName", value: config.ngcOrg }], page, pageSize: 200 });
    const body = (await (await get(`${config.ngcBase}/search/catalog/resources/ENDPOINT?q=${encodeURIComponent(q)}`)).json()) as Json;
    const found: Json[] = (body.results ?? []).flatMap((group: Json) => group.resources ?? []);
    for (const entry of found) if (entry.orgName === config.ngcOrg && SAFE_NAME.test(String(entry.name))) entries.set(entry.name, entry);
    if (found.length === 0 || page + 1 >= Number(body.resultPageTotal ?? 1)) break;
  }
  if (entries.size === 0) throw new Error("the catalogue search returned no cards");

  // A model that came from the catalogue page carries its own name, so it needs no guessing.
  const found = new Map<string, Json>();
  const left: string[] = [];
  for (const m of merged) {
    const exact = m.slug ? entries.get(m.slug) : undefined;
    if (exact) found.set(m.id, exact);
    else left.push(m.id);
  }
  const rest = [...entries.values()].filter((e) => ![...found.values()].includes(e));
  for (const [id, entry] of matchByName(left, rest, (e) => e.name)) {
    const publishers = labelsOf(entry, "publisher");
    if (publishers.length && !publishers.some((p) => squash(p) === squash(splitId(id).publisher))) continue;
    found.set(id, entry);
  }

  // The catalogue page already carries the model card. Only a model that has none needs the
  // card text from the catalogue's own detail page.
  const withoutCard = new Set(merged.filter((m) => !m.site).map((m) => m.id));
  const texts = new Map<string, string>();
  await mapLimited([...found].filter(([id]) => withoutCard.has(id)), 6, async ([id, entry]) => {
    const detail = (await (await get(`${config.ngcBase}/endpoints/${config.ngcOrg}/${encodeURIComponent(entry.name)}`)).json()) as Json;
    texts.set(id, String(detail.artifact?.description ?? ""));
  });

  const facts: Facts = new Map();
  for (const [id, entry] of found) {
    const labels = labelsOf(entry, "general");
    const calls = Number(attribute(entry, "lastMonthApiInvocationCount"));
    const deprecation = attribute(entry, "DEPRECATION") ?? attribute(entry, "deprecation_date");
    const text = texts.get(id);
    facts.set(id, {
      ...(text === undefined ? {} : { context: contextFromCard(text), inputs: inputsFromCard(text), license: licenseFromCard(text) }),
      labels,
      tools: labels.includes("Tool Use") ? true : null,
      freeEndpoint: labels.includes("Free Endpoint"),
      partnerEndpoint: labels.includes("Partner Endpoint"),
      downloadable: labels.includes("Download Available"),
      monthlyCalls: Number.isFinite(calls) ? calls : null,
      deprecatedAt: deprecation && /^\d{4}-\d{2}-\d{2}/.test(deprecation) ? deprecation.slice(0, 10) : null,
      cardDate: typeof entry.dateCreated === "string" ? entry.dateCreated.slice(0, 10) : null,
      cardName: entry.name
    });
  }
  return facts;
}

/**
 * NVIDIA's own list of the functions behind the models, with the state of each. Reading it
 * sends nothing to a model, so every model gets a state without being tested.
 */
async function nvcfStatus(config: Config, merged: Merged[], turn: Turn): Promise<Facts> {
  await turn();
  const body = (await (await get(`${config.nvcfBase}/nvcf/functions`, { Authorization: `Bearer ${config.apiKey}` })).json()) as Json;
  const functions: Json[] = Array.isArray(body.functions) ? body.functions.filter((f: Json) => typeof f?.name === "string" && typeof f?.status === "string") : [];
  if (functions.length === 0) throw new Error("the function list is empty");
  // One model can have several functions; the best state is the one that counts.
  const RANK: Record<string, number> = { ACTIVE: 4, DEPLOYING: 3, DEGRADING: 2, DEGRADED: 1, INACTIVE: 0, ERROR: 0 };
  const best = new Map<string, Json>();
  for (const f of functions) {
    // Most functions are named after the model with a team name in front: ai-flux_2-klein-4b, ai4m-body-pose.
    for (const key of new Set([squash(f.name), squash(f.name.replace(/^(ai|ai4m|kumo)[-_]/, ""))])) {
      const old = best.get(key);
      if (!old || (RANK[f.status] ?? 0) > (RANK[old.status] ?? 0)) best.set(key, f);
    }
  }
  const facts: Facts = new Map();
  for (const m of merged) {
    const hit = (m.slug ? best.get(squash(m.slug)) : undefined) ?? best.get(squash(m.name));
    if (hit) facts.set(m.id, { runtimeStatus: hit.status, runtimeName: hit.name });
  }
  return facts;
}

// ---------- Values from outside NVIDIA ----------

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

// ---------- Reading everything ----------

export interface RefreshResult {
  source: Source;
  ok: boolean;
  count: number;
  detail: string;
}

/** Which models a source knew about last time, so a failed read does not remove them. */
function knownFrom(store: Store, source: Source): Set<string> {
  return new Set(store.facts().filter((f) => f.source === source).map((f) => f.modelId));
}

/** Waits until the shared queue allows one more request with the key. */
type Turn = () => Promise<void>;

/** Reads every source. The lists come first, because the others are matched to them. */
export async function refresh(store: Store, config: Config, turn: Turn = async () => {}): Promise<RefreshResult[]> {
  const results: RefreshResult[] = [];
  const note = (source: Source, ok: boolean, count: number, detail: string, at = new Date().toISOString()) => {
    store.noteSourceRun({ source, at, ok, count, detail });
    results.push({ source, ok, count, detail });
  };

  const [list, site] = await Promise.all([
    nvidiaList(config, turn).then((value) => ({ value, error: "" }), (error: Error) => ({ value: [] as Array<Json & { id: string }>, error: shorten(error.message) })),
    readSite(config).then((value) => ({ value, error: "" }), (error: Error) => ({ value: [] as SiteModel[], error: shorten(error.message) }))
  ]);
  // Only a source that was read before can bring news. Its first reading is a starting point.
  const readBefore = new Set(store.sourceRuns().filter((s) => s.lastOkAt).map((s) => s.source));
  // Without the model pages a kind would be judged from less than last time, so it stays as it is.
  const settled = new Set(site.error ? store.models().filter((m) => m.access !== "unknown").map((m) => m.id) : []);
  note("nvidia-list", list.error === "", list.value.length, list.error);
  note("nvidia-site", site.error === "", site.value.length, site.error);
  if (list.error && site.error) return results;

  // A source that could not be read keeps the models it brought last time.
  const kept = store.models().filter((m) => m.listed
    && ((list.error !== "" && knownFrom(store, "nvidia-list").has(m.id)) || (site.error !== "" && knownFrom(store, "nvidia-site").has(m.id))));
  const merged = mergeModels(list.value.map((m) => m.id), site.value, config.nimBase);
  const have = new Set(merged.map((m) => m.id));
  const all: Merged[] = [...merged, ...kept.filter((m) => !have.has(m.id)).map((m) => ({ id: m.id, publisher: m.publisher, name: m.name, slug: null, access: m.access, site: null }))];

  const at = new Date().toISOString();
  const news = new Set([
    ...(readBefore.has("nvidia-list") ? list.value.map((m) => m.id) : []),
    ...(readBefore.has("nvidia-site") ? merged.filter((m) => m.site).map((m) => m.id) : [])
  ]);
  store.syncModels(all.map((m) => ({ id: m.id, publisher: m.publisher, name: m.name })), at, news);
  if (!list.error) store.syncFacts("nvidia-list", listFacts(list.value), at, WATCHED);
  if (!site.error) store.syncFacts("nvidia-site", siteFacts(merged), at, WATCHED);

  // The catalogue's labels say what a model is for, so they are read before the kinds are set.
  let labels = new Map<string, string[]>();
  try {
    const facts = await nvidiaCards(config, all);
    const now = new Date().toISOString();
    store.syncFacts("nvidia-card", facts, now, WATCHED);
    labels = new Map([...facts].map(([id, f]) => [id, (f.labels as string[]) ?? []]));
    note("nvidia-card", true, facts.size, "", now);
  } catch (error) {
    note("nvidia-card", false, 0, shorten((error as Error).message));
    for (const f of store.facts()) if (f.source === "nvidia-card" && f.field === "labels") labels.set(f.modelId, f.value as string[]);
  }
  for (const m of all) {
    if (settled.has(m.id)) continue;
    store.setShape(m.id, kindOf(m.id, labels.get(m.id), `${m.site?.title ?? ""} ${m.site?.description ?? ""}`, m.access === "api"), m.access);
  }

  const ids = store.models().filter((m) => m.listed).map((m) => m.id);
  const others: Array<[Source, () => Promise<Facts>]> = [
    ["models.dev", () => modelsDev(config, ids)],
    ["epoch", () => epoch(config, ids)]
  ];
  if (config.apiKey) others.push(["nvidia-status", () => nvcfStatus(config, all, turn)]);
  if (config.artificialAnalysisKey) others.push(["artificial-analysis", () => artificialAnalysis(config, ids)]);

  await Promise.all(others.map(async ([source, read]) => {
    try {
      const facts = await read();
      const now = new Date().toISOString();
      store.syncFacts(source, facts, now, WATCHED);
      note(source, true, facts.size, "", now);
    } catch (error) {
      note(source, false, 0, shorten((error as Error).message));
    }
  }));
  return results;
}
