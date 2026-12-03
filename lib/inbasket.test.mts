// The In Basket shows only what the open chart already holds. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inBasketItems, RESULT_DATES } from "./inbasket.ts";
import type { Case } from "./types";

const dir = fileURLToPath(new URL("../public/cases/", import.meta.url));
const charts: Case[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json") && f !== "index.json")
  .sort()
  .map((f) => JSON.parse(readFileSync(dir + f, "utf8")));
const chart = (id: string) => charts.find((c) => c.id === id)!;

test("every chart's items come from the chart itself", () => {
  for (const c of charts) {
    const items = inBasketItems(c);
    assert.equal(new Set(items.map((i) => i.id)).size, items.length, `${c.id}: item ids are unique`);
    const noteIds = new Set((c.notes ?? []).map((n) => n.id));
    const medIds = new Set((c.medications ?? []).map((m) => m.id));
    const obsIds = new Set((c.observations ?? []).map((o) => o.id));
    for (const i of items) {
      assert.ok(i.notes.every((n) => noteIds.has(n.id)) && i.meds.every((m) => medIds.has(m.id)) && i.results.every((o) => obsIds.has(o.id)), `${c.id} ${i.id}: content is the chart's`);
      if (i.folder === "messages" || i.folder === "calls") assert.ok(i.notes.length > 0, `${c.id} ${i.id}: a message or call has its note`);
      if (i.folder === "refills") assert.ok(i.notes.length + i.meds.length > 0, `${c.id} ${i.id}: a refill has a note or a medication`);
      if (i.folder === "results") assert.ok(i.results.length > 0, `${c.id} ${i.id}: a results item has results`);
    }
    assert.ok(items.filter((i) => i.folder === "results").length <= RESULT_DATES, `${c.id}: at most ${RESULT_DATES} result dates`);
    assert.deepEqual(items.map((i) => i.date), [...items.map((i) => i.date)].sort().reverse(), `${c.id}: newest first`);
  }
});

test("the demo task's patient message is in the In Basket", () => {
  const travel = inBasketItems(chart("vte-prophylaxis-travel"));
  assert.ok(travel.some((i) => i.folder === "messages" && i.notes.some((n) => n.type === "Patient Message")), "the travel patient's portal message");
});
