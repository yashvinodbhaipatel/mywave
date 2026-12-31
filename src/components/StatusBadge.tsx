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
    bg: "bg-[#22C55E]/12 text-[#86EFAC] border-[#22C55E]/30",
    dot: "bg-[#22C55E]",
    Icon: CheckCircle2,
  },
  warning: {
    bg: "bg-[#F59E0B]/12 text-[#FCD34D] border-[#F59E0B]/30",
    dot: "bg-[#F59E0B]",
    Icon: Clock,
  },
  danger: {
    bg: "bg-[#F43F5E]/12 text-[#FDA4AF] border-[#F43F5E]/30",
    dot: "bg-[#F43F5E]",
    Icon: ShieldAlert,
  },
  info: {
    bg: "bg-[#22D3EE]/12 text-[#A5F3FC] border-[#22D3EE]/30",
    dot: "bg-[#22D3EE]",
    Icon: Info,
  },
  neutral: {
    bg: "bg-white/[0.045] text-[var(--mw-text-secondary)] border-[var(--mw-border)]",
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
