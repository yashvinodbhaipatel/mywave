"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "success" | "error" | "info";

export interface ToastMessage {
  id: string;
  tone: ToastTone;
  title: string;
  detail?: string;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastMessage, "id">) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const lastAnnouncedRef = useRef("");

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastMessage, "id">) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);

      let spoken = toast.detail ? `${toast.title}. ${toast.detail}` : toast.title;
      if (spoken === lastAnnouncedRef.current) {
        spoken += "\u00A0";
      }
      lastAnnouncedRef.current = spoken;
      setLiveAnnouncement(spoken);

      setTimeout(() => {
        dismiss(id);
      }, 5500);
    },
    [dismiss]
  );

  return (
    <ToastContext value={{ pushToast }}>
      {children}
      <p className="visually-hidden">Notifications live announcements</p>
      <div aria-live="polite" className="visually-hidden">
        {liveAnnouncement}
      </div>
      <div
        role="region"
        aria-label="Notifications"
        className="mw-toast-stack"
      >
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext>
  );
}

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if ("showPopover" in el && typeof el.showPopover === "function") {
      try {
        el.showPopover();
      } catch {
        // Fallback when already open or unsupported
      }
    }
  }, []);

  const Icon =
    toast.tone === "success"
      ? CheckCircle2
      : toast.tone === "error"
        ? AlertCircle
        : Info;

  const iconClass =
    toast.tone === "success"
      ? "text-[var(--mw-success-ink)]"
      : toast.tone === "error"
        ? "text-[var(--mw-danger-icon)]"
        : "text-[var(--mw-brand-ink)]";

  return (
    <div
      ref={ref}
      popover="manual"
      className="mw-toast mw-toast-card flex items-start gap-3"
    >
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconClass}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[var(--mw-text)]">{toast.title}</p>
        {toast.detail && (
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--mw-text-secondary)]">{toast.detail}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label={`Dismiss ${toast.title}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--mw-text-secondary)] hover:bg-[var(--mw-control-hover)] hover:text-[var(--mw-text)]"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
