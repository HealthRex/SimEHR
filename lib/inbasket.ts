// In Basket of the clinician in the title bar, for the patient whose chart is open: the chart's own portal
// messages, telephone calls and refills (encounters that have a note or a re-ordered medication) and its most recent
// lab results. Every item is read from the chart; nothing is written for it. Free of React for the unit test.
import { labs } from "./projections.ts";
import type { Case, ClinicalNote, Medication, Observation } from "./types";

export type InBasketFolder = "messages" | "calls" | "refills" | "results";

export interface InBasketItem {
  id: string; // the encounter id, or "lab:<date>" for a results item
  folder: InBasketFolder;
  date: string; // YYYY-MM-DD
  subject: string;
  from: string; // the department, or "Lab"
  notes: ClinicalNote[]; // messages, calls and refills: the encounter's notes
  meds: Medication[]; // refills: the medications re-ordered in that encounter
  results: Observation[]; // results: the final labs from that date
}

export const RESULT_DATES = 5; // older results stay in Results Review

const mmddyyyy = (d: string) => {
  const [y, m, day] = d.slice(0, 10).split("-");
  return `${m}/${day}/${y}`;
};
// The first line of a note, as a subject preview.
const preview = (n?: ClinicalNote) => {
  const line = (n?.text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.length > 70 ? line.slice(0, 67) + "…" : line;
};

export function inBasketItems(c: Case): InBasketItem[] {
  const notesByEnc = new Map<string, ClinicalNote[]>();
  for (const n of c.notes ?? []) if (n.encounterId) notesByEnc.set(n.encounterId, [...(notesByEnc.get(n.encounterId) ?? []), n]);
  const items: InBasketItem[] = [];
  for (const e of c.encounters ?? []) {
    const notes = notesByEnc.get(e.id) ?? [];
    const base = { id: e.id, date: e.date.slice(0, 10), from: e.department ?? "", notes, meds: [] as Medication[], results: [] as Observation[] };
    if (e.type === "Portal Message" && notes.length) {
      items.push({ ...base, folder: "messages", subject: preview(notes[0]) || "Patient message" });
    } else if (e.type === "Telephone" && notes.length) {
      items.push({ ...base, folder: "calls", subject: preview(notes[0]) || "Telephone call" });
    } else if (e.type === "Refill") {
      const meds = (c.medications ?? []).filter((m) => m.encounterId === e.id);
      const subject = meds.length ? `Refill: ${meds.map((m) => m.name).join("; ")}` : preview(notes[0]) || "Refill";
      if (meds.length || notes.length) items.push({ ...base, folder: "refills", meds, subject });
    }
  }
  const finals = labs(c).filter((o) => o.status === "final");
  const dates = [...new Set(finals.map((o) => o.datetime.slice(0, 10)))].sort().reverse().slice(0, RESULT_DATES);
  for (const d of dates) {
    const results = finals.filter((o) => o.datetime.slice(0, 10) === d);
    const flagged = results.filter((o) => o.flag).length;
    const subject = `Lab results ${mmddyyyy(d)} (${results.length} tests${flagged ? `, ${flagged} flagged` : ""})`;
    items.push({ id: `lab:${d}`, folder: "results", date: d, from: "Lab", notes: [], meds: [], results, subject });
  }
  return items.sort((a, b) => b.date.localeCompare(a.date));
}
