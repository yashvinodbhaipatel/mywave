"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { HelpCircle } from "lucide-react";

interface ToggletipProps {
  label: string;
  content: string;
  className?: string;
}

/**
 * Accessible click/keyboard/escape-dismissible toggletip helper (`?` icon).
 * Avoids hover-only reliance so keyboard and touch users can read contextual guidance.
 */
export function Toggletip({ label, content, className = "" }: ToggletipProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--mw-border)] bg-[var(--mw-control-bg)] text-[var(--mw-text-secondary)] transition-colors duration-150 hover:border-[#A78BFA]/45 hover:text-[var(--mw-brand-ink)]"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={panelId}
          role="tooltip"
          className="glass-floating absolute right-0 top-full z-40 mt-2 w-64 max-w-[calc(100vw-3rem)] rounded-xl border p-4 text-left text-xs leading-relaxed text-[var(--mw-text)]"
        >
          {content}
        </div>
      )}
    </div>
  );
}
