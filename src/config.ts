// Settings come from environment variables only. The API key is never read from a file.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** NVIDIA's commonly reported account limit is 40 requests per minute, so we stay below it. */
export const MAX_RPM = 39;

export interface Config {
  apiKey: string;
  artificialAnalysisKey: string;
  host: string;
  port: number;
  dataDir: string;
  rpm: number;
  refreshHours: number;
  idleTimeoutMs: number;
  /** A test somebody is waiting for may wait longer, because some models really are this slow. */
  slowTimeoutMs: number;
  hardTimeoutMs: number;
  maxRetries429: number;
  backoff429Ms: number;
  nimBase: string;
  siteBase: string;
  nvcfBase: string;
  ngcBase: string;
  ngcOrg: string;
  modelsDevUrl: string;
  epochUrl: string;
  artificialAnalysisBase: string;
}

type Env = Record<string, string | undefined>;

function num(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number from ${min} to ${max}, but it is "${raw}".`);
  }
  return value;
}

/** The page has no login, and its tests spend the owner's quota. So it stays on this computer. */
function localHost(env: Env): string {
  const host = env.HOST?.trim() || "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`HOST must be 127.0.0.1 or localhost, but it is "${host}". The page is only for this computer.`);
  }
  return host;
}

export function loadConfig(env: Env = process.env): Config {
  return {
    apiKey: (env.NVIDIA_API_KEY ?? "").trim(),
    artificialAnalysisKey: (env.ARTIFICIAL_ANALYSIS_API_KEY ?? "").trim(),
    host: localHost(env),
    port: num(env, "PORT", 4920, 0, 65535),
    dataDir: path.resolve(ROOT, env.NIM_DATA_DIR?.trim() || "data"),
    rpm: num(env, "NIM_RPM", MAX_RPM, 1, MAX_RPM),
    refreshHours: num(env, "REFRESH_HOURS", 12, 1, 720),
    idleTimeoutMs: num(env, "IDLE_TIMEOUT_MS", 60_000, 50, 600_000),
    slowTimeoutMs: num(env, "SLOW_TIMEOUT_MS", 180_000, 50, 600_000),
    hardTimeoutMs: num(env, "HARD_TIMEOUT_MS", 300_000, 100, 1_800_000),
    maxRetries429: num(env, "MAX_429_RETRIES", 2, 0, 5),
    backoff429Ms: num(env, "BACKOFF_429_MS", 10_000, 1, 600_000),
    nimBase: env.NIM_API_BASE?.trim() || "https://integrate.api.nvidia.com/v1",
    siteBase: env.NIM_SITE_BASE?.trim() || "https://build.nvidia.com",
    nvcfBase: env.NVCF_BASE?.trim() || "https://api.nvcf.nvidia.com/v2",
    ngcBase: env.NGC_BASE?.trim() || "https://api.ngc.nvidia.com/v2",
    ngcOrg: env.NGC_ORG?.trim() || "qc69jvmznzxy",
    modelsDevUrl: env.MODELS_DEV_URL?.trim() || "https://models.dev/api.json",
    epochUrl: env.EPOCH_URL?.trim() || "https://epoch.ai/data/benchmark_data.zip",
    artificialAnalysisBase: env.ARTIFICIAL_ANALYSIS_BASE?.trim() || "https://artificialanalysis.ai/api/v2"
  };
}
