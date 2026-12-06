"use client";

import { useSim, closeModal, saveDeliverable, signNote } from "@/lib/store";

// The whole note, read-only, before signing. Signing saves the text shown here, then signs it.
export default function NotePreviewModal() {
  const draft = useSim((s) => s.noteDraft);
  return (
    <div className="modal nw-preview-modal" id="modal-content" data-testid="nw-preview-modal">
      <div className="modal-header">
        <span>Note preview</span>
        <span className="x" onClick={closeModal}>✕</span>
      </div>
      <div className="modal-body">
        {draft.trim() ? <div className="nw-preview-text">{draft}</div> : <p className="nw-empty">The note is empty.</p>}
      </div>
      <div className="modal-footer">
        <button className="btn" data-testid="nw-preview-back" onClick={closeModal}>
          Back to editing
        </button>{" "}
        <button
          className="btn primary"
          data-testid="save-deliverable"
          onClick={() => {
            saveDeliverable(draft, "human");
            signNote("human");
            closeModal();
          }}
        >
          Sign
        </button>
      </div>
    </div>
  );
}
