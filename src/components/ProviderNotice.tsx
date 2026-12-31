import React from "react";
import { AlertTriangle, Info } from "lucide-react";

interface ProviderNoticeProps {
  title: string;
  description: string;
  tone?: "info" | "warning";
  details?: string[];
  className?: string;
}

export function ProviderNotice({
  title,
  description,
  tone = "info",
  details,
  className = "",
}: ProviderNoticeProps) {
  const isWarning = tone === "warning";
  const Icon = isWarning ? AlertTriangle : Info;

  return (
    <aside
      className={`min-w-0 max-w-full overflow-hidden rounded-2xl border p-4 backdrop-blur-md shadow-[inset_0_1px_0_rgba(196,181,253,0.08),0_12px_32px_-12px_rgba(4,4,10,0.65)] ${
        isWarning
          ? "border-[var(--mw-badge-warning-border)] bg-[var(--mw-badge-warning-bg)] text-[var(--mw-text)]"
          : "border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)] text-[var(--mw-text)]"
      } ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <Icon
          className={`mt-0.5 h-5 w-5 shrink-0 ${
            isWarning ? "text-[var(--mw-warning-icon)]" : "text-[var(--mw-brand-ink)]"
          }`}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
            {description}
          </p>
          {details && details.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-xs text-[var(--mw-text-secondary)]">
              {details.map((item) => (
                <li key={item} className="flex items-start gap-2 min-w-0">
                  <span
                    className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                      isWarning ? "bg-[#FBBF24]" : "bg-[#A78BFA]"
                    }`}
                  />
                  <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
