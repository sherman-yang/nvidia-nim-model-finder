// Sorting the table by several columns.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { ROOT } from "../src/config.ts";

const { clickSort, readSort, sortRows, writeSort } = await import(path.join(ROOT, "web", "sort.js"));
const known = ["name", "score", "uptime", "ttft"];
const down = (key: string) => ({ key, up: false });
const up = (key: string) => ({ key, up: true });

test("a click shows the best values first, then the other way round, then no sorting", () => {
  let order = clickSort([], "uptime");
  assert.deepEqual(order, [down("uptime")]);
  order = clickSort(order, "uptime");
  assert.deepEqual(order, [up("uptime")]);
  assert.deepEqual(clickSort(order, "uptime"), []);
  assert.deepEqual(clickSort([], "ttft"), [up("ttft")], "a short wait is the best one");
});

test("another column goes behind the others, and each keeps its place", () => {
  const order = clickSort(clickSort(clickSort([], "score"), "uptime"), "ttft");
  assert.deepEqual(order, [down("score"), down("uptime"), up("ttft")]);
  const turned = clickSort(order, "uptime");
  assert.deepEqual(turned, [down("score"), up("uptime"), up("ttft")]);
  assert.deepEqual(clickSort(turned, "uptime"), [down("score"), up("ttft")]);
});

test("a later column decides only between equal values, and missing values stay last", () => {
  const rows = [
    { id: "d", score: null, uptime: 1 }, { id: "a", score: 150, uptime: 0.9 }, { id: "b", score: 150, uptime: 1 },
    { id: "c", score: 160, uptime: 0.5 }, { id: "e", score: null, uptime: null }, { id: "f", score: null, uptime: 1 }
  ] as Array<Record<string, any>>;
  const ids = (order: unknown) => sortRows(rows, order, (key: string, r: Record<string, any>) => r[key], (r: Record<string, any>) => r.id).map((r: Record<string, any>) => r.id).join("");
  assert.equal(ids([down("score"), down("uptime")]), "cbadfe");
  assert.equal(ids([down("uptime"), down("score")]), "bdface");
  assert.equal(ids([up("score"), up("uptime")]), "abcdfe");
  assert.equal(ids([]), "abcdef");
});

test("the page address keeps the order, and addresses with one column still work", () => {
  for (const order of [[], [down("score")], [up("score")], [down("uptime"), up("score"), up("ttft")], [{ key: "ttft", up: false }]]) {
    const text = writeSort(order);
    assert.deepEqual(readSort(text, null, known), order, String(text));
  }
  assert.equal(writeSort([down("score")]), null);
  assert.equal(writeSort([down("uptime"), up("score")]), "uptime,score-up");
  assert.deepEqual(readSort("uptime", "1", known), [up("uptime")]);
  assert.deepEqual(readSort(null, "1", known), [up("score")]);
  assert.deepEqual(readSort("nonsense,uptime,uptime,<b>", null, known), [down("uptime")]);
  assert.deepEqual(readSort("nonsense", null, known), [down("score")]);
});
