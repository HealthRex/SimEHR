"use client";

import { useState } from "react";
import { useSim, togglePill, applyNormalExam, clearExam, logNoteChartView, logNoteInsert } from "@/lib/store";
import { EXAM_SECTIONS, examProse } from "@/lib/noteTemplate";
import { CHART_BLOCKS, TEMPLATES, chartItems, formatBlock, itemBlock, labLine, olderLabs, type ChartBlock } from "@/lib/noteInserts";
import { insertAt } from "./insertText";

type Tab = "templates" | "chart" | "exam";
const TABS: [Tab, string][] = [
  ["templates", "Templates"],
  ["chart", "Chart"],
  ["exam", "Exam"],
];

// The side panel beside the note: everything it inserts is plain, editable text at the caret.
export default function NotePanel({ note }: { note: () => HTMLTextAreaElement | null }) {
  const c = useSim((s) => s.caseData)!;
  const exam = useSim((s) => s.noteExam);
  const [tab, setTab] = useState<Tab>("templates");
  const [showOlder, setShowOlder] = useState(false);
  const prose = examProse(exam);

  const put = (text: string, kind: "template" | "chart" | "exam", id: string, item?: string) => {
    const el = note();
    if (!el) return;
    insertAt(el, text);
    logNoteInsert(kind, id, "panel", item);
  };

  const chartSection = (id: ChartBlock, label: string) => {
    const items = chartItems(c, id);
    return (
      <div className="nw-block" key={id}>
        <div className="nw-block-head">
          <b>{label}</b>
          <button className="btn tiny" data-testid={`nw-chart-${id}`} onClick={() => put(formatBlock(c, id), "chart", id, "all")}>
            Insert all
          </button>
        </div>
        {items.length === 0 && <div className="nw-empty">None on file</div>}
        {items.map((it, n) => (
          <div className="nw-item" key={it.key}>
            <span>{it.line}</span>
            <button className="btn tiny" title="Insert this line" data-testid={`nw-chart-${id}-${n}`} onClick={() => put(itemBlock(id, it.line), "chart", id, it.key)}>
              +
            </button>
          </div>
        ))}
      </div>
    );
  };

  const older = tab === "chart" && showOlder ? olderLabs(c) : [];

  return (
    <div className="nw-picker nw-panel">
      <div className="nw-tabs">
        {TABS.map(([id, label]) => (
          <span key={id} className={"nw-tab" + (tab === id ? " on" : "")} data-testid={`nw-tab-${id}`}
            onClick={() => {
              if (id === "chart" && tab !== "chart") logNoteChartView();
              setTab(id);
            }}
          >
            {label}
          </span>
        ))}
      </div>

      {tab === "templates" && (
        <div className="nw-tab-body">
          {TEMPLATES.map((t) => (
            <div className="nw-item" key={t.id}>
              <span>{t.label}</span>
              <button className="btn tiny" data-testid={`nw-tpl-${t.id}`} onClick={() => put(t.text, "template", t.id)}>
                Insert
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "chart" && (
        <div className="nw-tab-body">
          {CHART_BLOCKS.map((b) => chartSection(b.id, b.label))}
          <div className="nw-block">
            <button className="btn tiny" data-testid="nw-older-labs" onClick={() => setShowOlder((v) => !v)}>
              {showOlder ? "Hide older results" : "Show older results"}
            </button>
            {older.map((o, n) => (
              <div className="nw-item" key={o.id}>
                <span>{labLine(o)}</span>
                <button className="btn tiny" title="Insert this line" data-testid={`nw-older-${n}`} onClick={() => put(itemBlock("labs", labLine(o)), "chart", "labs", o.id)}>
                  +
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "exam" && (
        <div className="nw-tab-body">
          <div className="nw-exam-actions">
            <button className="btn tiny" data-testid="nw-clear" onClick={() => clearExam("human")}>
              Clear exam
            </button>
            <button className="btn tiny" data-testid="nw-macro-normal" onClick={() => applyNormalExam("human")}>
              Select normal exam
            </button>
          </div>
          {EXAM_SECTIONS.map((s) => (
            <div className="nw-section" key={s.id}>
              <div className="label">{s.label}</div>
              <div className="pills">
                {s.pills.map((p) => (
                  <span
                    key={p}
                    className={"pill" + ((exam[s.id] ?? []).includes(p) ? " selected" : "")}
                    data-testid={`pill-${s.id}-${p.replace(/[^a-z0-9]/gi, "")}`}
                    onClick={() => togglePill(s.id, p, "human")}
                  >
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
          <div className="nw-prose" data-testid="nw-prose">
            {prose || <div className="empty">Selected findings appear here. Nothing reaches the note until you insert it.</div>}
          </div>
          <button className="btn primary" data-testid="nw-insert-exam" disabled={!prose} onClick={() => put(prose, "exam", "exam")}>
            Insert exam
          </button>
        </div>
      )}
    </div>
  );
}
