import React from "react";
import { GlassCard, type GlassElevation } from "./GlassCard";

interface MetricCardProps {
  label: string;
  value: React.ReactNode;
  supporting?: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  iconToneClass?: string;
  elevation?: GlassElevation;
  badge?: React.ReactNode;
  valueClassName?: string;
}

/**
 * Level 3 key metric tile displaying high-hierarchy telecom metrics with tabular numbers.
 */
export function MetricCard({
  label,
  value,
  supporting,
  icon: Icon,
  iconToneClass = "text-[var(--mw-brand-ink)] border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)]",
  elevation = "elevated",
  badge,
  valueClassName = "",
}: MetricCardProps) {
  return (
    <GlassCard as="article" elevation={elevation} padding="default" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--mw-text-secondary)]">
          {label}
        </span>
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${iconToneClass}`}
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>

      <div className="space-y-1">
        {badge ? (
          <div className="pt-1">{badge}</div>
        ) : (
          <p className={`mw-type-hero font-mono ${valueClassName}`}>{value}</p>
        )}
        {supporting && (
          <p className="mw-type-supporting-sm [overflow-wrap:anywhere]">
            {supporting}
          </p>
        )}
      </div>
    </GlassCard>
  );
}
