"use client";

import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpDown,
  Calendar,
  Download,
  History,
  RefreshCw,
  Search,
} from "lucide-react";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";

interface CallRecord {
  id: string;
  startedAt: string;
  sipAccountLabel: string;
  callerId: string;
  destination: string;
  durationSeconds: number;
  status: string;
  costUsd: string | null;
}

interface CallHistoryResponse {
  success: boolean;
  supported: boolean;
  providerGap: {
    title: string;
    description: string;
    missingEndpoint: string;
    requiredFields: string[];
  };
  sipAccounts: Array<{
    id: number;
    name: string;
    username: string;
    callerId: string | null;
  }>;
  records: CallRecord[];
}

export default function CallHistoryPage() {
  const router = useRouter();
  const tableCaptionId = useId();
  const searchId = useId();
  const statusId = useId();
  const accountId = useId();
  const dateFromId = useId();
  const dateToId = useId();

  const [data, setData] = useState<CallHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");

  const fetchHistoryData = useCallback(async () => {
    const res = await fetch("/api/call-history", { cache: "no-store" });
    if (res.status === 401) {
      router.push("/login");
      return null;
    }
    return (await res.json()) as CallHistoryResponse;
  }, [router]);

  const handleRefresh = async () => {
    setLoading(true);
    try {
      const json = await fetchHistoryData();
      if (json) setData(json);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchHistoryData()
      .then((json) => {
        if (active && json) setData(json);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchHistoryData]);

  const filteredRecords = useMemo(() => {
    const base = data?.records ?? [];
    return base.filter((row) => {
      if (statusFilter !== "all" && row.status.toLowerCase() !== statusFilter) {
        return false;
      }
      if (
        accountFilter !== "all" &&
        !row.sipAccountLabel.toLowerCase().includes(accountFilter.toLowerCase())
      ) {
        return false;
      }
      if (dateFrom && row.startedAt < dateFrom) return false;
      if (dateTo && row.startedAt > `${dateTo}T23:59:59`) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          row.destination.toLowerCase().includes(q) ||
          row.callerId.toLowerCase().includes(q) ||
          row.sipAccountLabel.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, statusFilter, accountFilter, dateFrom, dateTo, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            Call History
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Authorized call detail records retrieved directly from documented provider APIs.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={filteredRecords.length === 0}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={loading}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Check Endpoint</span>
          </button>
        </div>
      </div>

      {data && !data.supported && (
        <ProviderNotice
          tone="warning"
          title={data.providerGap.title}
          description={data.providerGap.description}
          details={[
            `Missing provider API: ${data.providerGap.missingEndpoint}`,
            `Required CDR fields: ${data.providerGap.requiredFields.join(", ")}`,
          ]}
        />
      )}

      {/* Search and Filtering Controls */}
      <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-5">
        <search>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label
                htmlFor={searchId}
                className="block text-xs font-medium text-slate-300"
              >
                Search Destination, Caller ID, or Account
              </label>
              <div className="relative mt-1.5">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id={searchId}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="e.g. +12025550123"
                  className="mw-input w-full pl-9"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor={accountId}
                className="block text-xs font-medium text-slate-300"
              >
                SIP Account
              </label>
              <select
                id={accountId}
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="mw-select mt-1.5 w-full"
              >
                <option value="all">All Owned Accounts</option>
                {(data?.sipAccounts ?? []).map((acc) => (
                  <option key={acc.id} value={acc.username}>
                    {acc.username} (#{acc.id})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={statusId}
                className="block text-xs font-medium text-slate-300"
              >
                Call Status
              </label>
              <select
                id={statusId}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="mw-select mt-1.5 w-full"
              >
                <option value="all">All Statuses</option>
                <option value="answered">Answered</option>
                <option value="busy">Busy</option>
                <option value="no_answer">No Answer</option>
                <option value="failed">Failed</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor={dateFromId}
                  className="block text-xs font-medium text-slate-300"
                >
                  From
                </label>
                <input
                  id={dateFromId}
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="mw-input mt-1.5 w-full px-2 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor={dateToId}
                  className="block text-xs font-medium text-slate-300"
                >
                  To
                </label>
                <input
                  id={dateToId}
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="mw-input mt-1.5 w-full px-2 text-xs"
                />
              </div>
            </div>
          </div>
        </search>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby={tableCaptionId}
          className="table-wrapper"
        >
          <table className="mw-table mw-table-stackable">
            <caption id={tableCaptionId}>
              Call Detail Records ({filteredRecords.length})
            </caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  aria-sort={sortDir === "asc" ? "ascending" : "descending"}
                >
                  <button
                    type="button"
                    aria-description="Sortable"
                    onClick={() =>
                      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"))
                    }
                  >
                    <span>Date & Time</span>
                    <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </th>
                <th scope="col">Authorized Account</th>
                <th scope="col">Caller ID</th>
                <th scope="col">Destination</th>
                <th scope="col">Duration</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center">
                    <div className="mx-auto flex max-w-md flex-col items-center gap-2.5 text-slate-300">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--mw-border-strong)] bg-slate-900 text-sky-400">
                        <History className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <p className="text-sm font-semibold text-slate-100">
                        No Call Records Retrieved
                      </p>
                      <p className="text-xs leading-relaxed text-slate-400">
                        MyWave never generates synthetic or placeholder CDR logs. Live call
                        history will populate automatically once SpoofWave publishes an
                        authenticated CDR endpoint.
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                        <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Provider endpoint status:</span>
                        <StatusBadge variant="neutral" label="Undocumented" />
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRecords.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Date & Time" className="font-mono text-xs">
                      {row.startedAt}
                    </td>
                    <td data-label="Authorized Account">{row.sipAccountLabel}</td>
                    <td data-label="Caller ID" className="font-mono text-xs">
                      {row.callerId}
                    </td>
                    <td data-label="Destination" className="font-mono text-xs">
                      {row.destination}
                    </td>
                    <td data-label="Duration" className="font-mono text-xs">
                      {row.durationSeconds}s
                    </td>
                    <td data-label="Status">
                      <StatusBadge variant="info" label={row.status} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
