import React from "react";

export type GlassElevation = "base" | "elevated" | "floating" | "hero" | "well";
export type CardPadding = "none" | "compact" | "default" | "spacious";

const ELEVATION_CLASSES: Record<GlassElevation, string> = {
  base: "glass-base",
  elevated: "glass-panel",
  floating: "glass-floating",
  hero: "mw-glass-hero",
  well: "mw-glass-well",
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: "",
  compact: "p-4",
  default: "p-4 sm:p-6",
  spacious: "p-6 sm:p-8",
};

export interface GlassCardProps extends React.HTMLAttributes<HTMLElement> {
  as?: "section" | "article" | "div" | "aside";
  elevation?: GlassElevation;
  padding?: CardPadding;
  interactive?: boolean;
}

/**
 * Layered surface card implementing MyWave's three-tier elevation and 8pt padding system.
 */
export function GlassCard({
  as: Tag = "section",
  elevation = "elevated",
  padding = "default",
  interactive = false,
  className = "",
  children,
  ...rest
}: GlassCardProps) {
  return (
    <Tag
      className={[
        "min-w-0 rounded-2xl border",
        ELEVATION_CLASSES[elevation],
        PADDING_CLASSES[padding],
        interactive
          ? "transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-[#A78BFA]/40 hover:shadow-[0_18px_40px_rgba(4,4,10,0.42),0_0_24px_-12px_rgba(139,92,246,0.28)]"
          : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {children}
    </Tag>
  );
}
