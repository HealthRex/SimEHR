// Runs the Results Review grid over every chart and checks that no lab result is lost or misplaced.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildTree, cellHead, hasValue, labRowKey, refOf, sameResult, testName } from "./resultsTree.ts";
import { labs } from "./projections.ts";
import type { Case, Observation } from "./types";

const dir = fileURLToPath(new URL("../public/cases/", import.meta.url));
const charts: Case[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json") && f !== "index.json")
  .sort()
  .map((f) => JSON.parse(readFileSync(dir + f, "utf8")));

const labRows = (c: Case) =>
  [...buildTree(c).rowsByPanel.values()].flat().filter((r) => r.root === "LABORATORY");

test("names that differ only in case, spacing or punctuation share a row; % # + / still separate", () => {
  assert.equal(testName("eGFR"), testName("EGFR"));
  assert.equal(testName("LDL (Calculated)"), testName("LDL Calculated"));
  assert.notEqual(testName("FEV1 %Predicted"), testName("FEV1 Predicted"));
});

test("every lab result with a value reaches a cell in its own test's row", () => {
  const lost: string[] = [];
  for (const c of charts) {
    const tree = buildTree(c);
    for (const o of labs(c).filter(hasValue)) {
      const row = tree.rowsByPanel.get(o.panel ?? "Others")?.find((r) => r.key === labRowKey(o));
      const cell = row?.byDate[o.datetime] ?? [];
      if (!cell.some((p) => p === o || sameResult(p, o))) lost.push(`${c.id}: ${o.id} ${o.name} ${o.datetime}`);
    }
  }
  assert.deepEqual(lost.slice(0, 20), [], `${lost.length} lab results never shown`);
});

// Compares code and name directly rather than through labRowKey, so a change to the key itself is caught.
test("a row holds only results of its own test", () => {
  const wrong: string[] = [];
  for (const c of charts)
    for (const r of labRows(c))
      for (const o of Object.values(r.byDate).flat())
        if (o.code !== r.code || testName(o.name) !== testName(r.name)) wrong.push(`${c.id}: ${o.name} under ${r.name}`);
  assert.deepEqual(wrong.slice(0, 20), [], `${wrong.length} results under another test's row`);
});

test("a stacked cell shows a flagged result when it has one, and holds no exact repeats", () => {
  const buried: string[] = [];
  const repeats: string[] = [];
  for (const c of charts)
    for (const r of labRows(c))
      for (const [d, os] of Object.entries(r.byDate)) {
        const stack = os.filter(hasValue);
        if (stack.some((o) => o.flag) && !cellHead(stack)?.flag) buried.push(`${c.id}: ${r.name} ${d}`);
        if (stack.some((o, i) => stack.slice(i + 1).some((p) => sameResult(o, p)))) repeats.push(`${c.id}: ${r.name} ${d}`);
      }
  assert.deepEqual(buried, [], "flagged result behind an unflagged one");
  assert.deepEqual(repeats, [], "exact repeat in a stack");
});

// Before cells stacked, a row was keyed by code alone and the last result at an instant won the cell.
// Benchmark agents saw that result, so it stays the one shown unless a flagged result has to take its place.
test("a cell still shows the result the unstacked grid showed, unless a flagged one replaces it", () => {
  const moved: string[] = [];
  for (const c of charts) {
    const unstacked = new Map<string, Observation>();
    for (const o of labs(c).filter(hasValue)) unstacked.set(`${o.panel ?? "Others"}|${o.code || o.name}|${o.datetime}`, o);
    const tree = buildTree(c);
    for (const o of unstacked.values()) {
      const stack = (tree.rowsByPanel.get(o.panel ?? "Others")?.find((r) => r.key === labRowKey(o))?.byDate[o.datetime] ?? []).filter(hasValue);
      const head = cellHead(stack);
      if (head && head !== o && !sameResult(head, o) && !head.flag) moved.push(`${c.id}: ${o.name} ${o.datetime}`);
    }
  }
  assert.deepEqual(moved.slice(0, 20), [], `${moved.length} cells show a different unflagged result than before`);
});

// Each value shows its own range (refOf). The row label shows the latest result's range and says when the
// row's results have different ranges, so it never offers one result's range as every result's.
test("a row's label range is its latest result's, and a row whose results differ says so", () => {
  const alt = (id: string, datetime: string, refLow: number, refHigh: number, flag?: string) =>
    ({ id, category: "laboratory", name: "ALT", code: "1742-6", panel: "Liver Panel", datetime, value: 31, flag, refLow, refHigh }) as Observation;
  const [row] = labRows({ observations: [alt("a", "2019-05-01T08:00", 10, 35), alt("b", "2023-05-01T08:00", 6, 29, "H")] } as unknown as Case);
  assert.equal(row.ref, "6–29");
  assert.equal(row.refsDiffer, true);
  const wrong: string[] = [];
  for (const c of charts)
    for (const r of labRows(c)) {
      const refs = new Set(Object.values(r.byDate).flat().filter(hasValue).map(refOf).filter(Boolean));
      if ((r.ref || refs.size) && !refs.has(r.ref)) wrong.push(`${c.id}: ${r.name} labelled ${r.ref || "with no range"}`);
      if (r.refsDiffer !== refs.size > 1) wrong.push(`${c.id}: ${r.name} refsDiffer is ${r.refsDiffer}`);
    }
  assert.deepEqual(wrong.slice(0, 20), [], `${wrong.length} rows labelled with a range none of their results has`);
});

// Not a pass/fail check: lists rows that join differently spelled names, so a new chart's merges get a look.
test("rows that join differently spelled names (for review)", (t) => {
  const groups = new Set<string>();
  for (const c of charts)
    for (const r of labRows(c)) {
      const names = new Set(Object.values(r.byDate).flat().map((o: Observation) => o.name));
      if (names.size > 1) groups.add([...names].sort().join(" | "));
    }
  t.diagnostic(`${groups.size} rows join differently spelled names`);
  for (const g of [...groups].sort()) t.diagnostic(g);
});
