"use client";

import React, { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

export type ColorSchemePref = "light dark" | "dark" | "light";

const STORAGE_KEY = "color-scheme";
const THEME_SYNC_EVENT = "mw-theme-change";

function readMetaScheme(): ColorSchemePref {
  if (typeof document === "undefined") return "light dark";
  const val = document
    .querySelector('meta[name="color-scheme"]')
    ?.getAttribute("content");
  if (val === "dark" || val === "light") return val;
  return "light dark";
}

function getSystemScheme(): "dark" | "light" {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applySchemeToDocument(pref: ColorSchemePref) {
  if (typeof document !== "undefined") {
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute("content", pref);
  }
  try {
    if (pref === "light dark") {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, pref);
    }
  } catch {
    // Ignore restricted storage environments
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<ColorSchemePref>(THEME_SYNC_EVENT, { detail: pref })
    );
  }
}

function useThemePreference() {
  const [pref, setPref] = useState<ColorSchemePref>("light dark");
  const [systemScheme, setSystemScheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      setPref(readMetaScheme());
      setSystemScheme(getSystemScheme());
    });

    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = (e: MediaQueryListEvent) => {
      setSystemScheme(e.matches ? "dark" : "light");
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next: ColorSchemePref =
          e.newValue === "dark" || e.newValue === "light"
            ? e.newValue
            : "light dark";
        setPref(next);
        document
          .querySelector('meta[name="color-scheme"]')
          ?.setAttribute("content", next);
      }
    };

    const onThemeSync = (e: Event) => {
      const next = (e as CustomEvent<ColorSchemePref>).detail;
      if (next === "light dark" || next === "dark" || next === "light") {
        setPref(next);
      } else {
        setPref(readMetaScheme());
      }
    };

    mql.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    window.addEventListener(THEME_SYNC_EVENT, onThemeSync);
    return () => {
      window.cancelAnimationFrame(rafId);
      mql.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(THEME_SYNC_EVENT, onThemeSync);
    };
  }, []);

  const resolvedScheme: "dark" | "light" =
    pref === "light dark" ? systemScheme : pref;

  const setPreference = (next: ColorSchemePref) => {
    setPref(next);
    applySchemeToDocument(next);
  };

  /**
   * Follows Modern Web Guidance two-state rule:
   * toggle target is the opposite of the currently rendered scheme;
   * removes override when target matches system default.
   */
  const toggleTwoState = () => {
    const target: "dark" | "light" =
      resolvedScheme === "dark" ? "light" : "dark";
    if (target === systemScheme) {
      setPreference("light dark");
    } else {
      setPreference(target);
    }
  };

  return { pref, systemScheme, resolvedScheme, setPreference, toggleTwoState };
}

/**
 * Compact 2-state theme switcher for AppShell sidebar & mobile header.
 */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { resolvedScheme, toggleTwoState } = useThemePreference();
  const nextLabel = resolvedScheme === "dark" ? "Light theme" : "Dark theme";

  return (
    <button
      type="button"
      onClick={toggleTwoState}
      aria-label={`Switch to ${nextLabel.toLowerCase()}`}
      title={`Switch to ${nextLabel.toLowerCase()}`}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] text-[var(--mw-text)] transition-colors hover:border-[#A78BFA]/45 hover:bg-[var(--mw-control-hover)] ${
        compact ? "h-10 w-10 shrink-0" : "min-h-10 w-full px-3 py-2 text-xs font-medium"
      }`}
    >
      {resolvedScheme === "dark" ? (
        <Sun className="h-4 w-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4 text-[#6D4AFF] shrink-0" aria-hidden="true" />
      )}
      {!compact && <span>Switch to {nextLabel}</span>}
    </button>
  );
}

/**
 * Explicit 3-state selector (System / Dark / Light) for /settings.
 */
export function ThemeSelector() {
  const { pref, systemScheme, setPreference } = useThemePreference();

  const options: Array<{
    value: ColorSchemePref;
    label: string;
    detail: string;
    Icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      value: "light dark",
      label: `System (${systemScheme === "dark" ? "Dark" : "Light"})`,
      detail: "Follow OS preference",
      Icon: Monitor,
    },
    {
      value: "dark",
      label: "Dark",
      detail: "Modern Eclipse Dark",
      Icon: Moon,
    },
    {
      value: "light",
      label: "Light",
      detail: "Modern Eclipse Light",
      Icon: Sun,
    },
  ];

  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-[var(--mw-text-secondary)]">
        Color Theme Preference
      </legend>
      <div className="grid grid-cols-1 gap-2">
        {options.map(({ value, label, detail, Icon }) => {
          const checked = pref === value;
          return (
            <label
              key={value}
              className="mw-glass-well flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition-colors hover:border-[#A78BFA]/45 has-[:checked]:border-[#8B5CF6] has-[:checked]:bg-[var(--mw-accent-soft)]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <input
                  type="radio"
                  name="colorSchemePref"
                  value={value}
                  checked={checked}
                  onChange={() => setPreference(value)}
                  className="h-4 w-4 shrink-0 accent-[#8B5CF6]"
                />
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--mw-text)]">
                  <Icon className="h-3.5 w-3.5 text-[var(--mw-brand-ink)] shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
              </div>
              <span className="text-[11px] text-[var(--mw-text-secondary)] shrink-0">
                {detail}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
