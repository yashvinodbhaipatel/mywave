import React from "react";
import {
  CheckCircle2,
  CircleSlash,
  Info,
  ShieldAlert,
  Clock,
} from "lucide-react";

type BadgeVariant = "success" | "warning" | "danger" | "neutral" | "info";

interface StatusBadgeProps {
  variant: BadgeVariant;
  label: string;
  pulse?: boolean;
  className?: string;
}

const VARIANT_STYLES: Record<
  BadgeVariant,
  {
    bg: string;
    dot: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    bg: "bg-[var(--mw-badge-success-bg)] text-[var(--mw-success-ink)] border-[var(--mw-badge-success-border)]",
    dot: "bg-[var(--mw-success-ink)]",
    Icon: CheckCircle2,
  },
  warning: {
    bg: "bg-[var(--mw-badge-warning-bg)] text-[var(--mw-warning-ink)] border-[var(--mw-badge-warning-border)]",
    dot: "bg-[var(--mw-warning-icon)]",
    Icon: Clock,
  },
  danger: {
    bg: "bg-[var(--mw-badge-danger-bg)] text-[var(--mw-danger-ink)] border-[var(--mw-badge-danger-border)]",
    dot: "bg-[var(--mw-danger-icon)]",
    Icon: ShieldAlert,
  },
  info: {
    bg: "bg-[var(--mw-badge-info-bg)] text-[var(--mw-brand-ink)] border-[var(--mw-badge-info-border)]",
    dot: "bg-[var(--mw-accent)]",
    Icon: Info,
  },
  neutral: {
    bg: "bg-[var(--mw-control-bg)] text-[var(--mw-text-secondary)] border-[var(--mw-border)]",
    dot: "bg-[var(--mw-text-muted)]",
    Icon: CircleSlash,
  },
};

export function StatusBadge({
  variant,
  label,
  pulse = false,
  className = "",
}: StatusBadgeProps) {
  const { bg, dot, Icon } = VARIANT_STYLES[variant];
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 whitespace-normal sm:whitespace-nowrap text-left rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${bg} ${className}`}
    >
      {pulse ? (
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span
            className={`motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dot}`}
          />
          <span className={`relative inline-flex h-2 w-2 rounded-full ${dot}`} />
        </span>
      ) : (
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 break-words leading-snug">{label}</span>
    </span>
  );
}
