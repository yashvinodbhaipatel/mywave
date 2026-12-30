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
  ShieldCheck,
  Stethoscope,
  X,
} from "lucide-react";
import { MyWaveLogo } from "./MyWaveLogo";
import { useToast } from "./ToastProvider";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Overview",
    icon: Activity,
    description: "Account summary & status",
  },
  {
    href: "/sip-accounts",
    label: "SIP Accounts",
    icon: Server,
    description: "SIP trunks & plans",
  },
  {
    href: "/calling",
    label: "SIP Calling",
    icon: PhoneCall,
    description: "Authorized web dialer",
  },
  {
    href: "/call-history",
    label: "Call History",
    icon: History,
    description: "CDR log & filters",
  },
  {
    href: "/rates",
    label: "Balance & Rates",
    icon: Coins,
    description: "USD balance & tariffs",
  },
  {
    href: "/caller-ids",
    label: "Caller IDs",
    icon: BadgeCheck,
    description: "Authorized outbound IDs",
  },
  {
    href: "/diagnostics",
    label: "Diagnostics",
    icon: Stethoscope,
    description: "WebRTC & SIP readiness",
  },
];

const MOBILE_TAB_ITEMS: Array<{
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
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
    <ul className="space-y-1.5" role="list">
      {NAV_ITEMS.map((item) => {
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
              className={`group flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? "bg-blue-600/20 text-sky-300 border border-blue-500/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                  : "text-slate-300 border border-transparent hover:bg-slate-800/70 hover:text-slate-50"
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  active ? "text-sky-400" : "text-slate-400 group-hover:text-slate-200"
                }`}
                aria-hidden="true"
              />
              <span className="truncate">{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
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
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: "instant" as ScrollBehavior });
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
      cleanupScrollListener = () => scroller.removeEventListener("scroll", onScroll);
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
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--mw-bg)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-e lg:border-[var(--mw-border)] lg:bg-[var(--mw-surface)]">
        <div className="flex h-16 items-center border-b border-[var(--mw-border)] px-5">
          <Link href="/" className="rounded-lg focus-visible:outline-2">
            <MyWaveLogo />
          </Link>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-5">
          <NavLinksList pathname={pathname} />
        </nav>

        <div className="border-t border-[var(--mw-border)] p-4 space-y-3">
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Server-Side API Proxy</span>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900/90 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{signingOut ? "Signing out..." : "Sign out"}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-[var(--mw-border)] bg-[var(--mw-surface)]/95 px-4 backdrop-blur lg:hidden">
        <div className="flex items-center gap-3">
          <button
            ref={openBtnRef}
            type="button"
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
            aria-controls="mw-mobile-drawer"
            onClick={openDrawer}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 text-slate-200 hover:bg-slate-800"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Link href="/">
            <MyWaveLogo />
          </Link>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          disabled={signingOut}
          aria-label="Sign out"
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-3 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </header>

      {/* Mobile Native Dialog Drawer */}
      <dialog
        ref={drawerRef}
        id="mw-mobile-drawer"
        className="mw-drawer"
        aria-label="Navigation drawer"
        onClick={(e) => {
          if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
            closeDrawer();
          }
        }}
      >
        <div ref={scrollerRef} className="mw-drawer-scroller">
          <nav ref={sheetRef} className="mw-drawer-sheet">
            <div className="flex h-16 items-center justify-between border-b border-[var(--mw-border)] px-4">
              <MyWaveLogo />
              <button
                type="button"
                autoFocus
                onClick={closeDrawer}
                aria-label="Close navigation menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4">
              <NavLinksList pathname={pathname} onNavigate={() => closeDrawer()} />
            </div>
            <div className="border-t border-[var(--mw-border)] p-4">
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{signingOut ? "Signing out..." : "Sign out"}</span>
              </button>
            </div>
          </nav>
        </div>
      </dialog>

      {/* Main Content */}
      <main className="flex-1 min-w-0">
        <div className="mx-auto max-w-7xl px-3.5 pt-4 pb-[calc(5.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 lg:px-8 lg:py-8">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation Dock */}
      <nav
        aria-label="Quick mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--mw-border)] bg-[var(--mw-surface)]/95 backdrop-blur pb-[env(safe-area-inset-bottom)] lg:hidden"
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
                  className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition-colors ${
                    active ? "text-sky-300" : "text-slate-400 hover:text-slate-100"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${active ? "text-sky-400" : "text-slate-400"}`}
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
