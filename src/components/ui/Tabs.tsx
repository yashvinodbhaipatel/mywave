"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ComponentType<{ className?: string }>;
}

interface TabsProps<T extends string> {
  label: string;
  options: TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  fullWidth?: boolean;
  className?: string;
}

/**
 * Accessible single-row segmented tabs with a sliding pill active indicator
 * and WAI-ARIA arrow-key navigation (ArrowLeft / ArrowRight / Home / End).
 */
export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
  fullWidth = false,
  className = "",
}: TabsProps<T>) {
  const railRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pillRect, setPillRect] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  const measureIndicator = useCallback(() => {
    const activeBtn = tabRefs.current[value];
    if (!activeBtn) return;
    setPillRect({
      x: activeBtn.offsetLeft,
      y: activeBtn.offsetTop,
      w: activeBtn.offsetWidth,
      h: activeBtn.offsetHeight,
    });
  }, [value]);

  useLayoutEffect(() => {
    measureIndicator();
    const activeBtn = tabRefs.current[value];
    activeBtn?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [measureIndicator, value, options]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureIndicator());
    ro.observe(rail);
    const activeBtn = tabRefs.current[value];
    if (activeBtn) ro.observe(activeBtn);
    return () => ro.disconnect();
  }, [measureIndicator, value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (options.length === 0) return;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") {
      nextIndex = (idx + 1) % options.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = (idx - 1 + options.length) % options.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = options.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const target = options[nextIndex];
      if (target) {
        onChange(target.id);
        tabRefs.current[target.id]?.focus();
      }
    }
  };

  return (
    <div
      ref={railRef}
      role="tablist"
      aria-label={label}
      className={`mw-tabs-rail mw-glass-well rounded-xl border p-1 shrink-0 ${
        fullWidth ? "grid w-full" : "inline-flex items-center"
      } ${className}`}
      style={
        fullWidth
          ? { gridTemplateColumns: `repeat(${Math.max(options.length, 1)}, minmax(0, 1fr))` }
          : undefined
      }
    >
      {pillRect && (
        <span
          aria-hidden="true"
          className="mw-tab-pill-indicator"
          style={
            {
              "--tab-x": `${pillRect.x}px`,
              "--tab-y": `${pillRect.y}px`,
              "--tab-w": `${pillRect.w}px`,
              "--tab-h": `${pillRect.h}px`,
            } as React.CSSProperties
          }
        />
      )}

      {options.map((opt, idx) => {
        const selected = opt.id === value;
        const Icon = opt.icon;
        const showStaticActiveFallback = selected && !pillRect;

        return (
          <button
            key={opt.id}
            ref={(el) => {
              tabRefs.current[opt.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            onClick={() => onChange(opt.id)}
            className={`mw-tab-button inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-[0.625rem] px-4 py-2 text-xs sm:text-sm font-medium whitespace-nowrap ${
              showStaticActiveFallback
                ? "bg-[#6D4AFF] text-[#F5F3FF] shadow-[0_6px_20px_-4px_rgba(139,92,246,0.55),inset_0_1px_0_rgba(245,243,255,0.22)]"
                : selected
                  ? "text-[#F5F3FF]"
                  : "text-[var(--mw-text-secondary)] hover:text-[var(--mw-text)]"
            }`}
          >
            {Icon && (
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${
                  selected ? "text-[#F5F3FF]" : "text-[var(--mw-text-muted)]"
                }`}
                aria-hidden="true"
              />
            )}
            <span>{opt.label}</span>
            {typeof opt.count === "number" && (
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                  selected
                    ? "bg-white/20 text-[#F5F3FF]"
                    : "bg-[var(--mw-control-bg)] text-[var(--mw-text-secondary)]"
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
