import React from "react";
import Link, { type LinkProps } from "next/link";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "info"
  | "success"
  | "danger";

export type ButtonSize = "xs" | "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border border-[#A78BFA]/40 bg-gradient-to-r from-[#7B52F6] to-[#6D4AFF] text-[#F5F3FF] shadow-[0_8px_24px_-6px_rgba(139,92,246,0.52),inset_0_1px_0_rgba(245,243,255,0.24)] hover:from-[#8B5CF6] hover:to-[#7B52F6]",
  secondary:
    "border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] text-[var(--mw-text)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] hover:bg-[var(--mw-control-hover)] hover:border-[#A78BFA]/45",
  ghost:
    "border border-transparent bg-transparent text-[var(--mw-text-secondary)] hover:bg-[var(--mw-control-hover)] hover:text-[var(--mw-text)]",
  info:
    "border border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)] text-[var(--mw-brand-ink)] shadow-[inset_0_1px_0_var(--mw-glass-highlight)] hover:bg-[var(--mw-control-hover)] hover:border-[#A78BFA]/55",
  success:
    "border border-[#5CE1B9]/45 bg-gradient-to-r from-[#5CE1B9] to-[#2DD4BF] text-[#090A12] font-semibold shadow-[0_8px_20px_-6px_rgba(92,225,185,0.42),inset_0_1px_0_rgba(255,255,255,0.28)] hover:brightness-105",
  danger:
    "border border-[#FB7185]/45 bg-gradient-to-b from-[#D62250] to-[#BE123C] text-[#F5F3FF] shadow-[0_8px_20px_-6px_rgba(251,113,133,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] hover:from-[#E11D48] hover:to-[#C9204B]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: "min-h-8 rounded-lg px-3 py-1 text-xs gap-1.5",
  sm: "min-h-10 rounded-xl px-3 py-2 text-xs gap-2",
  md: "min-h-11 rounded-xl px-4 py-2 text-sm gap-2",
  lg: "min-h-12 rounded-xl px-6 py-3 text-sm sm:text-base gap-2",
};

export function buttonStyles({
  variant = "secondary",
  size = "md",
  fullWidth = false,
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
} = {}) {
  return [
    "inline-flex items-center justify-center font-medium transition-all duration-150 ease-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    fullWidth ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

/**
 * Reusable SaaS button adhering to MyWave 8pt sizing and 150-220ms press feedback.
 */
export function Button({
  variant = "secondary",
  size = "md",
  fullWidth = false,
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonStyles({ variant, size, fullWidth, className })}
      {...props}
    />
  );
}

export interface ButtonLinkProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
  children: React.ReactNode;
  ariaLabel?: string;
}

/**
 * Next.js Link styled symmetrically with the Button primitive.
 */
export function ButtonLink({
  variant = "secondary",
  size = "md",
  fullWidth = false,
  className = "",
  ariaLabel,
  children,
  ...linkProps
}: ButtonLinkProps) {
  return (
    <Link
      {...linkProps}
      aria-label={ariaLabel}
      className={buttonStyles({ variant, size, fullWidth, className })}
    >
      {children}
    </Link>
  );
}

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  "aria-label": string;
}

const ICON_SIZE_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "h-9 w-9 rounded-lg",
  md: "h-11 w-11 rounded-xl",
  lg: "h-12 w-12 rounded-xl",
};

/**
 * Square icon-only button guaranteeing minimum accessible target sizing.
 */
export function IconButton({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={[
        "inline-flex shrink-0 items-center justify-center transition-all duration-150 ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45",
        VARIANT_CLASSES[variant],
        ICON_SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
