"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpDown,
  Calculator,
  Coins,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
} from "lucide-react";
import { BillingTopUpCard } from "@/components/BillingTopUpCard";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs } from "@/components/ui/Tabs";
import type {
  NormalizedCallRate,
  SpoofWavePlan,
  SpoofWaveSmsCountry,
} from "@/lib/spoofwave/types";

interface CallRatesPayload {
  success: boolean;
  mode: "call";
  currency: string;
  unit: string;
  planId: number;
  planName: string;
  plans: SpoofWavePlan[];
  totalCount: number;
  page: number;
  limit: number;
  totalPages: number;
  rates: NormalizedCallRate[];
  accountBalance?: {
    balance: string;
    currency: "USD";
    planId: number | null;
    planName: string | null;
  } | null;
  accountError?: string | null;
  message?: string;
}

interface SmsRatesPayload {
  success: boolean;
  mode: "sms";
  currency: string;
  unit: string;
  updated?: string | null;
  count: number;
  countries: SpoofWaveSmsCountry[];
  message?: string;
}

interface NumberLookupPayload {
  success: boolean;
  numberDigits: string;
  planId: number;
  match: NormalizedCallRate | null;
  sourceMethod: string;
  message?: string;
}

const QUICK_FILTERS = ["USA", "UK", "Germany", "Brazil", "Turkey", "France", "Canada"];

