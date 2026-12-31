// Sorting by several columns: a list of { key, up }, the most important one first.

/** Columns where a small value or an early letter is the best one. Everywhere else the largest is. */
const UPWARD = new Set(["name", "ttft"]);
const START = "score";

/** The first click on a column: the best values come first. */
export const best = (key) => ({ key, up: UPWARD.has(key) });

/** Best values first, then the other way round, then not sorted. A new column goes behind the others. */
export function clickSort(order, key) {
  const now = order.find((x) => x.key === key);
  if (!now) return [...order, best(key)];
  return now.up === best(key).up
    ? order.map((x) => (x === now ? { key, up: !x.up } : x))
    : order.filter((x) => x !== now);
}

/** Reads "uptime,score-up" from the page address. `up` stands in addresses that name one column. */
export function readSort(text, up, known) {
  if (text === "none") return [];
  const order = [];
  for (const part of (text ?? START).split(",")) {
    const [, key, direction] = /^(\w+)(?:-(up|down))?$/.exec(part) ?? [];
    if (!known.includes(key) || order.some((x) => x.key === key)) continue;
    order.push(direction ? { key, up: direction === "up" } : up !== null && !text?.includes(",") ? { key, up: up === "1" } : best(key));
  }
  return order.length ? order : [best(START)];
}

/** The text for the page address, or null for the order the page starts with. */
export function writeSort(order) {
  const text = order.map(({ key, up }) => (up === best(key).up ? key : `${key}-${up ? "up" : "down"}`)).join(",") || "none";
  return text === START ? null : text;
}

/** A row without a value comes last in either direction. Equal rows are ordered by name. */
export function sortRows(rows, order, valueOf, nameOf) {
  return [...rows].sort((a, b) => {
    for (const { key, up } of order) {
      const [x, y] = [valueOf(key, a) ?? null, valueOf(key, b) ?? null];
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      return (x < y ? -1 : 1) * (up ? 1 : -1);
    }
    return nameOf(a).localeCompare(nameOf(b));
  });
}
