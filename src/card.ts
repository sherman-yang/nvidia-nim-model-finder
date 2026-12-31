// Reads the context window and a few other facts out of the text of a model card.

/** "128K" is 131072 and "1M" is 1048576, as model makers use them. "1 million" is 1000000. */
export function parseTokens(raw: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*(k|m|million)?$/i.exec(raw.trim().replace(/,/g, ""));
  if (!m) return null;
  const unit = m[2]?.toLowerCase();
  const factor = unit === "k" ? 1024 : unit === "m" ? 1024 ** 2 : unit === "million" ? 1e6 : 1;
  const value = Math.round(Number(m[1]) * factor);
  return value > 0 ? value : null;
}

const S = "[*\\s:=]*";
const N = "([0-9][0-9.,]*\\s*(?:million|[KkMm])?)";
const U = "([0-9][0-9.,]*\\s*(?:million|[KkMm]))";
const W = "context\\s+(?:length|window|size)";
const T = "\\s*tokens?\\b";

// Most specific wording first. A bare number must be followed by "tokens".
const CONTEXT = [
  `input\\s+context\\s+length\\s*\\(ISL\\)${S}${N}\\b`,
  `${W}${S}(?:up\\s+to\\s+)?${N}${T}`,
  `${W}${S}(?:up\\s+to\\s+)?${U}\\b`,
  `up\\s+to${S}${N}${T}\\s+(?:of\\s+)?context`,
  `input\\s*\\+\\s*output\\s+tokens?${S}${U}\\b`,
  `maximum\\s+context\\s+length\\s+(?:is|of)\\s+${N}\\b`,
  `total\\s+input\\s+context\\s+(?:of\\s+)?${S}${U}${T}`,
  `max(?:imum)?\\s+input\\s+(?:length|context|tokens?)${S}${N}${T}`,
  `context\\s+lengths?\\s+of\\s+(?:up\\s+to\\s+)?${N}${T}`,
  `context\\s+support\\s+up\\s+to\\s+${N}${T}`,
  `context\\s+length\\s+of\\s+up\\s+to\\s+${U}\\b`,
  `supports?\\s+up\\s+to\\s+${U}\\s+(?:tokens?\\s+(?:of\\s+)?)?context`,
  `maximum\\s+of\\s+${N}\\s+input\\s+tokens?\\b`,
  `\\b${U}\\s+(?:maximum\\s+)?${W}\\b`,
  `\\b${U}[-\\s]token\\s+context\\b`,
  `${W}[^|\\n]*\\|[^|\\n0-9]*${N}`
].map((source) => new RegExp(source, "i"));

const plausible = (value: number | null): value is number => value !== null && value >= 512 && value <= 100 * 1024 ** 2;

export function contextFromCard(text: string): number | null {
  for (const pattern of CONTEXT) {
    const value = parseTokens(pattern.exec(text)?.[1] ?? "");
    if (plausible(value)) return value;
  }
  return null;
}

const INPUTS = ["text", "image", "video", "audio"];

/** Input types the card names, or null when it has no such line. */
export function inputsFromCard(text: string): string[] | null {
  const line = /input\s+types?(?:\(s\))?\s*[:*|]+\s*\**\s*([^\n]+)/i.exec(text)?.[1]?.toLowerCase();
  if (!line) return null;
  const found = INPUTS.filter((type) => new RegExp(`\\b${type}s?\\b`).test(line));
  return found.length ? found : null;
}

export function licenseFromCard(text: string): string | null {
  const m = /additional\s+information[:\s]*\**\s*\[([^\]]+)\]/i.exec(text) ?? /licen[cs]e\s*[:*|]+\s*\**\s*\[([^\]]+)\]/i.exec(text);
  return m ? m[1].trim() : null;
}
