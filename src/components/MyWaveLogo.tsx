import React from "react";

interface MyWaveLogoProps {
  compact?: boolean;
  className?: string;
}

export function MyWaveLogo({ compact = false, className = "" }: MyWaveLogoProps) {
  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500/25 via-sky-500/15 to-slate-900 border border-blue-400/35 shadow-[0_0_24px_rgba(56,189,248,0.18)]">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="text-sky-400"
        >
          <circle cx="12" cy="14" r="2.2" fill="currentColor" />
          <path
            d="M8.5 17.5A5 5 0 0 1 8.5 10.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M15.5 10.5A5 5 0 0 1 15.5 17.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M5.4 20.4A9.2 9.2 0 0 1 5.4 7.6"
            stroke="#60A5FA"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.9"
          />
          <path
            d="M18.6 7.6A9.2 9.2 0 0 1 18.6 20.4"
            stroke="#60A5FA"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.9"
          />
          <path
            d="M12 3.5V9.5"
            stroke="#38BDF8"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="3.5" r="1.25" fill="#38BDF8" />
        </svg>
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="text-lg font-bold tracking-tight text-slate-50">
            My<span className="text-sky-400">Wave</span>
          </span>
          <span className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
            SIP Operations
          </span>
        </div>
      )}
    </div>
  );
}
