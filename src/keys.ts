// The two API keys. They come from the environment or from the page. A key from the page is kept in
// a file that only the user's own account can read, and it goes before the one in the environment.
import fs from "node:fs";
import path from "node:path";
import type { Config } from "./config.ts";
import type { Source } from "./db.ts";

export type KeyName = "nvidia" | "artificialAnalysis";
/** Where each key lives in the settings, and the source that can only be read with it. */
const KEYS: Record<KeyName, { field: "apiKey" | "artificialAnalysisKey"; source: Source }> = {
  nvidia: { field: "apiKey", source: "nvidia-status" },
  artificialAnalysis: { field: "artificialAnalysisKey", source: "artificial-analysis" }
};
const NAMES = Object.keys(KEYS) as KeyName[];
export const isKeyName = (name: unknown): name is KeyName => NAMES.includes(name as KeyName);
export const sourceOf = (name: KeyName): Source => KEYS[name].source;

/** Printable characters without spaces, so a key can never add a line to a request. */
const KEY = /^[\x21-\x7e]{8,300}$/;
export const looksLikeKey = (text: unknown): text is string => typeof text === "string" && KEY.test(text);

export class Keys {
  readonly #config: Config;
  readonly #file: string;
  readonly #environment: Record<KeyName, string>;
  #saved: Partial<Record<KeyName, string>> = {};
  /** When the NVIDIA key last changed: older refusals say nothing about it. */
  changedAt = 0;

  /** From now on `config` holds the keys in use. */
  constructor(config: Config, file = path.join(config.dataDir, "keys.json")) {
    this.#config = config;
    this.#file = file;
    this.#environment = { nvidia: config.apiKey, artificialAnalysis: config.artificialAnalysisKey };
    this.#read();
    this.#apply();
  }

  /** What the page may know: where a key comes from, never the key. */
  state(): Record<KeyName, "page" | "environment" | null> {
    const from = (name: KeyName) => (this.#saved[name] ? "page" : this.#environment[name] ? "environment" : null);
    return { nvidia: from("nvidia"), artificialAnalysis: from("artificialAnalysis") };
  }

  save(name: KeyName, key: string): void {
    if (!looksLikeKey(key)) throw new Error("this does not look like a key");
    this.#change({ ...this.#saved, [name]: key }, name);
  }

  remove(name: KeyName): void {
    const { [name]: _, ...rest } = this.#saved;
    this.#change(rest, name);
  }

  #change(next: Partial<Record<KeyName, string>>, name: KeyName): void {
    this.#write(next);
    this.#saved = next;
    if (name === "nvidia") this.changedAt = Date.now();
    this.#apply();
  }

  #apply(): void {
    for (const name of NAMES) this.#config[KEYS[name].field] = this.#saved[name] ?? this.#environment[name];
  }

  #read(): void {
    let text: string;
    try {
      // A copied or restored file may be open to others.
      if (fs.statSync(this.#file).mode & 0o077) fs.chmodSync(this.#file, 0o600);
      text = fs.readFileSync(this.#file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(`The saved keys could not be read (${(error as NodeJS.ErrnoException).code}).`);
      return;
    }
    try {
      const saved = JSON.parse(text) as Record<string, unknown> | null;
      for (const name of NAMES) if (looksLikeKey(saved?.[name])) this.#saved[name] = saved[name] as string;
    } catch {
      console.error("The file with the saved keys is damaged. Save the keys again on the page.");
    }
  }

  /** Writes a new file first, so that a crash never leaves half a file or an open one. */
  #write(keys: Partial<Record<KeyName, string>>): void {
    if (Object.keys(keys).length === 0) return fs.rmSync(this.#file, { force: true });
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const draft = `${this.#file}.new`;
    fs.rmSync(draft, { force: true });
    fs.writeFileSync(draft, `${JSON.stringify(keys)}\n`, { mode: 0o600, flag: "wx" });
    fs.renameSync(draft, this.#file);
  }
}

export type Verdict = "accepted" | "refused" | "unclear";

/**
 * Asks Artificial Analysis for its first page. Redirects are refused, so that the key never
 * travels to another address.
 */
export async function checkArtificialAnalysis(config: Config, key: string): Promise<Verdict> {
  return answerTo(`${config.artificialAnalysisBase}/language/models/free?page=1`, { "x-api-key": key });
}

/** NVIDIA's function list needs a key and uses no model. */
export async function checkNvidia(config: Config, key: string): Promise<Verdict> {
  return answerTo(`${config.nvcfBase}/nvcf/functions`, { Authorization: `Bearer ${key}` });
}

async function answerTo(url: string, headers: Record<string, string>): Promise<Verdict> {
  try {
    const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(30_000) });
    await response.body?.cancel();
    return response.ok ? "accepted" : response.status === 401 || response.status === 403 ? "refused" : "unclear";
  } catch {
    return "unclear";
  }
}
