"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  CreditCard,
  History,
  Landmark,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Wallet,
  X,
} from "lucide-react";
import type {
  SpoofWaveBillingCapability,
  WalletPaymentMethodId,
  WalletPaymentMethodOption,
  WalletTransactionRecord,
  WalletTransactionStatus,
} from "@/lib/spoofwave/billing";
import { StatusBadge } from "./StatusBadge";
import { useToast } from "./ToastProvider";
import { Button } from "./ui/Button";
import { EmptyState } from "./ui/EmptyState";
import { GlassCard } from "./ui/GlassCard";

interface WalletAccountBalance {
  balance: string;
  currency: "USD";
  planId: number | null;
  planName: string | null;
  fetchedAt?: string;
}

interface BillingTopUpApiPayload {
  success: boolean;
  supported?: boolean;
  integrationRequired?: boolean;
  duplicate?: boolean;
  status?: WalletTransactionStatus;
  statusLabel?: string;
  error?: string;
  message?: string;
  capability?: SpoofWaveBillingCapability;
  paymentMethods?: WalletPaymentMethodOption[];
  accountBalance?: WalletAccountBalance | null;
  providerConfigured?: boolean;
  providerError?: string | null;
  transaction?: WalletTransactionRecord;
  transactions?: WalletTransactionRecord[];
}

interface BillingTopUpCardProps {
  id?: string;
  balance?: string | null;
  currency?: string;
  planName?: string | null;
  providerError?: string | null;
  syncing?: boolean;
  onSyncBalance?: () => void | Promise<void>;
  onBalanceUpdated?: (balance: WalletAccountBalance | null) => void;
}

const PRESET_AMOUNTS = ["10.00", "25.00", "50.00", "100.00"];

function generateClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `mw-topup-${crypto.randomUUID().replace(/[^a-zA-Z0-9-]/g, "")}`;
  }
  return `mw-topup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function validateAmountClient(raw: string): {
  valid: boolean;
  formatted?: string;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: "Enter a USD amount between $5.00 and $1,000.00." };
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return {
      valid: false,
      error: "Enter digits with at most 2 decimal places (for example 25.00).",
    };
  }
  const value = Number.parseFloat(trimmed);
  if (!Number.isFinite(value) || value < 5 || value > 1000) {
    return {
      valid: false,
      error: "Top-up amount must be between $5.00 and $1,000.00 USD.",
    };
  }
  return { valid: true, formatted: value.toFixed(2) };
}

function renderMethodIcon(id: WalletPaymentMethodId) {
  switch (id) {
    case "crypto_deposit":
      return Coins;
    case "card_checkout":
      return CreditCard;
    default:
      return Landmark;
  }
}

function renderTransactionStatusBadge(
  status: WalletTransactionStatus,
  statusLabel?: string
) {
  switch (status) {
    case "successful":
      return <StatusBadge variant="success" label={statusLabel || "Successful"} />;
    case "pending":
      return (
        <StatusBadge
          variant="warning"
          pulse
          label={
            statusLabel
              ? `Pending · ${statusLabel}`
              : "Pending · Payment Integration Required"
          }
        />
      );
    default:
      return <StatusBadge variant="danger" label={statusLabel || "Failed"} />;
  }
}

/**
 * In-dashboard SpoofWave Wallet, Top-Up Modal & Transaction History workspace.
 * Keeps all interactions strictly inside MyWave without redirecting to spoofwave.com.
 */
export function BillingTopUpCard({
  id = "billing-topup",
  balance: parentBalance = null,
  currency = "USD",
  planName: parentPlanName = null,
  providerError: parentProviderError = null,
  syncing: parentSyncing = false,
  onSyncBalance,
  onBalanceUpdated,
}: BillingTopUpCardProps) {
  const { pushToast } = useToast();

  const headingId = useId();
  const modalTitleId = useId();
  const amountInputId = useId();
  const amountHintId = useId();
  const amountErrorId = useId();
  const historyCaptionId = useId();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const onBalanceUpdatedRef = useRef(onBalanceUpdated);
  useEffect(() => {
    onBalanceUpdatedRef.current = onBalanceUpdated;
  }, [onBalanceUpdated]);

  const [capability, setCapability] = useState<SpoofWaveBillingCapability | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<WalletPaymentMethodOption[]>([]);
  const [liveBalance, setLiveBalance] = useState<WalletAccountBalance | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [transactions, setTransactions] = useState<WalletTransactionRecord[]>([]);
  const [syncingWallet, setSyncingWallet] = useState(false);

  // Modal & Top-Up form state
  const [modalOpen, setModalOpen] = useState(false);
  const [amountInput, setAmountInput] = useState("25.00");
  const [amountTouched, setAmountTouched] = useState(false);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [selectedMethod, setSelectedMethod] =
    useState<WalletPaymentMethodId>("crypto_deposit");
  const [idempotencyKey, setIdempotencyKey] = useState<string>("");
  const [attemptStatus, setAttemptStatus] = useState<
    "idle" | "submitting" | WalletTransactionStatus
  >("idle");
  const [attemptMessage, setAttemptMessage] = useState<string | null>(null);
  const [latestTx, setLatestTx] = useState<WalletTransactionRecord | null>(null);

  const fetchWalletPayload = useCallback(async (forceRefresh = false) => {
    const res = await fetch(
      `/api/billing/topup${forceRefresh ? "?refresh=1" : ""}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    return (await res.json()) as BillingTopUpApiPayload;
  }, []);

  const applyWalletPayload = useCallback((json: BillingTopUpApiPayload) => {
    if (json.capability) setCapability(json.capability);
    if (json.paymentMethods) setPaymentMethods(json.paymentMethods);
    if (json.accountBalance !== undefined) {
      setLiveBalance(json.accountBalance);
      onBalanceUpdatedRef.current?.(json.accountBalance);
    }
    setWalletError(json.providerError ?? null);
    if (json.transactions) setTransactions(json.transactions);
  }, []);

  useEffect(() => {
    let active = true;
    fetchWalletPayload(false)
      .then((json) => {
        if (active && json) applyWalletPayload(json);
      })
      .catch(() => {
        // Ignore transient initial background load error
      });

    const syncClientInit = () => {
      if (!active) return;
      setIdempotencyKey((prev) => prev || generateClientIdempotencyKey());
      if (window.location.hash === "#topup-modal") {
        setModalOpen(true);
      }
    };
    const rafId = window.requestAnimationFrame(syncClientInit);
    const onHashChange = () => {
      if (active && window.location.hash === "#topup-modal") {
        setModalOpen(true);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [fetchWalletPayload, applyWalletPayload]);

  // Native <dialog> synchronization (Modern Web Guidance Dialog Rule 1)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (modalOpen && !dialog.open) {
      dialog.showModal();
    } else if (!modalOpen && dialog.open) {
      dialog.close();
      dialog.returnValue = "";
    }
  }, [modalOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const clearHashIfNeeded = () => {
      if (typeof window !== "undefined" && window.location.hash === "#topup-modal") {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`
        );
      }
    };

    const handleClose = () => {
      dialog.returnValue = "";
      clearHashIfNeeded();
      if (modalOpen) setModalOpen(false);
    };

    const handleCancel = (e: Event) => {
      if (attemptStatus === "submitting") {
        e.preventDefault();
        return;
      }
      clearHashIfNeeded();
      setModalOpen(false);
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("cancel", handleCancel);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("cancel", handleCancel);
    };
  }, [modalOpen, attemptStatus]);

  const effectiveBalance = liveBalance?.balance ?? parentBalance ?? null;
  const effectivePlan = liveBalance?.planName ?? parentPlanName ?? null;
  const effectiveError = walletError ?? parentProviderError ?? null;
  const numericBalance =
    effectiveBalance !== null ? Number.parseFloat(effectiveBalance) : null;
  const isFunded =
    numericBalance !== null && Number.isFinite(numericBalance) && numericBalance > 0;
  const formattedBalance =
    numericBalance !== null && Number.isFinite(numericBalance)
      ? numericBalance.toFixed(4)
      : null;

  const isSyncing = Boolean(syncingWallet || parentSyncing);

  const openTopUpModal = () => {
    setAmountError(null);
    setAmountTouched(false);
    setAttemptStatus("idle");
    setAttemptMessage(null);
    setLatestTx(null);
    setIdempotencyKey(generateClientIdempotencyKey());
    setModalOpen(true);
  };

  const closeTopUpModal = () => {
    if (attemptStatus === "submitting") return;
    setModalOpen(false);
    if (typeof window !== "undefined" && window.location.hash === "#topup-modal") {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`
      );
    }
  };

  const handleManualSync = async () => {
    setSyncingWallet(true);
    try {
      const [json] = await Promise.all([
        fetchWalletPayload(true),
        onSyncBalance ? Promise.resolve(onSyncBalance()) : Promise.resolve(),
      ]);
      if (json) applyWalletPayload(json);
    } finally {
      setSyncingWallet(false);
    }
  };

  const handleTopUpSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (attemptStatus === "submitting") return;

    const amountCheck = validateAmountClient(amountInput);
    if (!amountCheck.valid || !amountCheck.formatted) {
      setAmountTouched(true);
      setAmountError(amountCheck.error ?? "Invalid top-up amount.");
      amountInputRef.current?.focus();
      return;
    }

    const requestKey = idempotencyKey || generateClientIdempotencyKey();
    if (!idempotencyKey) {
      setIdempotencyKey(requestKey);
    }

    setAmountError(null);
    setAttemptStatus("submitting");
    setAttemptMessage(
      "Checking SpoofWave top-up API integration and submitting server request..."
    );

    try {
      const res = await fetch("/api/billing/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountUsd: amountCheck.formatted,
          paymentMethod: selectedMethod,
          idempotencyKey: requestKey,
        }),
      });

      const json = (await res.json()) as BillingTopUpApiPayload;

      if (json.capability) setCapability(json.capability);
      if (json.transactions) setTransactions(json.transactions);
      if (json.accountBalance !== undefined) {
        setLiveBalance(json.accountBalance);
        onBalanceUpdatedRef.current?.(json.accountBalance);
      }

      if (res.ok && json.success && json.transaction?.status === "successful") {
        setLatestTx(json.transaction);
        setAttemptStatus("successful");
        setAttemptMessage(
          json.message ?? `Added $${json.transaction.amountUsd} USD to SpoofWave wallet.`
        );
        setIdempotencyKey(generateClientIdempotencyKey());
        pushToast({
          tone: "success",
          title: "Wallet top-up confirmed",
          detail: `$${json.transaction.amountUsd} USD confirmed (Ref: ${json.transaction.reference}).`,
        });
        return;
      }

      if (
        res.ok &&
        json.success &&
        (json.transaction?.status === "pending" || json.integrationRequired)
      ) {
        const pendingTx = json.transaction ?? null;
        setLatestTx(pendingTx);
        setAttemptStatus("pending");
        setAttemptMessage(
          json.message ??
            "Payment Integration Required — requested top-up is kept pending. No money has been deposited."
        );
        // Issue a fresh key for the next explicit user attempt so duplicate clicks cannot replay.
        setIdempotencyKey(generateClientIdempotencyKey());
        pushToast({
          tone: "info",
          title: pendingTx?.statusLabel ?? json.statusLabel ?? "Payment Integration Required",
          detail: pendingTx
            ? `$${pendingTx.amountUsd} USD request kept pending (Ref: ${pendingTx.reference}). No funds deposited.`
            : "SpoofWave payment integration is required before deposits can settle.",
        });
        return;
      }

      const failedTx = json.transaction ?? null;
      setLatestTx(failedTx);
      setAttemptStatus("failed");
      setAttemptMessage(
        json.message ??
          "Top-up request could not be queued. Wallet balance was not modified."
      );
      setIdempotencyKey(generateClientIdempotencyKey());
      pushToast({
        tone: "error",
        title: "Top-up request failed",
        detail:
          failedTx?.statusReason ??
          json.message ??
          "SpoofWave top-up request rejected by server validation.",
      });
    } catch {
      setAttemptStatus("failed");
      setAttemptMessage(
        "Network error while verifying top-up with MyWave server. Wallet balance was not modified."
      );
      pushToast({
        tone: "error",
        title: "Top-up request failed",
        detail: "Could not reach /api/billing/topup.",
      });
    }
  };

  const amountPreviewCheck = validateAmountClient(amountInput);
  const buttonAmountLabel = amountPreviewCheck.valid
    ? `$${amountPreviewCheck.formatted}`
    : "";

  return (
    <div id={id} className="space-y-6 min-w-0">
      <GlassCard
        as="section"
        elevation="hero"
        padding="default"
        aria-labelledby={headingId}
        className="space-y-6"
      >
        {/* Wallet Header + Top Up CTA */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2 min-w-0">
            <p className="mw-type-label">In-Dashboard SpoofWave Wallet</p>
            <div className="flex flex-wrap items-center gap-3">
              <h2 id={headingId} className="mw-type-section">
                Wallet Balance &amp; Direct Top-Up
              </h2>
              {formattedBalance !== null ? (
                <StatusBadge
                  variant={isFunded ? "success" : "warning"}
                  pulse={isFunded}
                  label={
                    isFunded
                      ? `Funded · $${formattedBalance} ${currency}`
                      : `$${formattedBalance} ${currency} · Top up needed for PSTN`
                  }
                />
              ) : (
                <StatusBadge variant="neutral" label="API Key Required" />
              )}
            </div>
            <p className="mw-type-supporting-sm">
              Current SpoofWave USD wallet:{" "}
              <span className="font-mono font-semibold text-[var(--mw-text)] tabular-nums">
                {formattedBalance !== null ? `$${formattedBalance} ${currency}` : "—"}
              </span>{" "}
              {effectivePlan ? `· Plan: ${effectivePlan}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="primary"
              size="lg"
              onClick={openTopUpModal}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Top Up</span>
            </Button>

            <Button
              variant="secondary"
              size="md"
              onClick={() => void handleManualSync()}
              disabled={isSyncing}
            >
              <RefreshCw
                className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{isSyncing ? "Refreshing..." : "Refresh Balance"}</span>
            </Button>
          </div>
        </div>

        {/* Honest Provider API Capability Notice (Stays Inside MyWave — No External Redirects) */}
        <div className="mw-glass-well rounded-xl border border-[var(--mw-badge-warning-border)] bg-[var(--mw-badge-warning-bg)] p-4 space-y-3">
          <div className="flex items-start gap-3">
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--mw-warning-icon)]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[var(--mw-text)]">
                  Direct Top-Up Status: Payment Integration Required
                </p>
                <StatusBadge
                  variant={capability?.topupApiSupported ? "success" : "warning"}
                  label={
                    capability?.topupApiSupported
                      ? "Official Top-Up API Ready"
                      : "Payment Integration Required"
                  }
                />
              </div>
              <p className="leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                {capability?.summary ??
                  "Payment Integration Required: SpoofWave currently exposes read-only USD balance retrieval via POST /api/call without a wallet deposit, hosted checkout embed, or payment confirmation API. Requested top-ups remain pending and no funds are deposited."}
              </p>
              {capability?.missingSpecs && capability.missingSpecs.length > 0 && (
                <ul className="space-y-1 pt-1 text-[11px] text-[var(--mw-text-secondary)]">
                  {capability.missingSpecs.map((spec) => (
                    <li key={spec} className="flex items-start gap-2">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--mw-accent)]"
                        aria-hidden="true"
                      />
                      <span className="font-mono [overflow-wrap:anywhere]">{spec}</span>
                    </li>
                  ))}
                </ul>
              )}
              {effectiveError && (
                <p className="text-[var(--mw-danger-ink)] font-medium">
                  Live provider note: {effectiveError}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Supported / Documented Payment Methods Status Strip */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {paymentMethods.map((method) => {
            const Icon = renderMethodIcon(method.id);
            return (
              <div
                key={method.id}
                className="mw-glass-well rounded-xl border p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon
                      className="h-4 w-4 shrink-0 text-[var(--mw-brand-ink)]"
                      aria-hidden="true"
                    />
                    <span className="text-xs font-semibold text-[var(--mw-text)]">
                      {method.label}
                    </span>
                  </div>
                  <StatusBadge
                    variant={method.apiSupported ? "success" : "warning"}
                    label={method.apiSupported ? "Available" : "Payment Integration Required"}
                  />
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--mw-text-secondary)]">
                  {method.requirementNote}
                </p>
              </div>
            );
          })}
        </div>
      </GlassCard>

      {/* Wallet Top-Up Transaction History */}
      <GlassCard elevation="elevated" padding="default" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-[var(--mw-brand-ink)]" aria-hidden="true" />
            <h3 id={historyCaptionId} className="mw-type-card-title">
              Wallet Top-Up Transaction History ({transactions.length})
            </h3>
          </div>
          <span className="text-xs text-[var(--mw-text-secondary)]">
            Verified server records only · Pending requests never inflate balance
          </span>
        </div>

        {transactions.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No top-up transactions recorded yet"
            description="When you initiate an in-dashboard top-up request, each real attempt is logged here with date, USD amount, payment reference, and server-verified status."
            action={
              <Button variant="primary" size="sm" onClick={openTopUpModal}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Open Top-Up Modal</span>
              </Button>
            }
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={historyCaptionId}
            className="table-wrapper"
          >
            <table className="mw-table mw-table-stackable">
              <caption className="visually-hidden">
                SpoofWave wallet top-up transaction history
              </caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Method</th>
                  <th scope="col">Payment Reference</th>
                  <th scope="col">Status</th>
                  <th scope="col">Verification Detail</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td data-label="Date" className="font-mono text-xs text-[var(--mw-text-secondary)]">
                      {new Date(tx.createdAt).toLocaleString()}
                    </td>
                    <td data-label="Amount" className="font-mono font-semibold text-[var(--mw-text)] tabular-nums">
                      ${tx.amountUsd} {tx.currency}
                    </td>
                    <td data-label="Method" className="text-xs text-[var(--mw-text)]">
                      {tx.methodLabel}
                    </td>
                    <td data-label="Payment Reference" className="font-mono text-xs text-[var(--mw-brand-ink)]">
                      {tx.reference}
                    </td>
                    <td data-label="Status">
                      {renderTransactionStatusBadge(tx.status, tx.statusLabel)}
                    </td>
                    <td
                      data-label="Verification Detail"
                      className="text-xs text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]"
                    >
                      {tx.statusReason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Native <dialog> In-Dashboard Top-Up Modal */}
      <dialog
        ref={dialogRef}
        aria-labelledby={modalTitleId}
        className="mw-modal"
      >
        <form onSubmit={handleTopUpSubmit} noValidate className="p-6 space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)] text-[var(--mw-brand-ink)]">
                <Wallet className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 id={modalTitleId} className="mw-type-card-title text-lg">
                  Top Up SpoofWave Wallet
                </h1>
                <p className="mw-type-supporting-sm mt-1">
                  In-dashboard server-verified funding workflow (no external portal redirect).
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={attemptStatus === "submitting"}
              onClick={closeTopUpModal}
              aria-label="Close top-up modal"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--mw-text-secondary)] hover:bg-[var(--mw-control-hover)] hover:text-[var(--mw-text)] disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Current Live Balance Display */}
          <div className="mw-glass-well rounded-xl border p-4 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--mw-text-secondary)]">
              Current SpoofWave Wallet Balance
            </span>
            <span className="font-mono text-base font-bold text-[var(--mw-success-ink)] tabular-nums">
              {formattedBalance !== null ? `$${formattedBalance} ${currency}` : "—"}
            </span>
          </div>

          {/* Custom USD Amount Field (blur + submit validation, clean input hint) */}
          <div className="space-y-2">
            <label
              htmlFor={amountInputId}
              className="block text-xs font-medium text-[var(--mw-text)]"
            >
              Top-Up Amount (USD){" "}
              <span aria-hidden="true" className="text-[var(--mw-brand-ink)]">
                *
              </span>
            </label>
            <p id={amountHintId} className="text-[11px] text-[var(--mw-text-secondary)]">
              Enter a custom USD amount between $5.00 and $1,000.00 (up to 2 decimal places).
            </p>
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center font-mono text-sm font-semibold text-[var(--mw-text-secondary)]"
              >
                $
              </span>
              <input
                ref={amountInputRef}
                id={amountInputId}
                name="amountUsd"
                type="text"
                inputMode="decimal"
                autoFocus
                required
                disabled={attemptStatus === "submitting"}
                value={amountInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setAmountInput(val);
                  if (amountError) {
                    const recheck = validateAmountClient(val);
                    if (recheck.valid) setAmountError(null);
                  }
                }}
                onBlur={() => {
                  setAmountTouched(true);
                  const check = validateAmountClient(amountInput);
                  setAmountError(check.valid ? null : check.error ?? null);
                }}
                aria-invalid={amountError ? "true" : "false"}
                aria-describedby={
                  amountError ? `${amountHintId} ${amountErrorId}` : amountHintId
                }
                placeholder="25.00"
                className={`mw-input w-full pl-8 pr-14 font-mono tabular-nums ${
                  amountError && amountTouched ? "user-invalid-fallback" : ""
                }`}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center font-mono text-xs text-[var(--mw-text-secondary)]"
              >
                USD
              </span>
            </div>
            {amountError && (
              <p
                id={amountErrorId}
                role="alert"
                className="flex items-center gap-1.5 text-xs text-[var(--mw-danger-ink)]"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--mw-danger-icon)]" aria-hidden="true" />
                <span>{amountError}</span>
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {PRESET_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={attemptStatus === "submitting"}
                  onClick={() => {
                    setAmountInput(preset);
                    setAmountError(null);
                  }}
                  className={`rounded-full border px-3 py-1 font-mono text-xs font-medium transition-colors ${
                    amountInput.trim() === preset
                      ? "border-[#8B5CF6] bg-[#7B52F6] text-[#F5F3FF]"
                      : "border-[var(--mw-border)] bg-[var(--mw-surface-secondary)] text-[var(--mw-text-secondary)] hover:border-[#A78BFA]/45 hover:text-[var(--mw-text)]"
                  }`}
                >
                  ${preset}
                </button>
              ))}
            </div>
          </div>

          {/* Payment Method Radio Cards (Semantic fieldset + legend) */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-[var(--mw-text)]">
              SpoofWave Payment Methods
            </legend>
            <div className="space-y-2">
              {paymentMethods.map((method) => {
                const Icon = renderMethodIcon(method.id);
                const radioId = `${id}-method-${method.id}`;
                return (
                  <label
                    key={method.id}
                    htmlFor={radioId}
                    className="mw-glass-well flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-colors hover:border-[#A78BFA]/40 has-[:checked]:border-[#A78BFA]/60 has-[:checked]:bg-[var(--mw-accent-soft)]"
                  >
                    <input
                      id={radioId}
                      type="radio"
                      name="paymentMethod"
                      value={method.id}
                      checked={selectedMethod === method.id}
                      disabled={attemptStatus === "submitting"}
                      onChange={() => setSelectedMethod(method.id)}
                      className="mt-1 h-4 w-4 accent-[#8B5CF6]"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--mw-text)]">
                          <Icon className="h-3.5 w-3.5 text-[var(--mw-brand-ink)]" aria-hidden="true" />
                          <span>{method.label}</span>
                        </span>
                        <StatusBadge
                          variant={method.apiSupported ? "success" : "warning"}
                          label={method.apiSupported ? "Ready" : "Integration Required"}
                        />
                      </div>
                      <p className="text-[11px] leading-relaxed text-[var(--mw-text-secondary)]">
                        {method.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* Submitting / Pending / Successful / Failed Payment Status Banner */}
          {attemptStatus !== "idle" && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl border p-4 text-xs space-y-2 ${
                attemptStatus === "successful"
                  ? "border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] text-[var(--mw-success-ink)]"
                  : attemptStatus === "failed"
                    ? "border-[var(--mw-badge-danger-border)] bg-[var(--mw-badge-danger-bg)] text-[var(--mw-danger-ink)]"
                    : attemptStatus === "pending"
                      ? "border-[var(--mw-badge-warning-border)] bg-[var(--mw-badge-warning-bg)] text-[var(--mw-warning-ink)]"
                      : "border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)] text-[var(--mw-brand-ink)]"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {attemptStatus === "successful" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mw-success-ink)]" aria-hidden="true" />
                ) : attemptStatus === "failed" ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mw-danger-icon)]" aria-hidden="true" />
                ) : attemptStatus === "pending" ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mw-warning-icon)]" aria-hidden="true" />
                ) : (
                  <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--mw-brand-ink)]" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold text-[var(--mw-text)]">
                    Status:{" "}
                    {attemptStatus === "submitting"
                      ? "Checking Provider Payment API"
                      : attemptStatus === "pending"
                        ? "Pending — Payment Integration Required"
                        : attemptStatus === "successful"
                          ? "Payment Confirmed"
                          : "Top-Up Request Failed"}
                  </p>
                  {attemptMessage && (
                    <p className="leading-relaxed [overflow-wrap:anywhere]">
                      {attemptMessage}
                    </p>
                  )}
                  {latestTx && (
                    <p className="font-mono text-[11px] text-[var(--mw-text-secondary)]">
                      Ref: {latestTx.reference} · Amount: ${latestTx.amountUsd} USD
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Security Footer */}
          <div className="flex items-center gap-2 text-[11px] text-[var(--mw-text-secondary)]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--mw-success-ink)]" aria-hidden="true" />
            <span>
              Protected by idempotency key{" "}
              <code className="font-mono">
                {idempotencyKey ? `${idempotencyKey.slice(0, 18)}…` : "initializing…"}
              </code>{" "}
              · Never stores card details or fakes credits.
            </span>
          </div>

          <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--mw-border)] pt-4">
            <Button
              variant="secondary"
              size="md"
              disabled={attemptStatus === "submitting"}
              onClick={closeTopUpModal}
            >
              Close
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={attemptStatus === "submitting"}
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              <span>
                {attemptStatus === "submitting"
                  ? "Submitting..."
                  : buttonAmountLabel
                    ? `Submit ${buttonAmountLabel} Top-Up`
                    : "Submit Top-Up"}
              </span>
            </Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
