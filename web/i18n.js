// The two languages of the page. The English text is the key; zh.js holds the Chinese one.
import { DETAILS, REASONS, TEXTS } from "./zh.js";

const fill = (text, values) => text.replace(/\{(\d+)\}/g, (_, i) => String(values[i]));

/** Finds the pattern a text of the server was made from, and fills its translation. */
export function matcher(patterns, inner = (part) => part) {
  const list = Object.entries(patterns).map(([english, chinese]) => {
    const order = [];
    const source = english.split(/\{(\d+)\}/).map((part, i) => {
      if (i % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      order.push(Number(part));
      return "([\\s\\S]+?)";
    }).join("");
    return [new RegExp(`^${source}$`), order, chinese];
  });
  return (text) => {
    for (const [pattern, order, chinese] of list) {
      const found = pattern.exec(text);
      if (!found) continue;
      const values = [];
      order.forEach((place, i) => { values[place] = inner(found[i + 1]); });
      return fill(chinese, values);
    }
    return null;
  };
}

/**
 * t: a text of the page, as t`${n} models` or t(text).
 * rich: the same for a text with elements in it; gives a list for h().
 * said, reason: texts that come finished from the server. What NVIDIA wrote stays as it is.
 */
export function translator(lang) {
  const chinese = lang === "zh";
  const look = (key) => (chinese ? TEXTS[key] ?? key : key);
  const keyOf = (strings) => strings.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
  const t = (text, ...values) => (Array.isArray(text) ? fill(look(keyOf(text)), values) : look(text));
  const rich = (strings, ...values) => look(keyOf(strings)).split(/\{(\d+)\}/).map((part, i) => (i % 2 ? values[Number(part)] : part));
  const details = matcher(DETAILS, (part) => said(part));
  const reasons = matcher(REASONS, look);
  const said = (text) => (chinese && typeof text === "string" ? TEXTS[text] ?? details(text) ?? text : text);
  const reason = (text) => (chinese ? reasons(text) ?? text : text);
  return { t, rich, said, reason, comma: chinese ? "，" : ", ", stop: chinese ? "。" : ". " };
}
