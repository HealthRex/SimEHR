// Note editor inserts: chart blocks over every bundled chart, the edge cases, and dot-phrase matching.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CHART_BLOCKS, chartItems, formatBlock, matchPhrases, noteStatus, olderLabs, phraseAt, PHRASES, recentLabs, TEMPLATES, templateProblems } from "./noteInserts.ts";
import type { Case, Observation } from "./types";

const dir = fileURLToPath(new URL("../public/cases/", import.meta.url));
const charts: Case[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json") && f !== "index.json")
  .sort()
  .map((f) => JSON.parse(readFileSync(dir + f, "utf8")));

const mk = (over: Partial<Case>): Case =>
  ({ id: "t", patient: { mrn: "1", name: "Test", dob: "1960-01-01", sex: "female", age: 63 }, ...over }) as Case;
const lab = (name: string, value: number, datetime: string): Observation =>
  ({ id: name + datetime, name, value, unit: "mg/dL", category: "laboratory", datetime }) as Observation;

test("every block formats for every chart without throwing", () => {
  assert.ok(charts.length >= 1);
  for (const c of charts) {
    for (const b of CHART_BLOCKS) assert.ok(formatBlock(c, b.id).startsWith(b.source), `${c.id} ${b.id}`);
  }
});

test("an empty or missing allergy list reads No allergies on file, not a negative history", () => {
  const c = mk({});
  assert.equal(formatBlock(c, "allergies"), "Allergies (from Allergies):\n- No allergies on file");
  c.patient.allergies = [];
  assert.equal(formatBlock(c, "allergies"), "Allergies (from Allergies):\n- No allergies on file");
});

test("empty meds read None on file", () => {
  assert.equal(formatBlock(mk({ medications: [] }), "meds"), "Medications (from Medications):\n- None on file");
});

test("only active meds are inserted, whatever the status spelling", () => {
  const c = mk({
    medications: [
      { id: "m1", name: "metformin", status: "active" },
      { id: "m2", name: "warfarin", status: "discontinued" },
      { id: "m3", name: "cosyntropin", status: "Completed" },
      { id: "m4", name: "amoxicillin", status: "completed" },
      { id: "m5", name: "lisinopril", status: "held" },
      { id: "m6", name: "prednisone", dose: "5 mg", frequency: "daily", status: "Active" },
    ],
  });
  const lines = chartItems(c, "meds").map((i) => i.line);
  assert.deepEqual(lines, ["metformin", "prednisone 5 mg daily"]);
});

test("recent labs stay within one month of the newest result", () => {
  const c = mk({ observations: [lab("Sodium", 140, "2023-04-10T08:00:00"), lab("Potassium", 4.1, "2023-03-20T08:00:00"), lab("Calcium", 9.4, "2023-02-01T08:00:00")] });
  assert.deepEqual(recentLabs(c).map((o) => o.name).sort(), ["Potassium", "Sodium"]);
});

test("recent labs keep only the latest value per test", () => {
  const c = mk({ observations: [lab("Sodium", 138, "2023-04-01T08:00:00"), lab("Sodium", 141, "2023-04-10T08:00:00")] });
  const lines = chartItems(c, "labs").map((i) => i.line);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes("141") && lines[0].endsWith("(2023-04-10)"), lines[0]);
});

test("vital lines carry their own date", () => {
  for (const c of charts) {
    for (const i of chartItems(c, "vitals")) assert.match(i.line, /\(\d{4}-\d{2}-\d{2}\)$/, `${c.id}: ${i.line}`);
  }
});

test("phraseAt finds a phrase at a word start", () => {
  assert.deepEqual(phraseAt("Plan: .me", 9), { start: 6, typed: ".me" });
  assert.deepEqual(phraseAt(".a", 2), { start: 0, typed: ".a" });
});

test("phraseAt ignores e.g. and Dr.", () => {
  assert.equal(phraseAt("e.g.", 4), null);
  assert.equal(phraseAt("Dr.", 3), null);
  assert.equal(phraseAt("see Dr.", 7), null);
  assert.equal(phraseAt("x .5 mg", 4), null);
});

test("a lone dot does not open the phrase list", () => {
  assert.equal(phraseAt(".", 1), null);
  assert.equal(phraseAt("Patient stable .", 16), null);
});

test("a caret inside a dot-word does not match the part before it", () => {
  assert.equal(phraseAt("x .allergies", 5), null);
  assert.deepEqual(phraseAt("x .allergies", 12), { start: 2, typed: ".allergies" });
});

test("matchPhrases narrows by prefix", () => {
  assert.deepEqual(matchPhrases(".me").map((p) => p.trigger), [".meds"]);
  assert.equal(matchPhrases(".").length, PHRASES.length);
  assert.deepEqual(matchPhrases(".ME").map((p) => p.trigger), [".meds"]);
});

test("noteStatus moves from unsaved to saved to signed", () => {
  assert.equal(noteStatus({ noteDraft: "A", deliverable: "", noteSigned: false }), "unsaved");
  assert.equal(noteStatus({ noteDraft: "A", deliverable: "A", noteSigned: false }), "saved");
  assert.equal(noteStatus({ noteDraft: "A", deliverable: "A", noteSigned: true }), "signed");
});

test("editing after signing reads unsaved, and signing again reads signed", () => {
  assert.equal(noteStatus({ noteDraft: "AB", deliverable: "A", noteSigned: true }), "unsaved");
  assert.equal(noteStatus({ noteDraft: "AB", deliverable: "AB", noteSigned: true }), "signed");
});

const templateFile = JSON.parse(readFileSync(fileURLToPath(new URL("./noteTemplates.json", import.meta.url)), "utf8"));

test("the shipped template file is valid", () => {
  assert.deepEqual(templateProblems(templateFile), []);
  assert.deepEqual(TEMPLATES, templateFile);
});

test("template problems are reported", () => {
  const bad = [
    { id: "a", label: "A", text: "A:" },
    { id: "a", label: "Copy", text: "B:" },
    { id: "b", label: "B", phrase: "bee", text: "B:" },
    { id: "c", label: "C", phrase: ".meds", text: "C:" },
    { id: "d", label: "D", text: "" },
  ];
  const problems = templateProblems(bad).join("\n");
  for (const want of ["duplicate id a", "phrase bee", "phrase .meds", "d has no text"]) assert.ok(problems.includes(want), `${want} in ${problems}`);
});

test("every template with a phrase is offered as a dot-phrase", () => {
  for (const t of TEMPLATES.filter((t) => t.phrase)) assert.ok(PHRASES.some((p) => p.trigger === t.phrase), t.id);
});
