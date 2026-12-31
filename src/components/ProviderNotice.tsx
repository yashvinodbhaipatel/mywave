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
      className={`min-w-0 max-w-full overflow-hidden rounded-2xl border p-4 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_10px_28px_-12px_rgba(2,6,23,0.65)] ${
        isWarning
          ? "border-amber-400/35 bg-amber-950/30 text-amber-100"
          : "border-sky-400/30 bg-sky-950/30 text-slate-100"
      } ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <Icon
          className={`mt-0.5 h-5 w-5 shrink-0 ${
            isWarning ? "text-amber-400" : "text-sky-400"
          }`}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-300 [overflow-wrap:anywhere]">
            {description}
          </p>
          {details && details.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-xs text-slate-300">
              {details.map((item) => (
                <li key={item} className="flex items-start gap-2 min-w-0">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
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
