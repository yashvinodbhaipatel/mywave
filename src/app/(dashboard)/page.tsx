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
  Settings,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassCard } from "@/components/ui/GlassCard";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { SkeletonGrid } from "@/components/ui/Skeleton";
import { Toggletip } from "@/components/ui/Toggletip";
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
    <div className="space-y-8 min-w-0">
      <PageHeader
        breadcrumbs={[{ label: "MyWave" }, { label: "Overview" }]}
        title="Operations Overview"
        subtitle="Real-time SpoofWave SIP account telemetry, balance, and provider API status."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => void handleRefresh()}
              disabled={refreshing || loading}
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </Button>
            <ButtonLink href="/calling" variant="primary" size="md">
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              <span>Open Dialer</span>
            </ButtonLink>
          </>
        }
      />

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

      {/* Level 3: Key Metrics */}
      {loading ? (
        <SkeletonGrid cards={4} />
      ) : (
        <section
          aria-label="Key metrics"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          <MetricCard
            elevation="hero"
            label="Account Balance"
            icon={Coins}
            iconToneClass="text-[var(--mw-brand-ink)] border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)]"
            value={
              data?.account
                ? `$${Number(data.account.balanceNumber).toFixed(2)}`
                : "—"
            }
            supporting={
              data?.account ? (
                <>
                  {data.account.balance} USD · Plan:{" "}
                  {data.account.planName ?? "Unassigned"}
                  {data.account.balanceNumber <= 0 && (
                    <>
                      {" "}
                      ·{" "}
                      <Link
                        href="/rates#topup-modal"
                        className="font-semibold text-[var(--mw-brand-ink)] underline underline-offset-2 hover:text-[var(--mw-text)]"
                      >
                        Top up
                      </Link>
                    </>
                  )}
                </>
              ) : (
                "Requires live SpoofWave key"
              )
            }
          />

          <MetricCard
            label="SIP Accounts"
            icon={Server}
            iconToneClass="text-[var(--mw-brand-ink)] border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)]"
            value={data?.account ? sipCount : "—"}
            supporting={
              data?.account
                ? `${activeSipCount} active · ${dynamicCount} dynamic · ${staticCount} static IP`
                : "Connect provider to view trunks"
            }
          />

          <MetricCard
            label="Provider Status"
            icon={data?.providerConnected ? Wifi : WifiOff}
            iconToneClass={
              data?.providerConnected
                ? "text-[var(--mw-success-ink)] border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)]"
                : data?.providerConfigured
                  ? "text-[var(--mw-danger-icon)] border-[var(--mw-badge-danger-border)] bg-[var(--mw-badge-danger-bg)]"
                  : "text-[var(--mw-warning-icon)] border-[var(--mw-badge-warning-border)] bg-[var(--mw-badge-warning-bg)]"
            }
            value=""
            badge={
              data?.providerConnected ? (
                <StatusBadge variant="success" pulse label="Connected" />
              ) : data?.throttle.inCooldown ? (
                <StatusBadge
                  variant="danger"
                  label={`Cooldown (${data.throttle.cooldownRemainingSeconds}s)`}
                />
              ) : data?.providerConfigured ? (
                <StatusBadge variant="danger" label="Disconnected" />
              ) : (
                <StatusBadge variant="neutral" label="Key Missing" />
              )
            }
            supporting={
              <span className="font-mono tabular-nums">
                {data?.throttle.lastLatencyMs !== null
                  ? `Last latency ${data?.throttle.lastLatencyMs}ms · Queue ${data?.throttle.minIntervalMs}ms`
                  : `Soft-limit guard: >= ${data?.throttle.minIntervalMs ?? 450}ms`}
              </span>
            }
          />

          <MetricCard
            label="Call Analytics & CLI Pool"
            icon={Activity}
            iconToneClass="text-[var(--mw-text-secondary)] border-[var(--mw-border)] bg-[var(--mw-control-bg)]"
            value=""
            badge={
              <div className="flex items-center gap-2">
                <p className="mw-type-card-title text-[var(--mw-text)]">
                  No Provider CDR API
                </p>
                <Toggletip
                  label="About SpoofWave CDR analytics"
                  content="SpoofWave's documented API currently provides account balance, SIP provisioning, rate tariffs, and HLR checks, without a server-side call history CDR endpoint."
                />
              </div>
            }
            supporting={
              <>
                Authorized Caller IDs in pool:{" "}
                <span className="font-mono font-semibold text-[var(--mw-accent-bright)]">
                  {data?.authorizedCallerIdsCount ?? 0}
                </span>
              </>
            }
          />
        </section>
      )}

      {/* Level 3: Active Caller ID Status Bar */}
      {!loading && data?.account && (
        <GlassCard
          as="section"
          elevation="elevated"
          padding="compact"
          aria-label="Active outbound Caller ID"
          className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            <BadgeCheck className="h-5 w-5 text-[var(--mw-success-ink)] shrink-0" aria-hidden="true" />
            <span className="text-xs font-medium text-[var(--mw-text-secondary)]">
              Active Outbound Caller ID
            </span>
            {data.activeCallerId ? (
              <>
                <span className="font-mono text-sm font-semibold text-[var(--mw-accent-bright)]">
                  {data.activeCallerId.formatted}
                </span>
                <span className="text-sm font-medium text-[var(--mw-text)] [overflow-wrap:anywhere]">
                  — {data.activeCallerId.label}
                </span>
                <StatusBadge
                  variant="success"
                  label={
                    data.activeCallerId.providerPermitted
                      ? "Assigned by SIP account · No extra verification needed"
                      : "Authorized"
                  }
                />
                {data.activeCallerId.sipAccountId && (
                  <span className="text-xs text-[var(--mw-text-secondary)] font-mono">
                    SIP #{data.activeCallerId.sipAccountId}
                  </span>
                )}
              </>
            ) : (
              <span className="text-xs text-[#FBBF24]">
                No provider-permitted Caller ID assigned yet
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ButtonLink href="/caller-ids" variant="secondary" size="sm">
              {data.activeCallerId ? "Edit Display Name" : "Manage Caller IDs"}
            </ButtonLink>
            <ButtonLink href="/calling" variant="primary" size="sm">
              Open Calling
            </ButtonLink>
          </div>
        </GlassCard>
      )}

      {/* Quick Actions & Modules */}
      <section aria-labelledby="quick-nav-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="quick-nav-heading" className="mw-type-section">
            Platform Modules
          </h2>
          <span className="mw-type-supporting-sm">
            Real-time telecom workspace
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
              title: "Balance, Rates & Top-Up",
              desc: "Live USD wallet, in-dashboard top-up modal & history, 31 Call plans, and SMS routes.",
              icon: Coins,
            },
            {
              href: "/caller-ids",
              title: "Verified Caller IDs",
              desc: "Manage owned/authorized outbound Caller IDs with anti-impersonation enforcement.",
              icon: BadgeCheck,
            },
            {
              href: "/settings",
              title: "Workspace Settings",
              desc: "Configure billing plan routing, environment health, and session controls.",
              icon: Settings,
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.href}
                href={card.href}
                className="group min-w-0 block rounded-2xl focus-visible:outline-2"
              >
                <GlassCard
                  as="div"
                  elevation="elevated"
                  padding="default"
                  interactive
                  className="h-full"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#A78BFA]/30 bg-[#8B5CF6]/14 text-[var(--mw-accent-bright)]">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <ArrowRight
                      className="h-4 w-4 text-[var(--mw-text-muted)] transition-transform duration-150 group-hover:translate-x-1 group-hover:text-[var(--mw-accent-bright)]"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="mw-type-card-title mt-4">
                    {card.title}
                  </h3>
                  <p className="mw-type-supporting-sm mt-2">
                    {card.desc}
                  </p>
                </GlassCard>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Level 4: Recent SIP Activity Snapshot & Capability Matrix */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard
          as="section"
          elevation="elevated"
          padding="default"
          aria-labelledby="recent-activity-heading"
          className="space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="recent-activity-heading"
              className="mw-type-card-title"
            >
              Owned SIP Endpoints &amp; Recent Sync
            </h2>
            <ButtonLink href="/sip-accounts" variant="ghost" size="xs">
              Manage all
            </ButtonLink>
          </div>

          {!data?.account ? (
            <EmptyState
              icon={Server}
              title={
                data?.providerConfigured
                  ? "Provider connection unavailable"
                  : "SpoofWave API Key required"
              }
              description={
                data?.providerConfigured
                  ? "No SIP account snapshot available while the provider connection is down."
                  : "Connect SPOOFWAVE_API_KEY in your server environment to view live SIP accounts."
              }
            />
          ) : data.account.sipAccounts.length === 0 ? (
            <EmptyState
              icon={Server}
              title="No SIP accounts provisioned"
              description="No SIP accounts are currently provisioned on this SpoofWave account."
            />
          ) : (
            <ul className="divide-y divide-[var(--mw-border)]" role="list">
              {data.account.sipAccounts.slice(0, 5).map((acc) => (
                <li
                  key={acc.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-4 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[var(--mw-text)]">
                      {acc.username}{" "}
                      <span className="font-mono text-xs text-[var(--mw-text-muted)]">
                        #{acc.id}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-[var(--mw-text-secondary)] font-mono [overflow-wrap:anywhere]">
                      {acc.mode === "static_ip"
                        ? `Static IP (${acc.host ?? "unset"})`
                        : "Dynamic Registration"}{" "}
                      · CID: {acc.callerId ? `+${acc.callerId}` : "Unset"}
                    </p>
                  </div>
                  <StatusBadge
                    variant={acc.status === 1 ? "success" : "neutral"}
                    pulse={acc.status === 1}
                    label={acc.statusLabel}
                  />
                </li>
              ))}
            </ul>
          )}

          {data?.account?.fetchedAt && (
            <p className="border-t border-[var(--mw-border)] pt-4 text-xs text-[var(--mw-text-muted)] font-mono [overflow-wrap:anywhere]">
              Synced: {new Date(data.account.fetchedAt).toLocaleString()} · Auth:{" "}
              {data.account.authMode === "bearer_api_key"
                ? "Scoped Bearer API Key"
                : "Legacy Credentials"}
            </p>
          )}
        </GlassCard>

        <GlassCard
          as="section"
          elevation="elevated"
          padding="default"
          aria-labelledby="api-coverage-heading"
          className="space-y-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--mw-accent-bright)] shrink-0" aria-hidden="true" />
              <h2
                id="api-coverage-heading"
                className="mw-type-card-title"
              >
                SpoofWave API Coverage Status
              </h2>
            </div>
            <p className="mw-type-supporting-sm">
              Verified directly against{" "}
              <span className="font-mono text-[var(--mw-text)]">
                docs.spoofwave.com/openapi.yaml
              </span>
              .
            </p>
          </div>

          <ul className="space-y-2" role="list">
            {(data?.capabilities ?? []).map((cap) => (
              <li
                key={cap.id}
                className="mw-glass-well rounded-xl border p-4 space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--mw-text)]">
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
                <p className="text-[11px] font-mono text-[var(--mw-accent-bright)] [overflow-wrap:anywhere]">
                  {cap.endpoint}
                </p>
                <p className="text-xs leading-relaxed text-[var(--mw-text-secondary)] [overflow-wrap:anywhere]">
                  {cap.details}
                </p>
              </li>
            ))}
          </ul>
        </GlassCard>
      </div>
    </div>
  );
}
