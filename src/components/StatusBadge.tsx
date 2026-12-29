import React from "react";
import {
  CheckCircle2,
  CircleSlash,
  Clock,
  Info,
  ShieldAlert,
} from "lucide-react";

type BadgeVariant = "success" | "warning" | "danger" | "neutral" | "info";

interface StatusBadgeProps {
  variant: BadgeVariant;
  label: string;
  className?: string;
}

const VARIANT_STYLES: Record<
  BadgeVariant,
  { bg: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  success: {
    bg: "bg-emerald-500/12 text-emerald-300 border-emerald-500/30",
    Icon: CheckCircle2,
  },
  warning: {
    bg: "bg-amber-500/12 text-amber-300 border-amber-500/30",
    Icon: Clock,
  },
  danger: {
    bg: "bg-rose-500/12 text-rose-300 border-rose-500/30",
    Icon: ShieldAlert,
  },
  info: {
    bg: "bg-sky-500/12 text-sky-300 border-sky-500/30",
    Icon: Info,
  },
  neutral: {
    bg: "bg-slate-700/30 text-slate-300 border-slate-600/40",
    Icon: CircleSlash,
  },
};

export function StatusBadge({ variant, label, className = "" }: StatusBadgeProps) {
  const { bg, Icon } = VARIANT_STYLES[variant];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${bg} ${className}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
