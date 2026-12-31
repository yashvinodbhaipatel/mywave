import React from "react";

interface SkeletonGridProps {
  cards?: number;
  columnsClassName?: string;
}

/**
 * Accessible shimmer skeleton loader following MyWave 8pt spacing.
 */
export function SkeletonGrid({
  cards = 4,
  columnsClassName = "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
}: SkeletonGridProps) {
  return (
    <section
      aria-busy="true"
      aria-hidden="true"
      className={`mw-skeleton grid gap-4 ${columnsClassName}`}
    >
      {Array.from({ length: cards }).map((_, i) => (
        <div
          key={i}
          className="glass-panel rounded-2xl border p-6 space-y-4"
        >
          <div className="mw-skeleton-bar h-4 w-28" />
          <div className="mw-skeleton-bar h-8 w-36" />
          <div className="mw-skeleton-bar h-4 w-44 max-w-full" />
        </div>
      ))}
    </section>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div
      aria-busy="true"
      aria-hidden="true"
      className="mw-skeleton space-y-2 py-2"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="mw-skeleton-bar h-12 w-full" />
      ))}
    </div>
  );
}
