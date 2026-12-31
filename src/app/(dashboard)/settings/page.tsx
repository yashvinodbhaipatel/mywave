"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  DatabaseZap,
  Lock,
  LogOut,
  Mic,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { ThemeSelector } from "@/components/ThemeToggle";
import { useToast } from "@/components/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { SkeletonRows } from "@/components/ui/Skeleton";
import { Toggletip } from "@/components/ui/Toggletip";
import type { CallerIdInventoryItem } from "@/lib/caller-id-policy";
import type { SafeAccountOverview, SpoofWavePlan } from "@/lib/spoofwave/types";
import type { WebRtcDiagnosticsReport } from "@/lib/webrtc/gateway-adapter";
import {
  inspectMicrophonePermissionState,
  requestAndVerifyMicrophone,
} from "@/lib/webrtc/sip-browser";

interface HealthConfigPayload {
  config?: {
    readyForAuth: boolean;
    readyForProvider: boolean;
    ownerPasswordConfigured: boolean;
    sessionSecretConfigured: boolean;
    sessionSecretStrong: boolean;
    spoofwaveApiKeyConfigured: boolean;
  };
}

export default function SettingsPage() {
  const router = useRouter();
  const { pushToast } = useToast();

  const planSelectId = useId();
  const labelInputId = useId();
  const labelErrorId = useId();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [account, setAccount] = useState<SafeAccountOverview | null>(null);
  const [plans, setPlans] = useState<SpoofWavePlan[]>([]);
  const [inventory, setInventory] = useState<CallerIdInventoryItem[]>([]);
  const [storageNote, setStorageNote] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<WebRtcDiagnosticsReport | null>(null);
  const [healthConfig, setHealthConfig] =
    useState<HealthConfigPayload["config"] | null>(null);

  // Plan routing form state
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [confirmPlanOpen, setConfirmPlanOpen] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);

  // Caller ID label form state
  const [callerLabelDraft, setCallerLabelDraft] = useState("");
  const [callerLabelError, setCallerLabelError] = useState<string | null>(null);
  const [savingLabel, setSavingLabel] = useState(false);

  // Hardware & signout
  const [micStatus, setMicStatus] = useState<string>("unknown");
  const [micDetail, setMicDetail] = useState<string>("Not checked yet.");
  const [confirmSignOutOpen, setConfirmSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const fetchSettingsPayload = useCallback(
    async (forceRefresh = false) => {
      const qs = forceRefresh ? "?refresh=1" : "";
      const [sipRes, callerRes, diagRes, healthRes] = await Promise.all([
        fetch(`/api/sip-accounts${qs}`, { cache: "no-store" }),
        fetch(`/api/caller-ids${qs}`, { cache: "no-store" }),
        fetch(`/api/calling/diagnostics${qs}`, { cache: "no-store" }),
        fetch("/api/health", { cache: "no-store" }),
      ]);

      if (
        sipRes.status === 401 ||
        callerRes.status === 401 ||
        diagRes.status === 401
      ) {
        router.push("/login");
        return null;
      }

      const [sipJson, callerJson, diagJson, healthJson] = (await Promise.all([
        sipRes.json(),
        callerRes.json(),
        diagRes.json(),
        healthRes.json(),
      ])) as [
        {
          success?: boolean;
          account?: SafeAccountOverview;
          plans?: SpoofWavePlan[];
          message?: string;
        },
        {
          success?: boolean;
          inventory?: CallerIdInventoryItem[];
          storageInfo?: { persistenceNote?: string };
        },
        {
          success?: boolean;
          diagnostics?: WebRtcDiagnosticsReport;
        },
        HealthConfigPayload,
      ];

      return { sipJson, callerJson, diagJson, healthJson };
    },
    [router]
  );

  const applySettingsPayload = useCallback(
    (payload: NonNullable<Awaited<ReturnType<typeof fetchSettingsPayload>>>) => {
      const { sipJson, callerJson, diagJson, healthJson } = payload;
      if (sipJson.account) {
        setAccount(sipJson.account);
        setSelectedPlanId(
          sipJson.account.planId ? String(sipJson.account.planId) : ""
        );
      }
      if (sipJson.plans) {
        setPlans(sipJson.plans);
      }
      if (callerJson.inventory) {
        setInventory(callerJson.inventory);
        const activeCli =
          callerJson.inventory.find((entry) => entry.isDefault) ??
          callerJson.inventory.find((entry) => entry.providerAssigned) ??
          null;
        if (activeCli) {
          setCallerLabelDraft(activeCli.label);
        }
      }
      if (callerJson.storageInfo?.persistenceNote) {
        setStorageNote(callerJson.storageInfo.persistenceNote);
      }
      if (diagJson.diagnostics) {
        setDiagnostics(diagJson.diagnostics);
      }
      if (healthJson.config) {
        setHealthConfig(healthJson.config);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    fetchSettingsPayload(false)
      .then((payload) => {
        if (active && payload) applySettingsPayload(payload);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load settings."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    if (typeof window !== "undefined") {
      void inspectMicrophonePermissionState().then((mic) => {
        if (!active) return;
        setMicStatus(mic.status);
        setMicDetail(mic.detail);
      });
    }

    return () => {
      active = false;
    };
  }, [fetchSettingsPayload, applySettingsPayload]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const payload = await fetchSettingsPayload(true);
      if (payload) applySettingsPayload(payload);
      pushToast({
        tone: "success",
        title: "Settings synchronized",
        detail: "Live billing plan, gateway status, and Caller IDs refreshed.",
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not refresh settings.";
      setError(msg);
      pushToast({ tone: "error", title: "Sync failed", detail: msg });
    } finally {
      setRefreshing(false);
    }
  };

  const activeCallerItem =
    inventory.find((item) => item.isDefault) ??
    inventory.find((item) => item.providerAssigned) ??
    null;

  const planChanged =
    Boolean(selectedPlanId) &&
    selectedPlanId !== String(account?.planId ?? "");

  const labelChanged =
    Boolean(activeCallerItem) &&
    callerLabelDraft.trim() !== (activeCallerItem?.label ?? "");

  const handleSavePlan = async () => {
    const planNum = Number.parseInt(selectedPlanId, 10);
    if (!Number.isInteger(planNum) || planNum < 1) return;

    setSavingPlan(true);
    try {
      const res = await fetch("/api/sip-accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_id: planNum }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        account?: SafeAccountOverview;
      };
      if (!res.ok || !json.success || !json.account) {
        throw new Error(json.message ?? "Could not switch billing plan.");
      }

      setAccount(json.account);
      setSelectedPlanId(String(json.account.planId ?? planNum));
      setConfirmPlanOpen(false);
      pushToast({
        tone: "success",
        title: "Billing plan saved",
        detail: json.message ?? `Active plan set to ${json.account.planName}.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Plan update failed",
        detail: err instanceof Error ? err.message : "Provider rejected update.",
      });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSaveCallerLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCallerItem) return;

    const trimmed = callerLabelDraft.trim();
    if (trimmed.length < 2 || trimmed.length > 40) {
      setCallerLabelError("Display name must be between 2 and 40 characters.");
      return;
    }

    setCallerLabelError(null);
    setSavingLabel(true);
    try {
      const res = await fetch("/api/caller-ids", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "edit",
          id: activeCallerItem.id,
          number: activeCallerItem.formatted,
          label: trimmed,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        inventory?: CallerIdInventoryItem[];
      };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Could not update display name.");
      }
      if (json.inventory) {
        setInventory(json.inventory);
      }
      pushToast({
        tone: "success",
        title: "Caller ID label saved",
        detail: `${activeCallerItem.formatted} display name set to "${trimmed}".`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not save display name.";
      setCallerLabelError(msg);
      pushToast({ tone: "error", title: "Save failed", detail: msg });
    } finally {
      setSavingLabel(false);
    }
  };

  const handleTestMicrophone = async () => {
    setMicStatus("checking");
    const result = await requestAndVerifyMicrophone();
    const nextStatus = result.ok ? "granted" : result.status;
    const nextDetail = result.ok ? result.detail : result.error;
    setMicStatus(nextStatus);
    setMicDetail(nextDetail);
    pushToast({
      tone: result.ok ? "success" : "error",
      title: result.ok ? "Microphone ready" : "Microphone check issue",
      detail: nextDetail,
    });
  };

  const handleSignOutConfirm = async () => {
    setSigningOut(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) throw new Error("Sign-out failed.");
      router.push("/login");
      router.refresh();
    } catch {
      pushToast({
        tone: "error",
        title: "Sign out failed",
        detail: "Could not clear session cookie.",
      });
      setSigningOut(false);
      setConfirmSignOutOpen(false);
    }
  };

  return (
    <div className="space-y-8 min-w-0">
      <PageHeader
        breadcrumbs={[
          { label: "MyWave", href: "/" },
          { label: "System" },
          { label: "Settings" },
        ]}
        title="Workspace & Account Settings"
        subtitle="Configure active SpoofWave billing routing, display labels, audio hardware, and server proxy security."
        actions={
          <Button
            variant="secondary"
            size="md"
            onClick={() => void handleRefresh()}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{refreshing ? "Syncing..." : "Sync Settings"}</span>
          </Button>
        }
      />

      {error && (
        <ProviderNotice
          tone="warning"
          title="Could not load settings"
          description={error}
        />
      )}

      {loading ? (
        <SkeletonRows rows={4} />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Group 1: Billing Plan & Outbound Routing */}
          <GlassCard elevation="elevated" padding="default" className="space-y-6">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#A78BFA]/30 bg-[#8B5CF6]/14 text-[var(--mw-accent-bright)]">
                  <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="mw-type-card-title">
                    Billing Plan &amp; Call Routing
                  </h2>
                  <p className="mw-type-supporting-sm mt-1">
                    Controls outbound call rates and prefix lookup across your SpoofWave trunks.
                  </p>
                </div>
              </div>
              <Toggletip
                label="About billing plan switching"
                content="Updating your account billing plan writes to SpoofWave POST /api/call and affects call tariffs immediately across all owned SIP accounts."
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor={planSelectId}
                className="block text-xs font-medium text-[var(--mw-text-secondary)]"
              >
                Active SpoofWave Billing Plan (Current:{" "}
                <span className="font-semibold text-[var(--mw-accent-bright)]">
                  {account?.planName ?? "—"}
                </span>
                )
              </label>
              <select
                id={planSelectId}
                value={selectedPlanId}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                disabled={plans.length === 0}
                className="mw-select w-full"
              >
                {plans.length === 0 ? (
                  <option value="">No plans available</option>
                ) : (
                  plans.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      #{p.id} — {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--mw-border)] pt-4">
              <div className="flex flex-wrap items-center gap-3 mw-type-supporting-sm font-mono tabular-nums">
                <span>Balance: {account ? `$${account.balance} USD` : "—"}</span>
                <Link
                  href="/rates#topup-modal"
                  className="font-sans text-xs font-semibold text-[var(--mw-brand-ink)] underline underline-offset-2 hover:text-[var(--mw-text)]"
                >
                  Top up wallet
                </Link>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!planChanged || savingPlan}
                  onClick={() =>
                    setSelectedPlanId(account?.planId ? String(account.planId) : "")
                  }
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!planChanged || plans.length === 0}
                  onClick={() => setConfirmPlanOpen(true)}
                >
                  Save Plan
                </Button>
              </div>
            </div>
          </GlassCard>

          {/* Group 2: Default Caller ID Display Label */}
          <GlassCard elevation="elevated" padding="default" className="space-y-6">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)] text-[var(--mw-success-ink)]">
                  <BadgeCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="mw-type-card-title">
                    Default Caller ID Identity
                  </h2>
                  <p className="mw-type-supporting-sm mt-1">
                    Customize the dashboard display label for your active outbound CLI number.
                  </p>
                </div>
              </div>
              <ButtonLink href="/caller-ids" variant="ghost" size="xs">
                Manage Pool
              </ButtonLink>
            </div>

            {activeCallerItem ? (
              <form onSubmit={handleSaveCallerLabel} className="space-y-4">
                <div className="mw-glass-well rounded-xl border p-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-[var(--mw-accent-bright)]">
                    {activeCallerItem.formatted}
                  </span>
                  <StatusBadge
                    variant="success"
                    label="Assigned by SIP account"
                  />
                </div>

                <div>
                  <label
                    htmlFor={labelInputId}
                    className="block text-xs font-medium text-[var(--mw-text-secondary)]"
                  >
                    Display Label
                  </label>
                  <input
                    id={labelInputId}
                    type="text"
                    maxLength={40}
                    value={callerLabelDraft}
                    onChange={(e) => {
                      setCallerLabelDraft(e.target.value);
                      if (callerLabelError) setCallerLabelError(null);
                    }}
                    aria-invalid={callerLabelError ? "true" : "false"}
                    aria-describedby={callerLabelError ? labelErrorId : undefined}
                    placeholder="e.g. Primary Support Line"
                    className="mw-input mt-2 w-full"
                  />
                  {callerLabelError && (
                    <p
                      id={labelErrorId}
                      role="alert"
                      className="mt-2 text-xs text-[var(--mw-danger-ink)]"
                    >
                      {callerLabelError}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-[var(--mw-border)] pt-4">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!labelChanged || savingLabel}
                    onClick={() => {
                      setCallerLabelDraft(activeCallerItem.label);
                      setCallerLabelError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={!labelChanged || savingLabel}
                  >
                    {savingLabel ? "Saving..." : "Save Label"}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="mw-glass-well rounded-xl border p-4 space-y-4">
                <p className="mw-type-supporting-sm">
                  No active Caller ID is assigned on your SIP accounts yet. Open Caller IDs to assign an owned E.164 number.
                </p>
                <ButtonLink href="/caller-ids" variant="info" size="sm">
                  Open Caller ID Manager
                </ButtonLink>
              </div>
            )}
          </GlassCard>

          {/* Group 3: Security & Environment Posture */}
          <GlassCard elevation="elevated" padding="default" className="space-y-4">
            <div className="flex items-start gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--mw-border)] bg-[var(--mw-control-bg)] text-[var(--mw-brand-ink)]">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="mw-type-card-title">
                  Server-Side Security &amp; Gateway Posture
                </h2>
                <p className="mw-type-supporting-sm mt-1">
                  All provider credentials remain strictly server-side in Vercel environment variables.
                </p>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="mw-glass-well rounded-xl border p-4 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--mw-text-secondary)]">SpoofWave API Key Auth</span>
                <StatusBadge
                  variant={healthConfig?.spoofwaveApiKeyConfigured ? "success" : "warning"}
                  label={healthConfig?.spoofwaveApiKeyConfigured ? "Configured (Server)" : "Missing"}
                />
              </div>
              <div className="mw-glass-well rounded-xl border p-4 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--mw-text-secondary)]">Owner Auth &amp; Session HMAC</span>
                <StatusBadge
                  variant={healthConfig?.readyForAuth ? "success" : "warning"}
                  label={healthConfig?.readyForAuth ? "Hardened" : "Incomplete"}
                />
              </div>
              <div className="mw-glass-well rounded-xl border p-4 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[var(--mw-text-secondary)]">Hosted WebRTC Gateway</span>
                <StatusBadge
                  variant={diagnostics?.readyForCalls ? "success" : "info"}
                  label={diagnostics?.gatewayLabel ?? "Siperb Proxy"}
                />
              </div>
              <div className="mw-glass-well rounded-xl border p-4 space-y-1">
                <div className="flex items-center gap-2 font-medium text-[var(--mw-text)]">
                  <DatabaseZap className="h-4 w-4 text-[var(--mw-accent-bright)] shrink-0" aria-hidden="true" />
                  <span>V1 Cookie Persistence Model</span>
                </div>
                <p className="text-[var(--mw-text-secondary)] leading-relaxed [overflow-wrap:anywhere]">
                  {storageNote ??
                    "MyWave runs without a database in V1. Custom Caller ID labels and signed sessions live inside HMAC-SHA256 HTTP-only cookies."}
                </p>
              </div>

              <div className="mw-glass-well rounded-xl border p-4">
                <ThemeSelector />
              </div>
            </div>
          </GlassCard>

          {/* Group 4: Audio Hardware & Workspace Session */}
          <GlassCard elevation="elevated" padding="default" className="space-y-6">
            <div className="flex items-start gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#A78BFA]/30 bg-[#8B5CF6]/14 text-[var(--mw-accent-bright)]">
                <Server className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="mw-type-card-title">
                  Audio Device &amp; Active Session
                </h2>
                <p className="mw-type-supporting-sm mt-1">
                  Verify browser microphone permissions for WebRTC calling or end this authenticated session.
                </p>
              </div>
            </div>

            <div className="mw-glass-well rounded-xl border p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--mw-text)]">
                  Microphone Status
                </span>
                <StatusBadge
                  variant={
                    micStatus === "granted"
                      ? "success"
                      : micStatus === "denied" || micStatus === "insecure_context"
                        ? "danger"
                        : "warning"
                  }
                  label={micStatus.toUpperCase()}
                />
              </div>
              <p className="mw-type-supporting-sm [overflow-wrap:anywhere]">
                {micDetail}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="info"
                  size="sm"
                  onClick={() => void handleTestMicrophone()}
                  disabled={micStatus === "checking"}
                >
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>Test Microphone</span>
                </Button>
                <ButtonLink href="/diagnostics" variant="ghost" size="sm">
                  Full WebRTC Probe
                </ButtonLink>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--mw-border)] pt-4">
              <div className="flex items-center gap-2 text-xs text-[var(--mw-text-secondary)]">
                <ShieldCheck className="h-4 w-4 text-[var(--mw-success-ink)] shrink-0" aria-hidden="true" />
                <span>Signed HTTP-Only owner session</span>
              </div>
              <Button
                variant="danger"
                size="sm"
                onClick={() => setConfirmSignOutOpen(true)}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Sign Out</span>
              </Button>
            </div>
          </GlassCard>
        </div>
      )}

      <ConfirmDialog
        open={confirmPlanOpen}
        title="Confirm Billing Plan Switch"
        description={`Switch your SpoofWave account billing plan to #${selectedPlanId} (${plans.find((p) => String(p.id) === selectedPlanId)?.name ?? "Selected Plan"})?`}
        confirmLabel={savingPlan ? "Updating..." : "Confirm Switch"}
        busy={savingPlan}
        onConfirm={handleSavePlan}
        onCancel={() => setConfirmPlanOpen(false)}
      />

      <ConfirmDialog
        open={confirmSignOutOpen}
        title="Sign Out of MyWave"
        description="Your signed HTTP-only authentication session cookie will be cleared."
        confirmLabel="Sign Out"
        tone="warning"
        busy={signingOut}
        onConfirm={handleSignOutConfirm}
        onCancel={() => setConfirmSignOutOpen(false)}
      />
    </div>
  );
}
