"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowUpDown,
  Lock,
  Pencil,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import type {
  AuthorizedCallerIdEntry,
  SafeAccountOverview,
  SafeSipAccount,
  SpoofWavePlan,
} from "@/lib/spoofwave/types";

interface SipAccountsResponse {
  success: boolean;
  account: SafeAccountOverview;
  authorizedPool?: AuthorizedCallerIdEntry[];
  plans: SpoofWavePlan[];
  message?: string;
}

type SortKey = "id" | "username" | "mode" | "status";

export default function SipAccountsPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const tableCaptionId = useId();
  const planSelectId = useId();
  const searchInputId = useId();
  const callerModalTitleId = useId();
  const callerInputId = useId();
  const callerErrorId = useId();

  const callerModalRef = useRef<HTMLDialogElement>(null);

  const [account, setAccount] = useState<SafeAccountOverview | null>(null);
  const [authorizedPool, setAuthorizedPool] = useState<AuthorizedCallerIdEntry[]>([]);
  const [plans, setPlans] = useState<SpoofWavePlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("id");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmPlanOpen, setConfirmPlanOpen] = useState(false);
  const [updatingPlan, setUpdatingPlan] = useState(false);

  // Edit Caller ID modal state
  const [editingSipAccount, setEditingSipAccount] = useState<SafeSipAccount | null>(null);
  const [callerIdInput, setCallerIdInput] = useState("");
  const [callerIdError, setCallerIdError] = useState<string | null>(null);
  const [savingCallerId, setSavingCallerId] = useState(false);

  const fetchAccountsData = useCallback(
    async (forceRefresh = false) => {
      const res = await fetch(
        `/api/sip-accounts${forceRefresh ? "?refresh=1" : ""}`,
        { cache: "no-store" }
      );
      if (res.status === 401) {
        router.push("/login");
        return null;
      }
      const json = (await res.json()) as SipAccountsResponse;
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Failed to load SIP accounts.");
      }
      return json;
    },
    [router]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const json = await fetchAccountsData(true);
      if (!json) return;
      setAccount(json.account);
      setAuthorizedPool(json.authorizedPool ?? []);
      setPlans(json.plans ?? []);
      if (json.account.planId) {
        setSelectedPlanId(String(json.account.planId));
      }
      pushToast({
        tone: "success",
        title: "SIP accounts refreshed",
        detail: `${json.account.sipAccounts.length} SIP account(s) retrieved.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load SIP accounts.");
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let active = true;
    // Fetch fresh Caller ID and SIP status from SpoofWave on page load/refresh
    fetchAccountsData(true)
      .then((json) => {
        if (!active || !json) return;
        setAccount(json.account);
        setAuthorizedPool(json.authorizedPool ?? []);
        setPlans(json.plans ?? []);
        if (json.account.planId) {
          setSelectedPlanId(String(json.account.planId));
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load SIP accounts.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAccountsData]);

  useEffect(() => {
    const dialog = callerModalRef.current;
    if (!dialog) return;

    if (editingSipAccount && !dialog.open) {
      dialog.showModal();
    } else if (!editingSipAccount && dialog.open) {
      dialog.close();
      dialog.returnValue = "";
    }
  }, [editingSipAccount]);

  useEffect(() => {
    const dialog = callerModalRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      if (editingSipAccount) setEditingSipAccount(null);
    };

    const handleCancel = (e: Event) => {
      if (savingCallerId) {
        e.preventDefault();
        return;
      }
      setEditingSipAccount(null);
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("cancel", handleCancel);
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("cancel", handleCancel);
    };
  }, [editingSipAccount, savingCallerId]);

  const openEditCallerIdModal = (acc: SafeSipAccount) => {
    setEditingSipAccount(acc);
    setCallerIdInput(acc.callerId ? `+${acc.callerId}` : "");
    setCallerIdError(null);
  };

  const closeEditCallerIdModal = () => {
    if (savingCallerId) return;
    setEditingSipAccount(null);
    setCallerIdError(null);
  };

  const handleSaveCallerId = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingSipAccount) return;

    const cleaned = callerIdInput.trim().replace(/[\s().-]/g, "");
    const digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
    if (!/^[1-9][0-9]{6,14}$/.test(digits)) {
      setCallerIdError(
        "Enter a valid E.164 phone number with country code (7 to 15 digits, e.g. +12025550123)."
      );
      return;
    }

    setSavingCallerId(true);
    setCallerIdError(null);

    try {
      const res = await fetch("/api/sip-accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_caller_id",
          sip_account_id: editingSipAccount.id,
          callerid: `+${digits}`,
        }),
      });
      if (res.status === 401) {
        router.push("/login");
        return;
      }

      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        account?: SafeAccountOverview;
        authorizedPool?: AuthorizedCallerIdEntry[];
      };

      if (!res.ok || !json.success || !json.account) {
        throw new Error(json.message ?? "SpoofWave rejected the Caller ID update.");
      }

      setAccount(json.account);
      if (json.authorizedPool) {
        setAuthorizedPool(json.authorizedPool);
      }
      setEditingSipAccount(null);
      pushToast({
        tone: "success",
        title: "SIP Caller ID updated",
        detail:
          json.message ??
          `SIP #${editingSipAccount.id} Caller ID updated to +${digits}.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to update Caller ID.";
      setCallerIdError(msg);
      pushToast({
        tone: "error",
        title: "Caller ID update failed",
        detail: msg,
      });
    } finally {
      setSavingCallerId(false);
    }
  };

  const filteredAndSorted = useMemo(() => {
    const list = account?.sipAccounts ?? [];
    const term = search.trim().toLowerCase();
    const filtered = term
      ? list.filter(
          (acc) =>
            acc.username.toLowerCase().includes(term) ||
            acc.name.toLowerCase().includes(term) ||
            String(acc.id).includes(term) ||
            (acc.host ?? "").toLowerCase().includes(term) ||
            (acc.callerId ?? "").includes(term)
        )
      : list;

    const factor = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === "id") return factor * (a.id - b.id);
      if (sortKey === "status") return factor * ((a.status ?? -1) - (b.status ?? -1));
      if (sortKey === "mode") return factor * a.mode.localeCompare(b.mode);
      return factor * a.username.localeCompare(b.username);
    });
  }, [account, search, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const handlePlanSwitchConfirm = async () => {
    const planNum = Number.parseInt(selectedPlanId, 10);
    if (!Number.isInteger(planNum) || planNum < 1) return;
    setUpdatingPlan(true);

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
        throw new Error(json.message ?? "Failed to update billing plan.");
      }

      setAccount(json.account);
      setSelectedPlanId(String(json.account.planId ?? planNum));
      setConfirmPlanOpen(false);
      pushToast({
        tone: "success",
        title: "Billing plan updated",
        detail: json.message ?? `Active plan set to ${json.account.planName}.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Plan switch failed",
        detail: err instanceof Error ? err.message : "Could not update plan.",
      });
    } finally {
      setUpdatingPlan(false);
    }
  };

  const chosenPlanObj = plans.find((p) => String(p.id) === selectedPlanId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            SIP Account Management
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Owned SpoofWave SIP accounts, connection modes, codecs, and billing plan controls.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={loading || refreshing}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--mw-border-strong)] bg-[var(--mw-surface)] px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{refreshing ? "Syncing..." : "Refresh Accounts"}</span>
        </button>
      </div>

      <p role="status" className="visually-hidden">
        {loading ? "Loading SIP accounts." : ""}
      </p>

      {error && (
        <ProviderNotice
          tone="warning"
          title="Could not retrieve SIP accounts"
          description={error}
        />
      )}

      {/* Account Billing Plan & Security Posture */}
      {account && (
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="mw-card lg:col-span-2 rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <SlidersHorizontal className="h-4 w-4 text-sky-400" aria-hidden="true" />
              <h2>Active Account Billing Plan</h2>
            </div>
            <p className="mt-1 text-xs text-slate-300">
              Switching your main account billing plan applies across SpoofWave outbound routing via{" "}
              <code className="font-mono text-sky-300">POST /api/call</code> (requires{" "}
              <code className="font-mono">call:write</code>).
            </p>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label
                  htmlFor={planSelectId}
                  className="block text-xs font-medium text-slate-300"
                >
                  Select Billing Plan (Current:{" "}
                  <span className="font-semibold text-sky-300">
                    {account.planName ?? `Plan #${account.planId ?? "—"}`}
                  </span>
                  )
                </label>
                <select
                  id={planSelectId}
                  value={selectedPlanId}
                  onChange={(e) => setSelectedPlanId(e.target.value)}
                  disabled={plans.length === 0}
                  className="mw-select mt-1.5 w-full"
                >
                  {plans.length === 0 ? (
                    <option value={String(account.planId ?? "")}>
                      {account.planName ?? "Plans unavailable"}
                    </option>
                  ) : (
                    plans.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        #{p.id} — {p.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setConfirmPlanOpen(true)}
                disabled={
                  !selectedPlanId ||
                  selectedPlanId === String(account.planId) ||
                  plans.length === 0
                }
                className="min-h-12 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Switch Plan
              </button>
            </div>
          </section>

          <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Lock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2>Credential Protection</h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              SIP secrets returned by SpoofWave for dynamic trunks are stripped on the
              server and never sent in SIP Account API responses or stored in browser
              storage.
            </p>
            <p className="mt-3 text-xs font-mono text-slate-400">
              Balance: ${account.balance} USD
            </p>
          </section>
        </div>
      )}

      {/* Search & Accounts Table */}
      <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Server className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <h2 id={tableCaptionId} className="text-base font-semibold text-slate-100">
              Provisioned SIP Accounts ({filteredAndSorted.length})
            </h2>
          </div>

          <search className="w-full sm:w-72">
            <label htmlFor={searchInputId} className="visually-hidden">
              Filter SIP accounts
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search username, ID, host..."
                className="mw-input w-full pl-9"
              />
            </div>
          </search>
        </div>

        {loading ? (
          <div aria-busy="true" aria-hidden="true" className="mw-skeleton space-y-3 py-4">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="mw-skeleton-bar h-12 w-full" />
            ))}
          </div>
        ) : !account ? (
          <p className="py-8 text-center text-sm text-slate-300">
            No SIP account data available. Check your SpoofWave API configuration.
          </p>
        ) : filteredAndSorted.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-300">
            {account.sipAccounts.length === 0
              ? "Your SpoofWave account has 0 SIP accounts."
              : "No SIP accounts match your current search."}
          </p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="table-wrapper"
          >
            <table className="mw-table mw-table-stackable">
              <caption className="visually-hidden">
                Owned SpoofWave SIP accounts and configuration
              </caption>
              <thead>
                <tr>
                  <th
                    scope="col"
                    aria-sort={
                      sortKey === "id"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      aria-description="Sortable"
                      onClick={() => toggleSort("id")}
                    >
                      <span>ID</span>
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      sortKey === "username"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      aria-description="Sortable"
                      onClick={() => toggleSort("username")}
                    >
                      <span>Username / Name</span>
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </th>
                  <th
                    scope="col"
                    aria-sort={
                      sortKey === "mode"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      aria-description="Sortable"
                      onClick={() => toggleSort("mode")}
                    >
                      <span>Mode & Host</span>
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </th>
                  <th scope="col">Caller ID</th>
                  <th scope="col">Password</th>
                  <th scope="col">Codecs & NAT</th>
                  <th
                    scope="col"
                    aria-sort={
                      sortKey === "status"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      aria-description="Sortable"
                      onClick={() => toggleSort("status")}
                    >
                      <span>Status</span>
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredAndSorted.map((acc) => (
                  <tr key={acc.id}>
                    <th scope="row" data-label="ID" className="font-mono text-sky-300">
                      #{acc.id}
                    </th>
                    <td data-label="Username">
                      <div className="font-mono font-semibold text-slate-100">
                        {acc.username}
                      </div>
                      {acc.name !== acc.username && (
                        <div className="text-xs text-slate-400">{acc.name}</div>
                      )}
                    </td>
                    <td data-label="Mode & Host">
                      <div className="font-mono text-xs uppercase text-sky-300">
                        {acc.mode}
                      </div>
                      <div className="font-mono text-xs text-slate-300">
                        {acc.host ?? "—"}
                      </div>
                    </td>
                    <td data-label="Caller ID" className="font-mono text-xs">
                      {acc.callerId ? (
                        <span className="text-emerald-300">+{acc.callerId}</span>
                      ) : (
                        <span className="text-slate-400">Not set</span>
                      )}
                    </td>
                    <td data-label="Password">
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                        <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        <span>{acc.passwordDisplay}</span>
                      </span>
                    </td>
                    <td data-label="Codecs & NAT" className="text-xs text-slate-300 font-mono">
                      <div>{acc.codec ?? acc.allow ?? "Default"}</div>
                      <div className="text-slate-400">
                        NAT: {acc.nat ?? "—"} · Max: {acc.maxContacts ?? "—"}
                      </div>
                    </td>
                    <td data-label="Status">
                      <StatusBadge
                        variant={acc.status === 1 ? "success" : "neutral"}
                        label={acc.statusLabel}
                      />
                    </td>
                    <td data-label="Actions">
                      <button
                        type="button"
                        onClick={() => openEditCallerIdModal(acc)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/35 px-2.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-900/45"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit Caller ID</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmPlanOpen}
        title="Confirm Billing Plan Switch"
        description={`Switch your main SpoofWave account billing plan to "${
          chosenPlanObj?.name ?? selectedPlanId
        }" (#${selectedPlanId})?`}
        confirmLabel="Confirm Plan Switch"
        busy={updatingPlan}
        onConfirm={() => void handlePlanSwitchConfirm()}
        onCancel={() => setConfirmPlanOpen(false)}
      />

      <dialog
        ref={callerModalRef}
        aria-labelledby={callerModalTitleId}
        className="mw-modal"
      >
        <form onSubmit={handleSaveCallerId} noValidate className="p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1
                id={callerModalTitleId}
                className="text-lg font-semibold text-slate-50"
              >
                Edit Caller ID
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                Update the outbound Caller ID on SIP account{" "}
                <strong className="font-mono text-sky-300">
                  #{editingSipAccount?.id ?? "—"} (
                  {editingSipAccount?.username ?? "—"})
                </strong>{" "}
                via SpoofWave <code className="font-mono">POST /api/call</code>.
              </p>
            </div>
            <button
              type="button"
              disabled={savingCallerId}
              onClick={closeEditCallerIdModal}
              aria-label="Close dialog"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div>
            <label
              htmlFor={callerInputId}
              className="block text-xs font-medium text-slate-200"
            >
              Caller ID Phone Number (E.164){" "}
              <span aria-hidden="true" className="text-sky-400">
                *
              </span>
            </label>
            <input
              id={callerInputId}
              type="tel"
              inputMode="tel"
              required
              autoFocus
              pattern="^\+?[1-9][0-9]{6,14}$"
              value={callerIdInput}
              onChange={(e) => {
                setCallerIdInput(e.target.value);
                if (callerIdError) setCallerIdError(null);
              }}
              aria-invalid={callerIdError ? "true" : "false"}
              aria-describedby={callerIdError ? callerErrorId : undefined}
              placeholder="+12025550123"
              className="mw-input mt-1.5 w-full font-mono"
            />
            <p className="mt-1.5 text-[11px] text-slate-400">
              Current provider value:{" "}
              <span className="font-mono text-slate-200">
                {editingSipAccount?.callerId
                  ? `+${editingSipAccount.callerId}`
                  : "Not set"}
              </span>
            </p>
          </div>

          {authorizedPool.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-medium text-slate-300">
                Authorized Caller ID Pool (click to select):
              </p>
              <div className="flex flex-wrap gap-2">
                {authorizedPool.map((entry) => (
                  <button
                    key={entry.digits}
                    type="button"
                    disabled={savingCallerId}
                    onClick={() => {
                      setCallerIdInput(entry.formatted);
                      setCallerIdError(null);
                    }}
                    className="rounded-lg border border-sky-500/35 bg-sky-950/35 px-2.5 py-1 text-xs font-mono text-sky-200 hover:bg-sky-900/45 disabled:opacity-50"
                  >
                    {entry.formatted}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-xl border border-blue-500/30 bg-blue-950/20 p-3 text-xs leading-relaxed text-slate-300">
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0 text-sky-400"
              aria-hidden="true"
            />
            <span>
              SIP ownership is verified on the server before submitting{" "}
              <code className="font-mono text-slate-200">
                {"{ sip_account_id, callerid }"}
              </code>{" "}
              to SpoofWave. Only assign numbers you own or are authorized to use;
              SpoofWave&apos;s response determines whether the assignment succeeds.
            </span>
          </div>

          {callerIdError && (
            <p
              id={callerErrorId}
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3 py-2.5 text-xs text-rose-200"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                aria-hidden="true"
              />
              <span>{callerIdError}</span>
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-3 pt-1">
            <button
              type="button"
              disabled={savingCallerId}
              onClick={closeEditCallerIdModal}
              className="min-h-11 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCallerId}
              className="min-h-11 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {savingCallerId ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
