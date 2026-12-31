import React from "react";

export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
}

interface TabsProps<T extends string> {
  label: string;
  options: TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
}

/**
 * Accessible SaaS tab rail inside a recessed Layer 1 container.
 */
export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: TabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`mw-glass-well inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border p-1 ${className}`}
    >
      {options.map((opt) => {
        const selected = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(opt.id)}
            className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-medium transition-all duration-150 ${
              selected
                ? "bg-[#3B82F6] text-white shadow-[0_4px_14px_-4px_rgba(59,130,246,0.55),inset_0_1px_0_rgba(255,255,255,0.2)]"
                : "text-[var(--mw-text-secondary)] hover:bg-white/[0.05] hover:text-[var(--mw-text)]"
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === "number" && (
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                  selected
                    ? "bg-white/20 text-white"
                    : "bg-white/[0.06] text-[var(--mw-text-secondary)]"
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
