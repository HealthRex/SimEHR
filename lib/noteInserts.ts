// What the note editor can insert: templates, chart blocks and the dot-phrases that name them.
// Everything inserted is plain text the writer can edit; nothing here reads the real clock.

import { activeProblems, labs, latestVitals } from "./projections.ts";
import { hasValue, labRowKey, refOf } from "./resultsTree.ts";
import { medActive, medFreq, type Case, type Observation } from "./types.ts";
import templateFile from "./noteTemplates.json" with { type: "json" };

export type ChartBlock = "meds" | "allergies" | "problems" | "vitals" | "labs";

/** A note template. Templates live in lib/noteTemplates.json, so every writer and every run gets the
 *  same ones; `phrase` (optional) is its dot-phrase, a "." and letters. */
export interface Template {
  id: string;
  label: string;
  phrase?: string;
  text: string;
}

export const TEMPLATES: Template[] = templateFile;

export const CHART_BLOCKS: { id: ChartBlock; label: string; source: string }[] = [
  { id: "meds", label: "Medications", source: "Medications (from Medications):" },
  { id: "allergies", label: "Allergies", source: "Allergies (from Allergies):" },
  { id: "problems", label: "Problems", source: "Problems (from Problem List):" },
  { id: "vitals", label: "Vitals", source: "Vitals (from Flowsheets):" },
  { id: "labs", label: "Results", source: "Results (from Results Review):" },
];

export interface Phrase {
  trigger: string;
  label: string;
  insert: { kind: "template"; id: string } | { kind: "chart"; id: ChartBlock } | { kind: "exam" };
}

const BUILT_IN_PHRASES: Phrase[] = [
  { trigger: ".meds", label: "Current medications", insert: { kind: "chart", id: "meds" } },
  { trigger: ".allergies", label: "Allergies", insert: { kind: "chart", id: "allergies" } },
  { trigger: ".problems", label: "Active problems", insert: { kind: "chart", id: "problems" } },
  { trigger: ".vitals", label: "Latest vitals", insert: { kind: "chart", id: "vitals" } },
  { trigger: ".labs", label: "Recent results", insert: { kind: "chart", id: "labs" } },
  { trigger: ".exam", label: "Selected exam findings", insert: { kind: "exam" } },
];

export const PHRASES: Phrase[] = [
  ...TEMPLATES.filter((t) => t.phrase).map((t): Phrase => ({ trigger: t.phrase!, label: t.label, insert: { kind: "template", id: t.id } })),
  ...BUILT_IN_PHRASES,
];

/** What is wrong with a template list, one line per problem; empty when it is usable. */
export function templateProblems(list: unknown): string[] {
  if (!Array.isArray(list)) return ["the template file must be a list"];
  const out: string[] = [];
  const ids = new Set<string>();
  const taken = new Set(BUILT_IN_PHRASES.map((p) => p.trigger));
  for (const t of list as Partial<Template>[]) {
    const id = String(t?.id ?? "");
    if (!id) out.push("a template has no id");
    else if (ids.has(id)) out.push(`duplicate id ${id}`);
    ids.add(id);
    if (!t?.label) out.push(`${id} has no label`);
    if (!t?.text) out.push(`${id} has no text`);
    if (t?.phrase !== undefined) {
      if (!/^\.[A-Za-z]+$/.test(t.phrase)) out.push(`${id}: phrase ${t.phrase} must be a dot followed by letters`);
      else if (taken.has(t.phrase)) out.push(`${id}: phrase ${t.phrase} is already used`);
      else taken.add(t.phrase);
    }
  }
  return out;
}

const day = (o: Observation): string => (o.datetime ?? (o as { date?: string }).date ?? "").slice(0, 10);
const join = (...parts: (string | number | null | undefined)[]) =>
  parts.filter((p) => p !== null && p !== undefined && String(p).trim() !== "").join(" ");

