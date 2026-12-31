// The same model is spelled differently everywhere: "glm-5-3-flash", "GLM-5.3-Flash" and
// "z-ai/glm-5.3-flash". A match is used only when it is unambiguous; otherwise there is none.
import type { Kind } from "./db.ts";

export function splitId(id: string): { publisher: string; name: string } {
  const slash = id.indexOf("/");
  return slash === -1 ? { publisher: "", name: id } : { publisher: id.slice(0, slash), name: id.slice(slash + 1) };
}

export const squash = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9.]+/);
const PACKAGING = /^(it|instruct|chat|preview)$/;
const SIZE = /^a?\d+(\.\d+)?[bm]$/;

/** Without packaging words: "gemma-3-12b-it" becomes "gemma312b". */
const plain = (text: string): string => squash(words(text).filter((w) => !PACKAGING.test(w)).join(""));

/** Without sizes too: "nemotron-3-ultra-550b-a55b" becomes "nemotron3ultra". */
export const family = (text: string): string => squash(words(text).filter((w) => !PACKAGING.test(w) && !SIZE.test(w)).join(""));

/**
 * Finds the entry for each model id: by the complete name, then without packaging words, then by
 * family. The family step only accepts entries that name no size themselves.
 * A key that belongs to two entries, or to two of our models, matches nothing.
 */
export function matchByName<T>(ids: string[], entries: T[], nameOf: (entry: T) => string): Map<string, T> {
  const steps: Array<{ mine: (text: string) => string; theirs: (text: string) => string }> = [
    { mine: squash, theirs: squash },
    { mine: plain, theirs: plain },
    { mine: family, theirs: (text) => (family(text) === plain(text) ? family(text) : "") }
  ];
  const result = new Map<string, T>();
  for (const { mine, theirs } of steps) {
    const index = new Map<string, T | null>();
    for (const entry of entries) {
      const key = theirs(nameOf(entry));
      if (key) index.set(key, index.has(key) ? null : entry);
    }
    const count = new Map<string, number>();
    for (const id of ids) {
      const key = mine(splitId(id).name);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    for (const id of ids) {
      const key = mine(splitId(id).name);
      const hit = index.get(key);
      if (hit && count.get(key) === 1 && !result.has(id)) result.set(id, hit);
    }
  }
  return result;
}

/**
 * What a model is for, read from its name, NVIDIA's labels and its description.
 * The order matters: the first match wins, so the narrow kinds come before the wide ones.
 */
const KINDS: Array<[Kind, RegExp]> = [
  ["rerank", /\brerank/],
  ["embedding", /\bembed|nvclip|\bbge-/],
  ["safety", /\bguard|content safety|jailbreak|topic-control|prompt injection|safety and moderation\b/],
  ["extraction", /\bpii|gliner|-parse|\bocr\b|table extraction|document parsing|entity extraction|optical character\b/],
  ["detection", /\bdetector|object detection|chart detection|table detection|forensics\b/],
  ["translation", /\btext translation|machine translation|-translate-|-nmt\b/],
  ["decision", /\bdecision|decider\b/],
  ["code-completion", /\bstarcoder/],
  ["video", /\blipsync|speaker-detection|body-pose|eyecontact|relighting\b/],
  ["speech", /\basr\b|\btts\b|speech|transcri|voice|parakeet|conformer|audio|magpie|whisper|chatterbox|denois/],
  ["biology", /\bbiology|protein|drug discovery|\bdna\b|\brna\b|molecul|docking|folding|bionemo|chemistry|genom/],
  ["video", /\bvideo|animate\b/],
  ["image", /\bimage|text-to-3d|diffusion|flux|trellis\b/],
  ["science", /\bweather|climate|quantum|calibration|route optimization|cuopt|tabular|relational|earth-2\b/]
];

/**
 * NVIDIA labels every model that people talk to as "chat", so that label decides. Without it the
 * words do. A model called with messages is a chat model unless its words name a narrower task.
 */
export function kindOf(id: string, labels: string[] = [], about = "", chatApi = false): Kind {
  if (labels.some((label) => label.toLowerCase() === "chat")) return "chat";
  const text = [splitId(id).name, ...labels, about].join(" ").toLowerCase();
  const found = KINDS.find(([, pattern]) => pattern.test(text))?.[0];
  if (chatApi && (found === undefined || found === "image" || found === "video" || found === "science")) return "chat";
  return found ?? "chat";
}
