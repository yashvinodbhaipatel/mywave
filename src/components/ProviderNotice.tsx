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
      className={`rounded-xl border p-4 ${
        isWarning
          ? "border-amber-500/35 bg-amber-950/25 text-amber-100"
          : "border-sky-500/30 bg-sky-950/25 text-slate-100"
      } ${className}`}
    >
      <div className="flex items-start gap-3">
        <Icon
          className={`mt-0.5 h-5 w-5 shrink-0 ${
            isWarning ? "text-amber-400" : "text-sky-400"
          }`}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-300">{description}</p>
          {details && details.length > 0 && (
            <ul className="mt-2.5 space-y-1 text-xs text-slate-300">
              {details.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                  <span className="font-mono">{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
