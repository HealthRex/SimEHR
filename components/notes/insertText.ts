import { setNoteDraft } from "@/lib/store";

/** Put `text` into the note at the caret, on lines of its own, keeping the browser's undo.
 *  `from` replaces the text between it and the caret (a typed dot-phrase). A note box that has not had
 *  focus since the screen opened takes the text at the end: its caret position means nothing yet. */
export function insertAt(el: HTMLTextAreaElement, text: string, from?: number): void {
  // A panel insert goes after any selection rather than replacing it: the selection may not show once
  // focus has moved to the panel.
  const end = el.dataset.focused !== "1" && from === undefined ? el.value.length : el.selectionEnd;
  const start = from ?? end;
  const before = el.value.slice(0, start);
  const after = el.value.slice(end);
  const lead = before === "" || before.endsWith("\n") ? "" : "\n";
  const tail = text.endsWith("\n") || after.startsWith("\n") ? "" : "\n";
  const block = lead + text + tail;

  el.focus();
  el.setSelectionRange(start, end);
  // execCommand keeps Cmd+Z working; it is deprecated but still the only way to edit a textarea undoably.
  const done = typeof document.execCommand === "function" && document.execCommand("insertText", false, block);
  if (!done) {
    el.setRangeText(block, start, end, "end");
    // setRangeText fires no input event, so React's value tracker would keep the old text.
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  setNoteDraft(el.value);
}