/** One calendar month before `date` (YYYY-MM-DD), clamped to the month's last day. */
function monthBefore(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return `${py}-${String(pm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The latest value of each lab test among `obs`, sorted by test name. */
function latestPerTest(obs: Observation[]): Observation[] {
  const latest = new Map<string, Observation>();
  for (const o of obs) {
    const k = labRowKey(o);
    const prev = latest.get(k);
    if (!prev || o.datetime > prev.datetime) latest.set(k, o);
  }
  return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The latest value of each lab test resulted in the month before the chart's newest lab result. */
export function recentLabs(c: Case): Observation[] {
  const all = labs(c).filter(hasValue);
  if (!all.length) return [];
  const newest = all.reduce((a, o) => (o.datetime > a ? o.datetime : a), "");
  const cutoff = monthBefore(newest.slice(0, 10));
  return latestPerTest(all.filter((o) => day(o) >= cutoff));
}

/** The latest value of each lab test that has no result in the recent window, for one-at-a-time inserts. */
export function olderLabs(c: Case): Observation[] {
  const recent = new Set(recentLabs(c).map(labRowKey));
  return latestPerTest(labs(c).filter(hasValue)).filter((o) => !recent.has(labRowKey(o)));
}

const obsLine = (o: Observation, withFlagAndRef: boolean): string => {
  const ref = withFlagAndRef ? refOf(o) : "";
  return join(o.name, o.value, o.unit, withFlagAndRef && o.flag ? `[${o.flag}]` : null, ref ? `(ref ${ref})` : null, `(${day(o)})`);
};

export const labLine = (o: Observation): string => obsLine(o, true);

/** One chart item as an insert: the block's source line, then the item. */
export function itemBlock(block: ChartBlock, line: string): string {
  return `${CHART_BLOCKS.find((b) => b.id === block)!.source}\n- ${line}`;
}

export function chartItems(c: Case, block: ChartBlock): { key: string; line: string }[] {
  switch (block) {
    case "meds":
      return (c.medications ?? [])
        .filter(medActive)
        .map((m) => ({ key: m.id, line: join(m.name, m.dose, m.route, medFreq(m)) + (m.started ? `, started ${m.started}` : "") }));
    case "allergies":
      return (c.patient?.allergies ?? []).map((a, i) => ({
        key: String(i),
        line: a.allergen + (a.reaction ? `: ${a.reaction}` : "") + (a.severity ? ` (${a.severity})` : ""),
      }));
    case "problems":
      return activeProblems(c).map((p, i) => ({ key: `${p.code}|${i}`, line: p.name + (p.onset ? `, onset ${p.onset}` : "") }));
    case "vitals":
      return latestVitals(c).map((o) => ({ key: o.id, line: obsLine(o, false) }));
    case "labs":
      return recentLabs(c).map((o) => ({ key: o.id, line: obsLine(o, true) }));
  }
}

export function formatBlock(c: Case, block: ChartBlock): string {
  const source = CHART_BLOCKS.find((b) => b.id === block)!.source;
  const items = chartItems(c, block);
  // An empty list means nothing is documented, not a documented negative history ("no known allergies").
  const empty = block === "allergies" ? "No allergies on file" : "None on file";
  const lines = items.length ? items.map((i) => i.line) : [empty];
  return [source, ...lines.map((l) => `- ${l}`)].join("\n");
}

/** The dot-phrase being typed at `caret`: a "." that starts the text or follows whitespace, then at least
 *  one letter, ending at the caret. A lone "." or a caret inside a word is not a phrase. */
export function phraseAt(text: string, caret: number): { start: number; typed: string } | null {
  if (/[A-Za-z]/.test(text[caret] ?? "")) return null;
  let i = caret;
  while (i > 0 && /[A-Za-z]/.test(text[i - 1])) i--;
  if (i === 0 || text[i - 1] !== ".") return null;
  const start = i - 1;
  if (start > 0 && !/\s/.test(text[start - 1])) return null;
  if (caret - start < 2) return null;
  return { start, typed: text.slice(start, caret) };
}

export type NoteStatus = "unsaved" | "saved" | "signed";

/** Unsaved while the box differs from the last save; Signed while the last save was a signature. */
export function noteStatus(s: { noteDraft: string; deliverable: string; noteSigned: boolean }): NoteStatus {
  if (s.noteDraft !== s.deliverable) return "unsaved";
  return s.noteSigned ? "signed" : "saved";
}

export function matchPhrases(typed: string): Phrase[] {
  const t = typed.toLowerCase();
  return PHRASES.filter((p) => p.trigger.startsWith(t));
}
