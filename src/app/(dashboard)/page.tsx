"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  Coins,
  History,
  PhoneCall,
  RefreshCw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import type {
  ProviderCapabilityItem,
  SafeAccountOverview,
} from "@/lib/spoofwave/types";

interface OverviewResponse {
  success: boolean;
  providerConfigured: boolean;
  providerConnected: boolean;
  providerError: string | null;
  providerErrorCode?: string;
  retryAfterSeconds?: number | null;
  account: SafeAccountOverview | null;
  authorizedCallerIdsCount: number;
  activeCallerId?: {
    id: string;
    digits: string;
    formatted: string;
    label: string;
    verificationStatus: string;
    providerAssigned: boolean;
    providerPermitted: boolean;
    sipAccountId: number | null;
    sipUsername: string | null;
  } | null;
  throttle: {
    minIntervalMs: number;
    inCooldown: boolean;
    cooldownRemainingSeconds: number;
    lastRequestAt: string | null;
    lastSuccessAt: string | null;
    lastLatencyMs: number | null;
    lastStatusCode: number | null;
    lastError: string | null;
    totalRequests: number;
  };
  capabilities: ProviderCapabilityItem[];
  callStats: {
    cdrSupported: boolean;
    totalCalls: number | null;
    totalDurationSeconds: number | null;
    note: string;
  };
}

