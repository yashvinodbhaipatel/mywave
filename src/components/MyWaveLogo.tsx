import React from "react";

interface MyWaveLogoProps {
  compact?: boolean;
  className?: string;
}

export function MyWaveLogo({ compact = false, className = "" }: MyWaveLogoProps) {
  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#A78BFA]/35 bg-gradient-to-br from-[#8B5CF6]/28 via-[#6D4AFF]/16 to-[#121321] shadow-[0_0_24px_rgba(139,92,246,0.24),inset_0_1px_0_rgba(245,243,255,0.18)]">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="12" cy="14" r="2.2" fill="#C4B5FD" />
          <path
            d="M8.5 17.5A5 5 0 0 1 8.5 10.5"
            stroke="#C4B5FD"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M15.5 10.5A5 5 0 0 1 15.5 17.5"
            stroke="#C4B5FD"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path
            d="M5.4 20.4A9.2 9.2 0 0 1 5.4 7.6"
            stroke="#8B5CF6"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.95"
          />
          <path
            d="M18.6 7.6A9.2 9.2 0 0 1 18.6 20.4"
            stroke="#8B5CF6"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.95"
          />
          <path
            d="M12 3.8V9.5"
            stroke="#A78BFA"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="12" cy="3.5" r="1.45" fill="#5CE1B9" />
        </svg>
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="text-lg font-bold tracking-tight text-[var(--mw-text)]">
            My<span className="text-[var(--mw-brand-ink)]">Wave</span>
          </span>
          <span className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--mw-text-secondary)]">
            SIP Operations
          </span>
        </div>
      )}
    </div>
  );
}
