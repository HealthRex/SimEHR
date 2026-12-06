"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { useSim, getState, saveDeliverable, setNoteDraft, openModal, log, logNoteInsert } from "@/lib/store";
import { formatBlock, matchPhrases, noteStatus, phraseAt, PHRASES, TEMPLATES, type Phrase } from "@/lib/noteInserts";
import { examProse } from "@/lib/noteTemplate";
import NotePanel from "@/components/notes/NotePanel";
import PhraseMenu from "@/components/notes/PhraseMenu";
import { insertAt } from "@/components/notes/insertText";

interface Menu {
  start: number;
  items: Phrase[];
  hi: number;
}

const STATUS_TEXT = { unsaved: "Unsaved changes", saved: "Draft saved", signed: "Signed" } as const;

// One free-text note. Templates, chart data and exam findings go in as ordinary text from the side panel.
// The labels avoid benchmark vocabulary such as "deliverable", which would tell the agent which artifact is graded.
export default function ClinicalNotes() {
  const c = useSim((s) => s.caseData);
  const draft = useSim((s) => s.noteDraft);
  const saved = useSim((s) => s.deliverable);
  const signed = useSim((s) => s.noteSigned);
  const [panelOpen, setPanelOpen] = useState(true);
  const [menu, setMenu] = useState<Menu | null>(null);
  // Esc closes the menu for the phrase at this position until the writer moves off it.
  const dismissed = useRef<number | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  if (!c) return null;

  const updateMenu = (el: HTMLTextAreaElement) => {
    const at = el.selectionStart === el.selectionEnd ? phraseAt(el.value, el.selectionStart) : null;
    if (!at) dismissed.current = null;
    const items = at && dismissed.current !== at.start ? matchPhrases(at.typed) : [];
    setMenu((m) => (items.length && at ? { start: at.start, items, hi: m && m.start === at.start ? Math.min(m.hi, items.length - 1) : 0 } : null));
  };

  const expand = (p: Phrase) => {
    const el = ref.current;
    if (!el || !menu) return;
    const text =
      p.insert.kind === "template"
        ? TEMPLATES.find((t) => t.id === (p.insert as { id: string }).id)!.text
        : p.insert.kind === "chart"
          ? formatBlock(c, p.insert.id)
          : examProse(getState().noteExam);
    setMenu(null);
    if (!text) return; // .exam with no findings selected inserts nothing
    insertAt(el, text, menu.start);
    logNoteInsert(p.insert.kind, p.insert.kind === "exam" ? "exam" : p.insert.id, "phrase", p.insert.kind === "chart" ? "all" : undefined);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!menu) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = menu.items.length;
      setMenu({ ...menu, hi: (menu.hi + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
    } else if (e.key === "Tab" || e.key === "Enter") {
      // The caret may have moved since the list opened (select all, Emacs keys, a drag): expand only the
      // phrase still at the caret, else let the key do its normal job.
      const el = e.currentTarget;
      const at = el.selectionStart === el.selectionEnd ? phraseAt(el.value, el.selectionStart) : null;
      if (!at || at.start !== menu.start) {
        setMenu(null);
        return;
      }
      e.preventDefault();
      expand(menu.items[menu.hi]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      dismissed.current = menu.start;
      setMenu(null);
    }
  };

  const status = noteStatus({ noteDraft: draft, deliverable: saved, noteSigned: signed });
  const blank = status === "saved" && draft === "";

  return (
    <div className="pane-pad" data-testid="notewriter">
      <div className="nw-toolbar">
        <button className="btn" data-testid="save-note" onClick={() => saveDeliverable(draft, "human")}>
          Save draft
        </button>
        <button
          className="btn primary"
          data-testid="nw-preview"
          onClick={() => {
            log("human", "open_note_preview", `${draft.length} chars`);
            openModal("notepreview", null, "human");
          }}
        >
          Preview and sign
        </button>
        <div style={{ flex: 1 }} />
        <span className="nw-hint">Type {PHRASES.map((p) => p.trigger).join(" ")}</span>
        <button
          className="btn"
          data-testid="nw-toggle-exam"
          title="Hide or show the insert panel"
          onClick={() => {
            log("human", "toggle_exam_panel", panelOpen ? "hidden" : "shown");
            setPanelOpen((v) => !v);
          }}
        >
          {panelOpen ? "Hide panel" : "Show panel"}
        </button>
        {!blank && (
          <span className={"nw-status " + status} data-testid="nw-status">
            {STATUS_TEXT[status]}
          </span>
        )}
      </div>

      <div className={"nw-layout" + (panelOpen ? "" : " solo")}>
        <div className="nw-note-wrap">
          <textarea
            ref={ref}
            className="nw-note"
            data-testid="note-ap"
            value={draft}
            onChange={(e) => {
              setNoteDraft(e.target.value);
              updateMenu(e.currentTarget);
            }}
            onKeyDown={onKeyDown}
            onSelect={(e) => updateMenu(e.currentTarget)}
            onBlur={() => setMenu(null)}
            onFocus={(e) => (e.currentTarget.dataset.focused = "1")}
            placeholder="Write the note. Insert templates and chart data from the panel or with dot-phrases."
          />
          {menu && <PhraseMenu items={menu.items} hi={menu.hi} onPick={expand} />}
        </div>
        {panelOpen && <NotePanel note={() => ref.current} />}
      </div>
    </div>
  );
}