export default function BalanceAndRatesPage() {
  const router = useRouter();
  const { pushToast } = useToast();

  const planSelectId = useId();
  const callSearchId = useId();
  const smsSearchId = useId();
  const lookupInputId = useId();
  const callTableCaptionId = useId();
  const smsTableCaptionId = useId();

  const [activeTab, setActiveTab] = useState<"call" | "sms">("call");
  const [plans, setPlans] = useState<SpoofWavePlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(1);
  const [callQuery, setCallQuery] = useState<string>("USA");
  const [callInput, setCallInput] = useState<string>("USA");
  const [callPage, setCallPage] = useState<number>(1);
  const [sortCol, setSortCol] = useState<"destination" | "prefix" | "rate">("prefix");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const [callData, setCallData] = useState<CallRatesPayload | null>(null);
  const [smsData, setSmsData] = useState<SmsRatesPayload | null>(null);
  const [smsQuery, setSmsQuery] = useState<string>("");

  const [accountBalance, setAccountBalance] = useState<
    CallRatesPayload["accountBalance"]
  >(null);
  const [accountError, setAccountError] = useState<string | null>(null);

  const [lookupNumber, setLookupNumber] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<NumberLookupPayload | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [loadingCall, setLoadingCall] = useState(true);
  const [loadingSms, setLoadingSms] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchCallRatesPayload = useCallback(
    async (opts?: {
      planId?: number;
      query?: string;
      page?: number;
      sort?: "destination" | "prefix" | "rate";
      dir?: "asc" | "desc";
      forceRefresh?: boolean;
    }) => {
      const targetPlan = opts?.planId ?? selectedPlanId;
      const targetQuery = opts?.query ?? callQuery;
      const targetPage = opts?.page ?? callPage;
      const targetSort = opts?.sort ?? sortCol;
      const targetDir = opts?.dir ?? sortDir;
      const forceRefresh = Boolean(opts?.forceRefresh);

      const params = new URLSearchParams({
        mode: "call",
        withAccount: "1",
        plan: String(targetPlan),
        q: targetQuery,
        page: String(targetPage),
        limit: "25",
        sort: targetSort,
        dir: targetDir,
      });
      if (forceRefresh) params.set("refresh", "1");

      const res = await fetch(`/api/rates?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        router.push("/login");
        return null;
      }
      const json = (await res.json()) as CallRatesPayload;
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Failed to fetch Call rates.");
      }
      return json;
    },
    [selectedPlanId, callQuery, callPage, sortCol, sortDir, router]
  );

  const loadCallRates = useCallback(
    async (opts?: {
      planId?: number;
      query?: string;
      page?: number;
      sort?: "destination" | "prefix" | "rate";
      dir?: "asc" | "desc";
      forceRefresh?: boolean;
    }) => {
      const forceRefresh = Boolean(opts?.forceRefresh);
      if (forceRefresh) setRefreshing(true);
      else setLoadingCall(true);
      setError(null);

      try {
        const json = await fetchCallRatesPayload(opts);
        if (!json) return;

        setCallData(json);
        if (json.plans?.length) setPlans(json.plans);
        setAccountBalance(json.accountBalance ?? null);
        setAccountError(json.accountError ?? null);

        if (forceRefresh) {
          pushToast({
            tone: "success",
            title: "Balance & rates refreshed",
            detail: json.accountBalance
              ? `Balance: $${json.accountBalance.balance} USD`
              : "Rate catalog synchronized.",
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to fetch Call rates.";
        setError(msg);
      } finally {
        setLoadingCall(false);
        setRefreshing(false);
      }
    },
    [fetchCallRatesPayload, pushToast]
  );

  const loadSmsRates = useCallback(
    async (q = "") => {
      setLoadingSms(true);
      setError(null);
      try {
        const params = new URLSearchParams({ mode: "sms", q });
        const res = await fetch(`/api/rates?${params.toString()}`, {
          cache: "no-store",
        });
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        const json = (await res.json()) as SmsRatesPayload;
        if (!res.ok || !json.success) {
          throw new Error(json.message ?? "Failed to fetch SMS rates.");
        }
        setSmsData(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to fetch SMS rates.");
      } finally {
        setLoadingSms(false);
      }
    },
    [router]
  );

  useEffect(() => {
    let active = true;
    fetchCallRatesPayload({ planId: 1, query: "USA", page: 1 })
      .then((json) => {
        if (!active || !json) return;
        setCallData(json);
        if (json.plans?.length) setPlans(json.plans);
        setAccountBalance(json.accountBalance ?? null);
        setAccountError(json.accountError ?? null);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to fetch Call rates.");
        }
      })
      .finally(() => {
        if (active) setLoadingCall(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCallSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextQ = callInput.trim();
    setCallQuery(nextQ);
    setCallPage(1);
    void loadCallRates({ query: nextQ, page: 1 });
  };

  const handleSmsSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadSmsRates(smsQuery.trim());
  };

  const handleNumberLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupResult(null);

    const cleaned = lookupNumber.trim();
    if (!cleaned) {
      setLookupError("Enter an international phone number including country code.");
      return;
    }

    setLookupLoading(true);
    try {
      const params = new URLSearchParams({
        mode: "lookup",
        number: cleaned,
        plan: String(selectedPlanId),
      });
      const res = await fetch(`/api/rates?${params.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as NumberLookupPayload;
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Rate lookup failed.");
      }
      setLookupResult(json);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Rate lookup failed.");
    } finally {
      setLookupLoading(false);
    }
  };

  const handleSort = (col: "destination" | "prefix" | "rate") => {
    const nextDir = sortCol === col && sortDir === "asc" ? "desc" : "asc";
    setSortCol(col);
    setSortDir(nextDir);
    void loadCallRates({ sort: col, dir: nextDir, page: 1 });
    setCallPage(1);
  };

  return (
    <div className="space-y-8 min-w-0">
      <PageHeader
        breadcrumbs={[
          { label: "MyWave", href: "/" },
          { label: "Voice & Trunks" },
          { label: "Balance & Rates" },
        ]}
        title="Balance, Billing & Calling Rates"
        subtitle="Live SpoofWave USD wallet, in-dashboard top-up workflow, 31 Call billing plans, and SMS routes."
        actions={
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              if (activeTab === "sms") void loadSmsRates(smsQuery);
              void loadCallRates({ forceRefresh: true });
            }}
            disabled={refreshing || loadingCall}
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{refreshing ? "Refreshing..." : "Refresh Balance & Rates"}</span>
          </Button>
        }
      />

      {/* Level 3: Live Balance & Active Plan Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          elevation="hero"
          label="Account Balance"
          icon={Coins}
          iconToneClass="text-[var(--mw-success-ink)] border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)]"
          value={
            accountBalance
              ? `$${Number.parseFloat(accountBalance.balance).toFixed(4)}`
              : "—"
          }
          supporting={
            accountBalance
              ? `Currency: ${accountBalance.currency} · Active Plan: ${
                  accountBalance.planName ?? "—"
                }`
              : accountError ?? "Connect SPOOFWAVE_API_KEY to view live balance"
          }
        />

        <MetricCard
          label="Call Rate Units"
          icon={Phone}
          iconToneClass="text-[var(--mw-brand-ink)] border-[var(--mw-badge-info-border)] bg-[var(--mw-badge-info-bg)]"
          value="USD / min"
          valueClassName="!text-xl font-sans"
          supporting={
            <>
              Billed in <span className="font-mono text-[var(--mw-brand-ink)]">initblock / billingblock</span>{" "}
              second increments ({plans.length || "—"} plans available).
            </>
          }
        />

        <MetricCard
          label="SMS Route Units"
          icon={MessageSquare}
          iconToneClass="text-[var(--mw-success-ink)] border-[var(--mw-badge-success-border)] bg-[var(--mw-badge-success-bg)]"
          value="USD / seg"
          valueClassName="!text-xl font-sans"
          supporting={
            <>
              Live routes from <code className="font-mono text-[var(--mw-accent-bright)]">GET /api/rates?sms</code>.
            </>
          }
        />
      </section>

      <BillingTopUpCard
        id="billing-topup"
        balance={accountBalance?.balance ?? null}
        currency={accountBalance?.currency ?? "USD"}
        planName={accountBalance?.planName ?? null}
        providerError={accountError}
        syncing={refreshing}
        onSyncBalance={() => loadCallRates({ forceRefresh: true })}
        onBalanceUpdated={(next) => {
          if (next) {
            setAccountBalance({
              balance: next.balance,
              currency: next.currency,
              planId: next.planId,
              planName: next.planName,
            });
          }
        }}
      />

      {/* Longest-Prefix Destination Rate Estimator */}
      <GlassCard elevation="elevated" padding="default">
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-[var(--mw-accent-bright)]" aria-hidden="true" />
          <h2 className="mw-type-card-title">
            Exact Destination Rate Estimator
          </h2>
        </div>
        <p className="mw-type-supporting-sm mt-1">
          Enter any E.164 international number to compute the longest matching prefix rate on
          the selected plan.
        </p>

        <form
          onSubmit={handleNumberLookup}
          className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <label
              htmlFor={lookupInputId}
              className="block text-xs font-medium text-[var(--mw-text-secondary)]"
            >
              International Number (with country code)
            </label>
            <input
              id={lookupInputId}
              type="tel"
              inputMode="tel"
              value={lookupNumber}
              onChange={(e) => setLookupNumber(e.target.value)}
              placeholder="+12025550123 or +447911123456"
              className="mw-input mt-1.5 w-full font-mono"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={lookupLoading}
          >
            {lookupLoading ? "Matching..." : "Check Exact Rate"}
          </Button>
        </form>

        {lookupError && (
          <p role="alert" className="mt-3 text-xs text-[var(--mw-danger-ink)]">
            {lookupError}
          </p>
        )}

        {lookupResult && (
          <div className="mw-glass-well mt-4 rounded-xl border border-[#A78BFA]/35 p-4">
            {lookupResult.match ? (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-[var(--mw-text-secondary)]">
                    Matched Prefix{" "}
                    <span className="font-mono text-[var(--mw-brand-ink)]">
                      +{lookupResult.match.prefix}
                    </span>{" "}
                    for <span className="font-mono">+{lookupResult.numberDigits}</span>
                  </p>
                  <p className="mt-1 text-base font-semibold text-[var(--mw-text)]">
                    {lookupResult.match.destination} ({lookupResult.match.planName})
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-bold text-[var(--mw-success-ink)] font-mono tabular-nums">
                    ${lookupResult.match.rateFormatted} USD/min
                  </p>
                  <p className="text-xs text-[var(--mw-text-secondary)] font-mono">
                    Billing increment: {lookupResult.match.initBlock}s /{" "}
                    {lookupResult.match.billingBlock}s
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--mw-warning-ink)]">
                No matching prefix found on plan #{lookupResult.planId} for +
                {lookupResult.numberDigits}.
              </p>
            )}
          </div>
        )}
      </GlassCard>

      {error && (
        <ProviderNotice tone="warning" title="Rates Request Issue" description={error} />
      )}

      {/* Call vs SMS Rates Explorer */}
      <GlassCard elevation="elevated" padding="default" className="space-y-6">
        <Tabs
          label="Rate catalogs"
          options={[
            { id: "call", label: "Call Rates Catalog" },
            { id: "sms", label: "SMS Routes & Segments" },
          ]}
          value={activeTab}
          onChange={(tab) => {
            setActiveTab(tab);
            if (tab === "sms" && !smsData) void loadSmsRates(smsQuery);
          }}
        />

        {activeTab === "call" ? (
          <div className="space-y-4">
            <search>
              <form
                onSubmit={handleCallSearchSubmit}
                className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
              >
                <div className="min-w-0 md:col-span-4">
                  <label
                    htmlFor={planSelectId}
                    className="block text-xs font-medium text-[var(--mw-text-secondary)]"
                  >
                    Calling Plan
                  </label>
                  <select
                    id={planSelectId}
                    value={selectedPlanId}
                    onChange={(e) => {
                      const nextPlan = Number.parseInt(e.target.value, 10);
                      setSelectedPlanId(nextPlan);
                      setCallPage(1);
                      void loadCallRates({ planId: nextPlan, page: 1 });
                    }}
                    className="mw-select mt-1.5 w-full"
                  >
                    {plans.length === 0 ? (
                      <option value={selectedPlanId}>Plan #{selectedPlanId}</option>
                    ) : (
                      plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          #{p.id} — {p.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="min-w-0 md:col-span-6">
                  <label
                    htmlFor={callSearchId}
                    className="block text-xs font-medium text-[var(--mw-text-secondary)]"
                  >
                    Country / Destination / Dialing Prefix
                  </label>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--mw-text-muted)]"
                      aria-hidden="true"
                    />
                    <input
                      id={callSearchId}
                      type="search"
                      value={callInput}
                      onChange={(e) => setCallInput(e.target.value)}
                      placeholder="e.g. USA, Germany, 447, 905"
                      className="mw-input w-full pl-9"
                    />
                  </div>
                </div>

                <div className="min-w-0 md:col-span-2">
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    fullWidth
                    disabled={loadingCall}
                  >
                    Search
                  </Button>
                </div>
              </form>
            </search>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[var(--mw-text-secondary)]">Quick filters:</span>
              {QUICK_FILTERS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setCallInput(preset);
                    setCallQuery(preset);
                    setCallPage(1);
                    void loadCallRates({ query: preset, page: 1 });
                  }}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    callQuery.toLowerCase() === preset.toLowerCase()
                      ? "border-[#A78BFA]/50 bg-[#8B5CF6]/20 text-[#F5F3FF]"
                      : "border-[var(--mw-border)] bg-[var(--mw-surface-secondary)] text-[var(--mw-text-secondary)] hover:border-[#A78BFA]/35 hover:text-[var(--mw-text)]"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby={callTableCaptionId}
              className="table-wrapper"
            >
              <table className="mw-table mw-table-stackable">
                <caption id={callTableCaptionId}>
                  {callData
                    ? `${callData.planName} — ${callData.totalCount.toLocaleString()} matching rate(s)`
                    : "Call rates"}
                </caption>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      aria-sort={
                        sortCol === "destination"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSort("destination")}
                      >
                        <span>Destination</span>
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </th>
                    <th
                      scope="col"
                      aria-sort={
                        sortCol === "prefix"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSort("prefix")}
                      >
                        <span>Prefix</span>
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </th>
                    <th
                      scope="col"
                      aria-sort={
                        sortCol === "rate"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSort("rate")}
                      >
                        <span>Rate (USD/min)</span>
                        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </th>
                    <th scope="col">Billing Block</th>
                    <th scope="col">Plan</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingCall ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-sm text-[var(--mw-text-secondary)]">
                        Loading live SpoofWave Call rates...
                      </td>
                    </tr>
                  ) : !callData || callData.rates.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-sm text-[var(--mw-text-secondary)]">
                        {callQuery
                          ? `No destinations found matching "${callQuery}".`
                          : "Enter a destination or dialing prefix above to search Call rates."}
                      </td>
                    </tr>
                  ) : (
                    callData.rates.map((rate, i) => (
                      <tr key={`${rate.prefix}-${rate.destination}-${i}`}>
                        <th scope="row" data-label="Destination" className="font-medium">
                          {rate.destination}
                        </th>
                        <td data-label="Prefix" className="font-mono text-[var(--mw-brand-ink)]">
                          +{rate.prefix}
                        </td>
                        <td
                          data-label="Rate (USD/min)"
                          className="font-mono font-semibold text-[var(--mw-success-ink)] tabular-nums"
                        >
                          ${rate.rateFormatted}
                        </td>
                        <td
                          data-label="Billing Block"
                          className="font-mono text-xs text-[var(--mw-text-secondary)]"
                        >
                          {rate.initBlock}s / {rate.billingBlock}s
                        </td>
                        <td data-label="Plan" className="text-xs text-[var(--mw-text-secondary)]">
                          {rate.planName}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {callData && callData.totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--mw-text-secondary)]">
                <span>
                  Page {callData.page} of {callData.totalPages} (
                  {callData.totalCount.toLocaleString()} total matches)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={callData.page <= 1 || loadingCall}
                    onClick={() => {
                      const prev = Math.max(1, callData.page - 1);
                      setCallPage(prev);
                      void loadCallRates({ page: prev });
                    }}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={callData.page >= callData.totalPages || loadingCall}
                    onClick={() => {
                      const next = Math.min(callData.totalPages, callData.page + 1);
                      setCallPage(next);
                      void loadCallRates({ page: next });
                    }}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <search>
              <form
                onSubmit={handleSmsSearchSubmit}
                className="flex flex-col gap-3 sm:flex-row sm:items-end"
              >
                <div className="flex-1">
                  <label
                    htmlFor={smsSearchId}
                    className="block text-xs font-medium text-[var(--mw-text-secondary)]"
                  >
                    Filter SMS Countries or Prefix
                  </label>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--mw-text-muted)]"
                      aria-hidden="true"
                    />
                    <input
                      id={smsSearchId}
                      type="search"
                      value={smsQuery}
                      onChange={(e) => setSmsQuery(e.target.value)}
                      placeholder="e.g. UK, Portugal, +351"
                      className="mw-input w-full pl-9"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  disabled={loadingSms}
                >
                  Filter SMS
                </Button>
              </form>
            </search>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby={smsTableCaptionId}
              className="table-wrapper"
            >
              <table className="mw-table mw-table-stackable">
                <caption id={smsTableCaptionId}>
                  SMS Routes ({smsData?.count ?? 0} countries · {smsData?.currency ?? "USD"}/
                  {smsData?.unit ?? "segment"})
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Country</th>
                    <th scope="col">Prefix</th>
                    <th scope="col">Default Price</th>
                    <th scope="col">Available Routes</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingSms ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-sm text-[var(--mw-text-secondary)]">
                        Loading live SMS routes...
                      </td>
                    </tr>
                  ) : !smsData || smsData.countries.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-sm text-[var(--mw-text-secondary)]">
                        No SMS routes matched your search.
                      </td>
                    </tr>
                  ) : (
                    smsData.countries.map((c) => (
                      <tr key={c.country}>
                        <th scope="row" data-label="Country" className="font-medium">
                          {c.country}
                        </th>
                        <td data-label="Prefix" className="font-mono text-[var(--mw-brand-ink)]">
                          {c.prefix}
                        </td>
                        <td
                          data-label="Default Price"
                          className="font-mono font-semibold text-[var(--mw-success-ink)] tabular-nums"
                        >
                          ${Number.parseFloat(c.default_price).toFixed(4)}
                        </td>
                        <td data-label="Available Routes">
                          <div className="flex flex-wrap gap-1.5">
                            {c.options.map((opt) => (
                              <StatusBadge
                                key={`${c.country}-${opt.name}`}
                                variant="info"
                                label={`${opt.name} (${opt.type}) $${Number.parseFloat(
                                  opt.price
                                ).toFixed(4)}`}
                              />
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </GlassCard>
    </div>
  );
}