export default function OverviewPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchOverviewData = useCallback(
    async (forceRefresh = false) => {
      const res = await fetch(
        `/api/overview${forceRefresh ? "?refresh=1" : ""}`,
        { cache: "no-store" }
      );
      if (res.status === 401) {
        router.push("/login");
        return null;
      }
      const json = (await res.json()) as OverviewResponse & { message?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Failed to load dashboard overview.");
      }
      return json;
    },
    [router]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const json = await fetchOverviewData(true);
      if (!json) return;
      setData(json);
      pushToast({
        tone: "success",
        title: "Overview refreshed",
        detail: json.providerConnected
          ? "Live SpoofWave account data synchronized."
          : "Provider status checked.",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load overview.";
      setError(msg);
      pushToast({ tone: "error", title: "Refresh failed", detail: msg });
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchOverviewData(false)
      .then((json) => {
        if (active && json) setData(json);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load overview.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchOverviewData]);

  const sipCount = data?.account?.sipAccounts.length ?? 0;
  const activeSipCount =
    data?.account?.sipAccounts.filter((acc) => acc.status === 1).length ?? 0;
  const dynamicCount =
    data?.account?.sipAccounts.filter((acc) => acc.mode === "dynamic").length ?? 0;
  const staticCount =
    data?.account?.sipAccounts.filter((acc) => acc.mode === "static_ip").length ?? 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            Operations Overview
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Real-time SpoofWave SIP account telemetry, balance, and provider API status.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing || loading}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{refreshing ? "Refreshing..." : "Refresh Live Data"}</span>
        </button>
      </div>

      <p role="status" className="visually-hidden">
        {loading ? "Loading MyWave overview metrics." : ""}
      </p>

      {error && (
        <ProviderNotice
          tone="warning"
          title="Unable to fetch overview"
          description={error}
        />
      )}

      {!loading && data && !data.providerConfigured && (
        <ProviderNotice
          tone="warning"
          title="SpoofWave API Key Not Configured"
          description={
            data.providerError ??
            "Configure SPOOFWAVE_API_KEY in your server environment to load live balance and SIP accounts."
          }
          details={[
            "1. Create a scoped SIP Portal API key at https://sip.spoofwave.com/api-keys (call:read, call:write, hlr:run, hlr:read).",
            "2. Add SPOOFWAVE_API_KEY to .env.local (local) or Vercel Project Environment Variables (production).",
            "3. Public call & SMS rates remain accessible in Balance & Rates.",
          ]}
        />
      )}

      {!loading && data && data.providerConfigured && !data.providerConnected && (
        <ProviderNotice
          tone="warning"
          title="SpoofWave Provider Connection Issue"
          description={data.providerError ?? "Upstream SpoofWave request failed."}
          details={
            data.retryAfterSeconds
              ? [`Rate-limit cooldown active: retry after ${data.retryAfterSeconds}s`]
              : undefined
          }
        />
      )}

      {/* Key Metrics */}
      {loading ? (
        <section
          aria-busy="true"
          aria-hidden="true"
          className="mw-skeleton grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-3"
            >
              <div className="mw-skeleton-bar h-4 w-28" />
              <div className="mw-skeleton-bar h-8 w-36" />
              <div className="mw-skeleton-bar h-4 w-44" />
            </div>
          ))}
        </section>
      ) : (
        <section
          aria-label="Key metrics"
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Account Balance
              </span>
              <Coins className="h-5 w-5 text-sky-400" aria-hidden="true" />
            </div>
            <p className="mt-3 text-3xl font-bold tracking-tight text-slate-50 font-mono tabular-nums">
              {data?.account ? `$${Number(data.account.balanceNumber).toFixed(2)}` : "—"}
            </p>
            <p className="mt-1.5 text-xs text-slate-300 font-mono tabular-nums">
              {data?.account
                ? `${data.account.balance} USD · Plan: ${data.account.planName ?? "Unassigned"}`
                : "Requires live SpoofWave key"}
            </p>
          </article>

          <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                SIP Accounts
              </span>
              <Server className="h-5 w-5 text-blue-400" aria-hidden="true" />
            </div>
            <p className="mt-3 text-3xl font-bold tracking-tight text-slate-50 font-mono tabular-nums">
              {data?.account ? sipCount : "—"}
            </p>
            <p className="mt-1.5 text-xs text-slate-300">
              {data?.account
                ? `${activeSipCount} active · ${dynamicCount} dynamic · ${staticCount} static IP`
                : "Connect provider to view trunks"}
            </p>
          </article>

          <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Provider Status
              </span>
              {data?.providerConnected ? (
                <Wifi className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              ) : (
                <WifiOff className="h-5 w-5 text-amber-400" aria-hidden="true" />
              )}
            </div>
            <div className="mt-3">
              {data?.providerConnected ? (
                <StatusBadge variant="success" label="Connected" />
              ) : data?.throttle.inCooldown ? (
                <StatusBadge
                  variant="danger"
                  label={`Cooldown (${data.throttle.cooldownRemainingSeconds}s)`}
                />
              ) : data?.providerConfigured ? (
                <StatusBadge variant="warning" label="Upstream Error" />
              ) : (
                <StatusBadge variant="neutral" label="Key Missing" />
              )}
            </div>
            <p className="mt-2.5 text-xs text-slate-300 font-mono tabular-nums">
              {data?.throttle.lastLatencyMs !== null
                ? `Last latency ${data?.throttle.lastLatencyMs}ms · Queue ${data?.throttle.minIntervalMs}ms`
                : `Soft-limit guard: >= ${data?.throttle.minIntervalMs ?? 450}ms`}
            </p>
          </article>

          <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Call Statistics
              </span>
              <Activity className="h-5 w-5 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 text-lg font-semibold text-slate-200">
              No Provider CDR API
            </p>
            <p className="mt-1.5 text-xs text-slate-300">
              Authorized Caller IDs in pool:{" "}
              <span className="font-mono font-semibold text-sky-300">
                {data?.authorizedCallerIdsCount ?? 0}
              </span>
            </p>
          </article>
        </section>
      )}

      {/* Active Caller ID Status Bar */}
      {!loading && data?.account && (
        <section
          aria-label="Active outbound Caller ID"
          className="mw-card rounded-2xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <BadgeCheck className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Active Outbound Caller ID
            </span>
            {data.activeCallerId ? (
              <>
                <span className="font-mono text-sm font-bold text-sky-300">
                  {data.activeCallerId.formatted}
                </span>
                <span className="text-sm font-medium text-slate-100">
                  — {data.activeCallerId.label}
                </span>
                <StatusBadge
                  variant="success"
                  label={
                    data.activeCallerId.providerPermitted
                      ? "Assigned by SIP account · No extra verification needed"
                      : "Authorized"
                  }
                  className="whitespace-normal text-left sm:whitespace-nowrap"
                />
                {data.activeCallerId.sipAccountId && (
                  <span className="text-xs text-slate-400 font-mono">
                    SIP #{data.activeCallerId.sipAccountId}
                  </span>
                )}
              </>
            ) : (
              <span className="text-xs text-amber-300">
                No provider-permitted Caller ID assigned yet
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/caller-ids"
              className="inline-flex min-h-9 items-center rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800"
            >
              {data.activeCallerId ? "Edit Display Name" : "Manage Caller IDs"}
            </Link>
            <Link
              href="/calling"
              className="inline-flex min-h-9 items-center rounded-lg bg-blue-600/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              Open Calling
            </Link>
          </div>
        </section>
      )}

      {/* Quick Navigation */}
      <section aria-labelledby="quick-nav-heading" className="space-y-4">
        <h2 id="quick-nav-heading" className="text-lg font-semibold text-slate-100">
          Quick Navigation
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              href: "/sip-accounts",
              title: "SIP Account Management",
              desc: "Inspect owned dynamic & static-IP SIP credentials and switch billing plans.",
              icon: Server,
            },
            {
              href: "/calling",
              title: "Authorized SIP Calling",
              desc: "Browser WebPhone console, destination rate check, and HLR pre-flight check.",
              icon: PhoneCall,
            },
            {
              href: "/call-history",
              title: "Call History",
              desc: "Search/filter CDR workspace and SpoofWave API CDR schema status.",
              icon: History,
            },
            {
              href: "/rates",
              title: "Balance & Rates",
              desc: "Live USD balance, 31 Call plans, longest-prefix lookup, and SMS routes.",
              icon: Coins,
            },
            {
              href: "/caller-ids",
              title: "Verified Caller IDs",
              desc: "Manage owned/authorized outbound Caller IDs with anti-impersonation enforcement.",
              icon: BadgeCheck,
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.href}
                href={card.href}
                className="group mw-card flex flex-col justify-between rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 transition-colors hover:border-blue-500/45 hover:bg-[var(--mw-surface-elevated)]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/15 text-sky-400 border border-blue-500/25">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <ArrowRight
                      className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-sky-400"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-100">
                    {card.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">
                    {card.desc}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Recent SIP Activity Snapshot & Capability Matrix */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="recent-activity-heading"
          className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5"
        >
          <div className="flex items-center justify-between">
            <h2
              id="recent-activity-heading"
              className="text-base font-semibold text-slate-100"
            >
              Owned SIP Endpoints & Recent Sync
            </h2>
            <Link
              href="/sip-accounts"
              className="text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              Manage all
            </Link>
          </div>

          {!data?.account ? (
            <p className="mt-4 text-sm text-slate-300">
              {data?.providerConfigured
                ? "No SIP account snapshot available while provider connection is down."
                : "Connect SPOOFWAVE_API_KEY to view live SIP accounts."}
            </p>
          ) : data.account.sipAccounts.length === 0 ? (
            <p className="mt-4 text-sm text-slate-300">
              No SIP accounts are currently provisioned on this SpoofWave account.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[var(--mw-border)]" role="list">
              {data.account.sipAccounts.slice(0, 5).map((acc) => (
                <li
                  key={acc.id}
                  className="flex items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-100">
                      {acc.username}{" "}
                      <span className="font-mono text-xs text-slate-400">#{acc.id}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-300 font-mono">
                      {acc.mode === "static_ip"
                        ? `Static IP (${acc.host ?? "unset"})`
                        : "Dynamic Registration"}{" "}
                      · CID: {acc.callerId ? `+${acc.callerId}` : "Unset"}
                    </p>
                  </div>
                  <StatusBadge
                    variant={acc.status === 1 ? "success" : "neutral"}
                    label={acc.statusLabel}
                  />
                </li>
              ))}
            </ul>
          )}

          {data?.account?.fetchedAt && (
            <p className="mt-4 border-t border-[var(--mw-border)] pt-3 text-xs text-slate-400 font-mono">
              Synced: {new Date(data.account.fetchedAt).toLocaleString()} · Auth:{" "}
              {data.account.authMode === "bearer_api_key"
                ? "Scoped Bearer API Key"
                : "Legacy Credentials"}
            </p>
          )}
        </section>

        <section
          aria-labelledby="api-coverage-heading"
          className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <h2
              id="api-coverage-heading"
              className="text-base font-semibold text-slate-100"
            >
              SpoofWave API Coverage Status
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-300">
            Verified directly against{" "}
            <span className="font-mono text-slate-200">docs.spoofwave.com/openapi.yaml</span>.
          </p>

          <ul className="mt-4 space-y-2.5" role="list">
            {(data?.capabilities ?? []).map((cap) => (
              <li
                key={cap.id}
                className="rounded-xl border border-[var(--mw-border)] bg-[#081020] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    {cap.feature}
                  </span>
                  <StatusBadge
                    variant={
                      cap.status === "supported"
                        ? "success"
                        : cap.status === "partial"
                          ? "warning"
                          : "neutral"
                    }
                    label={
                      cap.status === "supported"
                        ? "Documented"
                        : cap.status === "partial"
                          ? "Partial"
                          : "Undocumented"
                    }
                  />
                </div>
                <p className="mt-1 text-[11px] font-mono text-sky-300/90">
                  {cap.endpoint}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {cap.details}
                </p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
