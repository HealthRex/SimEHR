"use client";

// In Basket of the clinician in the title bar, for the patient whose chart is open: folders | list | reading pane,
// a simplified version of the production one. The items are the chart's own (lib/inbasket.ts). A portal message is
// answered with the chart's reply box, the same one Chart Review shows under the message, so an episode has one
// reply however it is reached. Opening an item marks it read; Done completes it.
import { useMemo } from "react";
import { PatientReplyBox } from "@/components/activities/CRReports";
import { inBasketItems, type InBasketFolder, type InBasketItem } from "@/lib/inbasket";
import { refOf } from "@/lib/resultsTree";
import { useSim, log, switchActivity, openChartNote, selectInBasketFolder, openInBasketItem, completeInBasketItem } from "@/lib/store";
import { medFreq, noteWhen } from "@/lib/types";

const FOLDERS: { id: InBasketFolder; label: string }[] = [
  { id: "messages", label: "Patient Messages" },
  { id: "calls", label: "Patient Calls" },
  { id: "refills", label: "Refills" },
  { id: "results", label: "Results" },
];
const TYPE: Record<InBasketFolder, string> = { messages: "Patient Message", calls: "Telephone", refills: "Refill", results: "Result" };

const mmddyyyy = (d: string) => {
  const [y, m, day] = d.slice(0, 10).split("-");
  return `${m}/${day}/${y}`;
};

export default function InBasket() {
  const c = useSim((s) => s.caseData);
  const read = useSim((s) => s.ibRead);
  const done = useSim((s) => s.ibDone);
  const folder = useSim((s) => s.ibFolder);
  const selId = useSim((s) => s.ibSel);
  const items = useMemo(() => (c ? inBasketItems(c) : []), [c]);
  if (!c) return null;

  const inFolder = (f: string) => items.filter((i) => (f === "done" ? done[i.id] : i.folder === f && !done[i.id]));
  const rows = inFolder(folder);
  const sel = items.find((i) => i.id === selId) ?? null;
  const status = (i: InBasketItem) => (done[i.id] ? "Done" : read[i.id] ? "Read" : "New");

  // Open Chart goes to where the item lives in the chart: the message or call note, Results Review, Medications.
  const openChart = (i: InBasketItem) => {
    log("human", "inbasket_open_chart", i.id);
    if (i.folder === "results") switchActivity("results", "human");
    else if (i.folder === "refills") switchActivity("medications", "human");
    else if (i.notes[0]) openChartNote(i.notes[0].id, "human");
  };

  return (
    <div data-testid="inbasket">
      <div className="ib-owner" data-testid="ib-owner">
        {c.provider ?? "—"} · patient {c.patient.name} (MRN {c.patient.mrn})
      </div>
      <div className="ib-body">
        <div className="pl-lists">
          <div className="pl-cat">▾ My Messages</div>
          {FOLDERS.map((f) => {
            const list = inFolder(f.id);
            return (
              <div
                key={f.id}
                className={"pl-list" + (folder === f.id ? " active" : "") + (list.some((i) => !read[i.id]) ? " ib-unread" : "")}
                data-testid={`ib-folder-${f.id}`}
                onClick={() => selectInBasketFolder(f.id)}
              >
                {f.label} <span className="pl-ct">({list.length})</span>
              </div>
            );
          })}
          <div className="pl-cat" style={{ marginTop: 8 }}>▾ Done</div>
          <div className={"pl-list" + (folder === "done" ? " active" : "")} data-testid="ib-folder-done" onClick={() => selectInBasketFolder("done")}>
            Completed <span className="pl-ct">({inFolder("done").length})</span>
          </div>
        </div>

        <div className="ib-list">
          <table className="grid">
            <thead>
              <tr>
                <th>Status</th>
                <th>Date</th>
                <th>Type</th>
                <th>Subject</th>
                <th>From</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr
                  key={i.id}
                  className={"row" + (i.id === selId ? " selected" : "") + (status(i) === "New" ? " ib-new" : "")}
                  data-testid={`ib-row-${i.id}`}
                  onClick={() => openInBasketItem(i.id)}
                >
                  <td data-testid={`ib-status-${i.id}`}>{status(i)}</td>
                  <td>{mmddyyyy(i.date)}</td>
                  <td>{TYPE[i.folder]}</td>
                  <td className="ib-sub">{i.subject}</td>
                  <td>{i.from}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="ib-empty">No messages.</div>}
        </div>

        <div className="ib-read" data-testid="ib-reading-pane">
          {sel ? <Reading i={sel} status={status(sel)} onOpenChart={() => openChart(sel)} /> : <div className="ib-empty">Select a message to read it.</div>}
        </div>
      </div>
    </div>
  );
}

function Reading({ i, status, onOpenChart }: { i: InBasketItem; status: string; onOpenChart: () => void }) {
  return (
    <>
      <div className="ib-head">
        <div className="ib-subj">{i.subject}</div>
        <div className="ib-meta">
          {TYPE[i.folder]} · {mmddyyyy(i.date)} · {i.from} · {status}
        </div>
        <div className="ib-actions">
          <button className="btn" data-testid="ib-open-chart" onClick={onOpenChart}>
            Open Chart
          </button>
          {status !== "Done" && (
            <button className="btn" data-testid="ib-done" onClick={() => completeInBasketItem(i.id)}>
              Done
            </button>
          )}
        </div>
      </div>
      <div className="ib-content">
        {i.meds.length > 0 && (
          <div className="ib-refill" data-testid="ib-refill">
            {i.meds.map((m) => (
              <div key={m.id}>
                <b>{m.name}</b> — {[m.dose, m.route, medFreq(m)].filter(Boolean).join(" ") || "—"}
              </div>
            ))}
          </div>
        )}
        {i.notes.map((n) => (
          <div key={n.id} className="ib-note-card" data-testid={`ib-note-${n.id}`}>
            <div className="ib-who">
              {n.type} · {n.author}
              {noteWhen(n) ? ` · ${mmddyyyy(noteWhen(n))}` : ""}
            </div>
            <div className="ib-text">{n.text}</div>
          </div>
        ))}
        {i.folder === "results" && (
          <table className="grid" data-testid="ib-results">
            <thead>
              <tr>
                <th>Test</th>
                <th>Value</th>
                <th>Units</th>
                <th>Reference range</th>
                <th>Flag</th>
              </tr>
            </thead>
            <tbody>
              {i.results.map((o) => (
                <tr key={o.id} className={o.flag ? "ib-flag" : undefined}>
                  <td>{o.name}</td>
                  <td>{String(o.value)}</td>
                  <td>{o.unit ?? ""}</td>
                  <td>{refOf(o)}</td>
                  <td>{o.flag ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {i.folder === "messages" && <PatientReplyBox />}
      </div>
    </>
  );
}
