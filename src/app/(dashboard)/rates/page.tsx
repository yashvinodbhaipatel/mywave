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
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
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
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            Balance & Calling Rates
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Live SpoofWave USD account balance, 31 public Call billing plans, and SMS routes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (activeTab === "sms") void loadSmsRates(smsQuery);
            void loadCallRates({ forceRefresh: true });
          }}
          disabled={refreshing || loadingCall}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{refreshing ? "Refreshing..." : "Refresh Balance & Rates"}</span>
        </button>
      </div>

      {/* Live Balance & Active Plan Cards */}
      <section className="grid gap-4 sm:grid-cols-3">
        <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Account Balance
            </span>
            <Coins className="h-5 w-5 text-sky-400" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-50 font-mono tabular-nums">
            {accountBalance
              ? `$${Number.parseFloat(accountBalance.balance).toFixed(4)}`
              : "—"}
          </p>
          <p className="mt-1 text-xs text-slate-300">
            {accountBalance
              ? `Currency: ${accountBalance.currency} · Active Plan: ${
                  accountBalance.planName ?? "—"
                }`
              : accountError ?? "Connect SPOOFWAVE_API_KEY to view live balance"}
          </p>
        </article>

        <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Call Rate Units
            </span>
            <Phone className="h-5 w-5 text-blue-400" aria-hidden="true" />
          </div>
          <p className="mt-3 text-xl font-bold text-slate-50">USD per Minute</p>
          <p className="mt-1 text-xs text-slate-300">
            Billed in <span className="font-mono text-sky-300">initblock / billingblock</span>{" "}
            second increments per plan ({plans.length || "—"} plans available).
          </p>
        </article>

        <article className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              SMS Route Units
            </span>
            <MessageSquare className="h-5 w-5 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="mt-3 text-xl font-bold text-slate-50">USD per Segment</p>
          <p className="mt-1 text-xs text-slate-300">
            Live routes from <code className="font-mono text-sky-300">GET /api/rates?sms</code>.
          </p>
        </article>
      </section>

      {/* Longest-Prefix Destination Rate Estimator */}
      <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-sky-400" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-100">
            Exact Destination Rate Estimator
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-300">
          Enter any E.164 international number to compute the longest matching prefix rate on
          the selected plan.
        </p>

        <form
          onSubmit={handleNumberLookup}
          className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <div className="flex-1">
            <label
              htmlFor={lookupInputId}
              className="block text-xs font-medium text-slate-300"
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
          <button
            type="submit"
            disabled={lookupLoading}
            className="min-h-12 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
          >
            {lookupLoading ? "Matching..." : "Check Exact Rate"}
          </button>
        </form>

        {lookupError && (
          <p role="alert" className="mt-3 text-xs text-rose-300">
            {lookupError}
          </p>
        )}

        {lookupResult && (
          <div className="mt-4 rounded-xl border border-blue-500/30 bg-[#081020] p-4">
            {lookupResult.match ? (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-400">
                    Matched Prefix{" "}
                    <span className="font-mono text-sky-300">
                      +{lookupResult.match.prefix}
                    </span>{" "}
                    for <span className="font-mono">+{lookupResult.numberDigits}</span>
                  </p>
                  <p className="mt-1 text-base font-semibold text-slate-50">
                    {lookupResult.match.destination} ({lookupResult.match.planName})
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-bold text-emerald-300 font-mono tabular-nums">
                    ${lookupResult.match.rateFormatted} USD/min
                  </p>
                  <p className="text-xs text-slate-400 font-mono">
                    Billing increment: {lookupResult.match.initBlock}s /{" "}
                    {lookupResult.match.billingBlock}s
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-amber-200">
                No matching prefix found on plan #{lookupResult.planId} for +
                {lookupResult.numberDigits}.
              </p>
            )}
          </div>
        )}
      </section>

      {error && (
        <ProviderNotice tone="warning" title="Rates Request Issue" description={error} />
      )}

      {/* Call vs SMS Rates Explorer */}
      <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-5">
        <div role="tablist" aria-label="Rate types" className="flex gap-2 border-b border-[var(--mw-border)] pb-3">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "call"}
            onClick={() => setActiveTab("call")}
            className={`min-h-10 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "call"
                ? "bg-blue-600 text-white"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            Call Rates Catalog
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "sms"}
            onClick={() => {
              setActiveTab("sms");
              if (!smsData) void loadSmsRates(smsQuery);
            }}
            className={`min-h-10 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === "sms"
                ? "bg-blue-600 text-white"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            SMS Routes & Segments
          </button>
        </div>

        {activeTab === "call" ? (
          <div className="space-y-4">
            <search>
              <form
                onSubmit={handleCallSearchSubmit}
                className="grid gap-3 md:grid-cols-12 md:items-end"
              >
                <div className="md:col-span-4">
                  <label
                    htmlFor={planSelectId}
                    className="block text-xs font-medium text-slate-300"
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

                <div className="md:col-span-6">
                  <label
                    htmlFor={callSearchId}
                    className="block text-xs font-medium text-slate-300"
                  >
                    Country / Destination / Dialing Prefix
                  </label>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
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

                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={loadingCall}
                    className="min-h-12 w-full rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
                  >
                    Search
                  </button>
                </div>
              </form>
            </search>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400">Quick filters:</span>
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
                      ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                      : "border-[var(--mw-border)] bg-slate-900 text-slate-300 hover:bg-slate-800"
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
                        aria-description="Sortable"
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
                        aria-description="Sortable"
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
                        aria-description="Sortable"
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
                      <td colSpan={5} className="py-8 text-center text-sm text-slate-300">
                        Loading live SpoofWave Call rates...
                      </td>
                    </tr>
                  ) : !callData || callData.rates.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-sm text-slate-300">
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
                        <td data-label="Prefix" className="font-mono text-sky-300">
                          +{rate.prefix}
                        </td>
                        <td
                          data-label="Rate (USD/min)"
                          className="font-mono font-semibold text-emerald-300 tabular-nums"
                        >
                          ${rate.rateFormatted}
                        </td>
                        <td
                          data-label="Billing Block"
                          className="font-mono text-xs text-slate-300"
                        >
                          {rate.initBlock}s / {rate.billingBlock}s
                        </td>
                        <td data-label="Plan" className="text-xs text-slate-300">
                          {rate.planName}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {callData && callData.totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
                <span>
                  Page {callData.page} of {callData.totalPages} (
                  {callData.totalCount.toLocaleString()} total matches)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={callData.page <= 1 || loadingCall}
                    onClick={() => {
                      const prev = Math.max(1, callData.page - 1);
                      setCallPage(prev);
                      void loadCallRates({ page: prev });
                    }}
                    className="min-h-10 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3.5 py-1.5 font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={callData.page >= callData.totalPages || loadingCall}
                    onClick={() => {
                      const next = Math.min(callData.totalPages, callData.page + 1);
                      setCallPage(next);
                      void loadCallRates({ page: next });
                    }}
                    className="min-h-10 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3.5 py-1.5 font-medium hover:bg-slate-800 disabled:opacity-50"
                  >
                    Next
                  </button>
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
                    className="block text-xs font-medium text-slate-300"
                  >
                    Filter SMS Countries or Prefix
                  </label>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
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
                <button
                  type="submit"
                  disabled={loadingSms}
                  className="min-h-12 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  Filter SMS
                </button>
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
                      <td colSpan={4} className="py-8 text-center text-sm text-slate-300">
                        Loading live SMS routes...
                      </td>
                    </tr>
                  ) : !smsData || smsData.countries.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-sm text-slate-300">
                        No SMS routes matched your search.
                      </td>
                    </tr>
                  ) : (
                    smsData.countries.map((c) => (
                      <tr key={c.country}>
                        <th scope="row" data-label="Country" className="font-medium">
                          {c.country}
                        </th>
                        <td data-label="Prefix" className="font-mono text-sky-300">
                          {c.prefix}
                        </td>
                        <td
                          data-label="Default Price"
                          className="font-mono font-semibold text-emerald-300 tabular-nums"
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
      </section>
    </div>
  );
}
