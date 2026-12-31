"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BadgeCheck,
  Coins,
  History,
  LogOut,
  Menu,
  PhoneCall,
  Server,
  Settings,
  ShieldCheck,
  Stethoscope,
  X,
} from "lucide-react";
import { MyWaveLogo } from "./MyWaveLogo";
import { ThemeToggle } from "./ThemeToggle";
import { useToast } from "./ToastProvider";
import { Button } from "./ui/Button";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  group: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    group: "Workspace",
    items: [
      { href: "/", label: "Overview", icon: Activity },
      { href: "/calling", label: "SIP Calling", icon: PhoneCall },
    ],
  },
  {
    group: "Voice & Trunks",
    items: [
      { href: "/sip-accounts", label: "SIP Accounts", icon: Server },
      { href: "/caller-ids", label: "Caller IDs", icon: BadgeCheck },
      { href: "/call-history", label: "Call History", icon: History },
      { href: "/rates", label: "Balance & Rates", icon: Coins },
    ],
  },
  {
    group: "System",
    items: [
      { href: "/diagnostics", label: "Diagnostics", icon: Stethoscope },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_TAB_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: Activity },
  { href: "/calling", label: "Dial", icon: PhoneCall },
  { href: "/caller-ids", label: "Caller ID", icon: BadgeCheck },
  { href: "/rates", label: "Rates", icon: Coins },
  { href: "/diagnostics", label: "Check", icon: Stethoscope },
];

