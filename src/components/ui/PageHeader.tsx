import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface PageHeaderProps {
  title: string;
  subtitle: string;
  eyebrow?: string;
  breadcrumbs?: BreadcrumbItem[];
  titleBadge?: React.ReactNode;
  actions?: React.ReactNode;
}

/**
 * Level 2 Page Identity header with breadcrumb trail, balanced 28px title,
 * supporting subtitle, optional Level 3 inline status badge, and primary action rail.
 */
export function PageHeader({
  title,
  subtitle,
  eyebrow,
  breadcrumbs,
  titleBadge,
  actions,
}: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-2">
        {breadcrumbs && breadcrumbs.length > 0 ? (
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="flex flex-wrap items-center gap-1 text-xs text-[var(--mw-text-secondary)]">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <li key={`${crumb.label}-${idx}`} className="inline-flex items-center gap-1">
                    {idx > 0 && (
                      <ChevronRight
                        className="h-3.5 w-3.5 text-[var(--mw-text-muted)] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    {crumb.href && !isLast ? (
                      <Link
                        href={crumb.href}
                        className="rounded px-1 py-0.5 text-[var(--mw-text-secondary)] transition-colors hover:text-[var(--mw-text)]"
                      >
                        {crumb.label}
                      </Link>
                    ) : (
                      <span
                        aria-current={isLast ? "page" : undefined}
                        className="px-1 py-0.5 font-medium text-[var(--mw-accent-bright)]"
                      >
                        {crumb.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        ) : eyebrow ? (
          <p className="mw-type-label">{eyebrow}</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          <h1 className="mw-type-page">{title}</h1>
          {titleBadge}
        </div>

        <p className="mw-type-supporting">{subtitle}</p>
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </header>
  );
}
