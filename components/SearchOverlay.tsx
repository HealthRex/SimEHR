"use client";

import { useEffect, useRef, useState } from "react";
import { useSim, closeSearch, switchActivity } from "@/lib/store";
import { ACTIVITY_TITLES } from "@/lib/mainMenu";

// Ctrl+K search overlay: jump-to-activity results. It closes on Escape, on a result, on its close button,
// and on any click outside it; that click still reaches what it lands on, so one click on a tab both
// closes the search and opens the tab.
export default function SearchOverlay() {
  const open = useSim((s) => s.searchOpen);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQ("");
      return;
    }
    const onDown = (e: MouseEvent) => {
      const t = e.target;
      if (!(t instanceof Element) || box.current?.contains(t)) return;
      if (t.closest('[data-testid="topbar-search"]')) return; // the search box that opens it
      closeSearch();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  if (!open) return null;
  const lo = q.toLowerCase();
  const acts = Object.entries(ACTIVITY_TITLES).filter(([, v]) => !lo || v.toLowerCase().includes(lo));

  return (
    <div className="search-overlay open" ref={box}>
      <div className="so-head">
        <input
          data-testid="chart-search"
          placeholder="Search activities…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Escape") closeSearch();
          }}
        />
        <button className="so-close" data-testid="chart-search-close" title="Close (Esc)" onClick={() => closeSearch()}>
          ✕
        </button>
      </div>
      <div className="so-results">
        {acts.length ? (
          <>
            <div className="so-group">Activities</div>
            {acts.map(([k, v]) => (
              <div
                key={k}
                className="so-item"
                data-testid={`so-act-${k}`}
                onClick={() => {
                  switchActivity(k, "human");
                  closeSearch();
                }}
              >
                ▦ {v}
                <span className="k">Jump to</span>
              </div>
            ))}
          </>
        ) : (
          <div className="so-item" style={{ color: "var(--text-muted)", fontStyle: "italic" }}>No matches.</div>
        )}
      </div>
    </div>
  );
}