function NavLinksList({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <div className="space-y-6">
      {NAV_GROUPS.map((section) => (
        <div key={section.group} className="space-y-2">
          <p className="px-4 text-[11px] font-medium text-[var(--mw-text-secondary)]">
            {section.group}
          </p>
          <ul className="space-y-1" role="list">
            {section.items.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`group relative flex min-h-11 items-center gap-3 rounded-xl px-4 py-2 text-sm font-medium transition-all duration-150 ${
                      active
                        ? "border border-[#8B5CF6]/45 bg-gradient-to-r from-[#8B5CF6]/22 via-[#6D4AFF]/10 to-transparent text-[var(--mw-text)] shadow-[inset_0_1px_0_rgba(245,243,255,0.1),0_6px_22px_-8px_rgba(139,92,246,0.45)]"
                        : "border border-transparent text-[var(--mw-text-secondary)] hover:border-[var(--mw-border)] hover:bg-[#8B5CF6]/[0.06] hover:text-[var(--mw-text)]"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-1.5 top-2.5 bottom-2.5 w-0.5 rounded-full bg-[var(--mw-accent-secondary)] shadow-[0_0_10px_rgba(167,139,250,0.9)]"
                      />
                    )}
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors ${
                        active
                          ? "text-[var(--mw-accent-bright)]"
                          : "text-[var(--mw-text-secondary)] group-hover:text-[var(--mw-text)]"
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function WorkspaceSidebarCard() {
  return (
    <div className="mw-glass-well rounded-xl border p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--mw-text)]">
          MyWave Cloud
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--mw-success-ink)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--mw-success-ink)]" aria-hidden="true" />
          Owner
        </span>
      </div>
      <div className="flex items-center gap-2 text-[11px] text-[var(--mw-text-secondary)]">
        <ShieldCheck className="h-3.5 w-3.5 text-[var(--mw-success-ink)] shrink-0" aria-hidden="true" />
        <span className="truncate">Server-side API &amp; SIP proxy</span>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { pushToast } = useToast();

  const [signingOut, setSigningOut] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const drawerRef = useRef<HTMLDialogElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);

  const closeDrawer = useCallback(() => {
    const scroller = scrollerRef.current;
    const dialog = drawerRef.current;
    if (!dialog?.open) return;
    if (scroller && scroller.offsetWidth > 0) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: "auto" });
    } else {
      dialog.close();
      setDrawerOpen(false);
    }
  }, []);

  const openDrawer = useCallback(async () => {
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;
    if (!dialog.open) {
      dialog.showModal();
    }
    if (!CSS.supports("scroll-initial-target", "nearest")) {
      scroller.scrollTo({
        left: scroller.offsetWidth,
        behavior: "instant" as ScrollBehavior,
      });
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r))
      );
    }
    scroller.scrollTo({ left: 0, behavior: "auto" });
  }, []);

  useEffect(() => {
    const dialog = drawerRef.current;
    const sheet = sheetRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !sheet || !scroller) return;

    const visibleThreshold = 1 / Math.max(window.innerWidth, 320);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold && dialog.open) {
          dialog.close();
          setDrawerOpen(false);
        } else if (entry.intersectionRatio >= 0.99) {
          setDrawerOpen(true);
        }
      },
      { root: dialog, threshold: [visibleThreshold, 1] }
    );
    observer.observe(sheet);

    let cleanupScrollListener: (() => void) | undefined;
    if (!CSS.supports("animation-timeline: scroll()")) {
      const onScroll = () => {
        const width = sheet.offsetWidth || 1;
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
        dialog.style.setProperty("--drawer-backdrop", String(ratio));
      };
      scroller.addEventListener("scroll", onScroll, { passive: true });
      cleanupScrollListener = () =>
        scroller.removeEventListener("scroll", onScroll);
    }

    const handleCancel = (e: Event) => {
      if (e.cancelable) {
        e.preventDefault();
        closeDrawer();
      }
    };

    dialog.addEventListener("cancel", handleCancel);

    return () => {
      observer.disconnect();
      cleanupScrollListener?.();
      dialog.removeEventListener("cancel", handleCancel);
    };
  }, [closeDrawer]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        throw new Error("Sign-out request failed.");
      }
      router.push("/login");
      router.refresh();
    } catch {
      pushToast({
        tone: "error",
        title: "Sign out failed",
        detail: "Could not clear session. Please try again.",
      });
      setSigningOut(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-transparent">
      <a href="#mw-main-content" className="mw-skip-link visually-hidden">
        Skip to main content
      </a>

      {/* Desktop Frosted Glass Sidebar (256px width, 8pt rhythm) */}
      <aside className="mw-glass-chrome hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:border-e lg:border-[var(--mw-border)]">
        <div className="flex h-16 items-center justify-between border-b border-[var(--mw-border)] px-6">
          <Link href="/" className="rounded-lg focus-visible:outline-2">
            <MyWaveLogo />
          </Link>
        </div>

        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-4 py-6">
          <NavLinksList pathname={pathname} />
        </nav>

        <div className="border-t border-[var(--mw-border)] p-4 space-y-2">
          <WorkspaceSidebarCard />
          <ThemeToggle />
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={handleSignOut}
            disabled={signingOut}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{signingOut ? "Signing out..." : "Sign out"}</span>
          </Button>
        </div>
      </aside>

      {/* Mobile Frosted Top Bar (64px) */}
      <header className="mw-glass-chrome sticky top-0 z-30 flex h-16 items-center justify-between border-b border-[var(--mw-border)] px-4 lg:hidden">
        <div className="flex items-center gap-4 min-w-0">
          <button
            ref={openBtnRef}
            type="button"
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            aria-controls="mw-mobile-drawer"
            onClick={openDrawer}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-control-bg)] text-[var(--mw-text)] transition-colors hover:bg-[var(--mw-control-hover)]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link href="/" className="min-w-0">
            <MyWaveLogo />
          </Link>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <ThemeToggle compact />
          <Button
            variant="secondary"
            size="sm"
            onClick={handleSignOut}
            disabled={signingOut}
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Sign out</span>
          </Button>
        </div>
      </header>

      {/* Mobile Native Dialog Drawer */}
      <dialog
        ref={drawerRef}
        id="mw-mobile-drawer"
        className="mw-drawer"
        aria-label="Navigation menu"
        onClick={(e) => {
          if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
            closeDrawer();
          }
        }}
      >
        <div ref={scrollerRef} className="mw-drawer-scroller">
          <nav ref={sheetRef} aria-label="Mobile menu" className="mw-drawer-sheet">
            <div className="flex h-16 items-center justify-between border-b border-[var(--mw-border)] px-4">
              <MyWaveLogo />
              <button
                type="button"
                autoFocus
                onClick={closeDrawer}
                aria-label="Close navigation menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--mw-text-secondary)] hover:bg-[var(--mw-control-hover)] hover:text-[var(--mw-text)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-6">
              <NavLinksList pathname={pathname} onNavigate={() => closeDrawer()} />
            </div>
            <div className="border-t border-[var(--mw-border)] p-4 space-y-2">
              <WorkspaceSidebarCard />
              <ThemeToggle />
              <Button
                variant="secondary"
                size="md"
                fullWidth
                onClick={handleSignOut}
                disabled={signingOut}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{signingOut ? "Signing out..." : "Sign out"}</span>
              </Button>
            </div>
          </nav>
        </div>
      </dialog>

      {/* Main Content Workspace (Strict 8pt padding: 16 -> 24 -> 32) */}
      <main id="mw-main-content" tabIndex={-1} className="flex-1 min-w-0 outline-none">
        <div className="mx-auto max-w-7xl px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 lg:p-8">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Dock Navigation */}
      <nav
        aria-label="Quick mobile dock"
        className="mw-glass-chrome fixed inset-x-0 bottom-0 z-30 border-t border-[var(--mw-border)] pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="grid grid-cols-5" role="list">
          {MOBILE_TAB_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex min-h-14 flex-col items-center justify-center gap-1 px-2 py-2 text-[11px] font-medium transition-colors duration-150 ${
                    active
                      ? "text-[var(--mw-text)]"
                      : "text-[var(--mw-text-secondary)] hover:text-[var(--mw-text)]"
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-[var(--mw-accent-secondary)] shadow-[0_0_12px_rgba(167,139,250,0.9)]"
                    />
                  )}
                  <Icon
                    className={`h-4 w-4 ${
                      active
                        ? "text-[var(--mw-accent-bright)]"
                        : "text-[var(--mw-text-secondary)]"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate max-w-full">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
