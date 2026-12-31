// NVIDIA publishes its catalogue for machines at build.nvidia.com: an index at /models.md, one
// page per model at /<org>/<slug>.md, and its OpenAPI as text at /<org>/<slug>/apireference.md.
// Those pages, not the website's HTML, are what this file reads. Everything here is outside text,
// so only names and addresses that look harmless are accepted.

export interface SiteEntry {
  slug: string;
  title: string;
  description: string;
}

export interface SiteCard {
  publisher: string;
  name: string;
  title: string;
  description: string;
  updated: string | null;
  text: string;
}

export interface SiteApi {
  /** The complete address, as NVIDIA writes it. */
  url: string;
  method: string;
  /** The model name to send, when the route takes one. */
  modelId: string | null;
  /** NVIDIA's own example request, ready to send. */
  example: string | null;
}

/** Names go into addresses and into example commands that people copy. */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** The index lists every model twice, once per section. The first mention wins. */
export function parseIndex(text: string, org: string): SiteEntry[] {
  const found = new Map<string, SiteEntry>();
  const line = new RegExp(`^- \\[([^\\]]+)\\]\\(/${org}/([^)]+)\\.md\\)(?:\\s+[—-]\\s+(.*))?$`, "gm");
  for (const m of text.matchAll(line)) {
    const slug = m[2];
    if (!SAFE_NAME.test(slug) || found.has(slug)) continue;
    found.set(slug, { slug, title: m[1].trim(), description: (m[3] ?? "").trim() });
  }
  return [...found.values()];
}

function frontMatter(text: string): Record<string, string> {
  const end = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  if (end === -1) return {};
  const fields: Record<string, string> = {};
  for (const line of text.slice(4, end).split("\n")) {
    const m = /^([a-z]+):\s*"?(.*?)"?\s*$/.exec(line);
    if (m) fields[m[1]] = m[2];
  }
  return fields;
}

const body = (text: string): string => {
  const end = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  return end === -1 ? text : text.slice(end + 4);
};

/** Reads one model's page. The publisher and name come from the address NVIDIA calls canonical. */
export function parseCard(text: string, slug: string): SiteCard | null {
  const f = frontMatter(text);
  const canonical = /^https:\/\/build\.nvidia\.com\/([^/\s]+)\/([^/\s?#]+)\/?$/.exec(f.canonical ?? "");
  const publisher = canonical?.[1] ?? f.publisher ?? "";
  const name = canonical?.[2] ?? slug;
  if (!SAFE_NAME.test(publisher) || !SAFE_NAME.test(name)) return null;
  const updated = /^\d{4}-\d{2}-\d{2}/.exec(f.updated ?? "")?.[0] ?? null;
  return { publisher, name, title: f.title || slug, description: f.description ?? "", updated, text: body(text) };
}

const NVIDIA_URL = /^https:\/\/[a-z0-9-]+\.api\.nvidia\.com\//;
/** Harmless characters only: these addresses are called with the key and copied into a shell. */
const PLAIN_URL = /^https?:\/\/[A-Za-z0-9.:-]+\/[A-Za-z0-9._~/-]*$/;

/** An address that may be called and shown: NVIDIA's own, or one under the API address in use. */
export const isApiAddress = (url: string, nimBase: string): boolean =>
  PLAIN_URL.test(url) && (NVIDIA_URL.test(url) || url.startsWith(`${nimBase}/`));

/**
 * Reads the OpenAPI page: the first route that takes a request, the model name it expects, and
 * NVIDIA's example. Any other address is dropped, so a tampered page cannot send a request elsewhere.
 */
export function parseApiReference(page: string, nimBase: string): SiteApi | null {
  const routes = [...page.matchAll(/^- (POST|GET) `(\S+?)`[^\S\n]*$/gm)];
  const route = routes.find((r) => r[1] === "POST") ?? routes[0];
  if (!route || !isApiAddress(route[2], nimBase)) return null;
  const text = page.slice(route.index);
  const idInExample = /"model"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  const idInSchema = /"model"\s*:\s*\{[^{}]*"default"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  const modelId = [idInSchema, idInExample].find((id) => id && SAFE_ID.test(id)) ?? null;
  return { url: route[2], method: route[1], modelId, example: exampleBody(text) };
}

/** The example under "Request body", which NVIDIA writes out in full. */
function exampleBody(text: string): string | null {
  const start = text.indexOf("### Request body");
  if (start === -1) return null;
  const section = text.slice(start, text.indexOf("\n### ", start + 10) + 1 || undefined);
  const blocks = [...section.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  for (const block of blocks) {
    try {
      const value = JSON.parse(block);
      // The first block only points at a schema; the one after it is the example itself.
      // Some pages write the example as one quoted string. That is NVIDIA's own text; keep it as it is.
      if (typeof value === "string" && value.trim()) return value;
      if (value && typeof value === "object" && !("schema" in value) && !("$ref" in value)) return JSON.stringify(value, null, 2);
    } catch { /* not JSON: skip */ }
  }
  return null;
}
