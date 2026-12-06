"use client";

import type { Phrase } from "@/lib/noteInserts";

// Suggestions for the dot-phrase being typed. Mouse-down keeps focus in the note so the caret survives.
export default function PhraseMenu({ items, hi, onPick }: { items: Phrase[]; hi: number; onPick: (p: Phrase) => void }) {
  return (
    <div className="nw-phrases" data-testid="nw-phrases" role="listbox">
      {items.map((p, i) => (
        <div
          key={p.trigger}
          role="option"
          aria-selected={i === hi}
          className={"nw-phrase" + (i === hi ? " hi" : "")}
          data-testid={`nw-phrase-${p.trigger.slice(1)}`}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(p);
          }}
        >
          <b>{p.trigger}</b> <span>{p.label}</span>
        </div>
      ))}
      <div className="nw-phrase-hint">Tab or Enter to insert, Esc to close</div>
    </div>
  );
}
