import React from "react";

interface EmptyStateProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * Consistent dark SaaS empty state for tables, logs, and unpopulated lists.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  meta,
  action,
  className = "",
}: EmptyStateProps) {
  return (
    <div
      className={`mw-glass-well flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--mw-border-strong)] p-8 text-center ${className}`}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] text-[var(--mw-accent-bright)] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="mw-type-card-title mt-4">{title}</p>
      <p className="mw-type-supporting-sm mx-auto mt-2 max-w-md [overflow-wrap:anywhere]">
        {description}
      </p>
      {meta && <div className="mt-4">{meta}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
