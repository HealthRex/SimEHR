// Results Review grid: one row per test, one column per result instant, a stack of results per cell.
// Pure, so the all-charts test (resultsTree.test.mts) runs the same code the flowsheet renders.

import { ecgObs, labs } from "./projections.ts";
import type { Case, Observation } from "./types";

const OTHERS = "Others";

export interface Row {
  key: string;
  name: string;
  code?: string;
  unit?: string;
  ref: string; // the row label's range: the latest result's own range (each value shows its own, refOf)
  refsDiffer: boolean; // the row's results do not all share one reference range
  panel: string;
  root: "LABORATORY" | "CARDIOLOGY";
  kind: "numeric" | "report"; // report → icon cell, modal = full report (ECG)
  byDate: Record<string, Observation[]>;
}

// One row per test (code + name), the way a real EHR keys rows by its own test ID. Keying on the
// code alone merged different tests that the source data gave the same LOINC code (Polychromasia
// under Neutrophil %, a methotrexate "Peak, Trough, or Random" field under the methotrexate level),
// and the later one overwrote the earlier in the shared cell.
// Names that differ only in case, spacing or punctuation are one test ("eGFR" and "EGFR"). % # + /
// are kept: "FEV1 %Predicted" and "FEV1 Predicted" are different results.
export const testName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9%#+/]+/g, "");
export const labRowKey = (o: Observation): string => (o.code ? `${o.code}|${testName(o.name)}` : testName(o.name));
export const hasValue = (o: Observation) => String(o.value ?? "").trim() !== "";
export const sameResult = (a: Observation, b: Observation) =>
  a.value === b.value && (a.unit ?? "") === (b.unit ?? "") && (a.flag ?? "") === (b.flag ?? "");
// Test ids read as the row is labelled (code and displayed name), not as the normalised grouping key.
export const rowId = (r: { code?: string; name: string }): string => (r.code ? `${r.code}|${r.name}` : r.name);
// A cell shows its first flagged result, else its last. A flagged result must never sit behind an
// unflagged one (a flagged meter glucose behind a normal one at the same minute). Otherwise the last
// result is what the grid showed before cells stacked, so benchmark agents still see the same value.
export function cellHead(stack: Observation[]): Observation | undefined {
  return stack.find((o) => o.flag) ?? stack[stack.length - 1];
}

export const refOf = (o: Observation): string =>
  o.refText ?? (o.refLow != null || o.refHigh != null ? `${o.refLow ?? ""}–${o.refHigh ?? ""}` : "");

// panel → rows; Others = panel-less components (never dropped). ECG studies form the
// CARDIOLOGY root as ONE report-row per panel ("ECG 12-Lead" icon cell).
// Columns are keyed by full result DATETIME (one column per result instant, header
// shows year row + date/time two-line).
export function buildTree(c: Case) {
  const rowsByPanel = new Map<string, Row[]>();
  const rootByPanel = new Map<string, "LABORATORY" | "CARDIOLOGY">();
  const dates = new Set<string>();
  for (const o of labs(c)) {
    const panel = o.panel ?? OTHERS;
    const d = o.datetime;
    dates.add(d);
    rootByPanel.set(panel, "LABORATORY");
    let rows = rowsByPanel.get(panel);
    if (!rows) rowsByPanel.set(panel, (rows = []));
    const key = labRowKey(o);
    let row = rows.find((r) => r.key === key);
    if (!row)
      rows.push(
        (row = { key, name: o.name, code: o.code, unit: o.unit, ref: "", refsDiffer: false, panel, root: "LABORATORY", kind: "numeric", byDate: {} }),
      );
    // Same test at the same instant (multi-line text results, repeat point-of-care readings):
    // stack them in one cell rather than letting the last one win. An exact repeat adds nothing.
    const cell = (row.byDate[d] ??= []);
    if (!cell.some((p) => sameResult(p, o))) cell.push(o);
  }
  // A row used to take its range from its first result and show it beside every value, so a value could read
  // against another result's range. The label now carries the latest result's range and says when the row's
  // results differ; each value's tooltip and Result Details show its own range.
  for (const rows of rowsByPanel.values())
    for (const row of rows) {
      const refs = Object.keys(row.byDate).sort().flatMap((d) => row.byDate[d].filter(hasValue).map(refOf)).filter(Boolean);
      row.ref = refs[refs.length - 1] ?? "";
      row.refsDiffer = new Set(refs).size > 1;
    }
  // CARDIOLOGY → ECG: one report-row per ECG panel; the impression obs represents the study.
  for (const o of ecgObs(c)) {
    const panel = o.panel ?? "ECG";
    const d = o.datetime;
    dates.add(d);
    rootByPanel.set(panel, "CARDIOLOGY");
    let rows = rowsByPanel.get(panel);
    if (!rows) rowsByPanel.set(panel, (rows = []));
    let row = rows.find((r) => r.key === panel);
    if (!row) rows.push((row = { key: panel, name: panel, ref: "", refsDiffer: false, panel, root: "CARDIOLOGY", kind: "report", byDate: {} }));
    if (!row.byDate[d] || /impression/i.test(o.name)) row.byDate[d] = [o];
  }
  const panels = [...rowsByPanel.keys()].sort(
    (a, b) => (rootByPanel.get(a) ?? "L").localeCompare(rootByPanel.get(b) ?? "L") || a.localeCompare(b),
  );
  return { panels, rowsByPanel, rootByPanel, dates: [...dates].sort().reverse() };
}
