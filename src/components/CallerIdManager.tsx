"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  BadgeCheck,
  DatabaseZap,
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderNotice } from "@/components/ProviderNotice";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassCard } from "@/components/ui/GlassCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { SkeletonRows } from "@/components/ui/Skeleton";
import {
  resolveAutoCallerIdForSipAccount,
  type CallerIdInventoryItem,
  type CallerIdVerificationStatus,
} from "@/lib/caller-id-policy";
import type { SafeAccountOverview } from "@/lib/spoofwave/types";

interface CallerIdsApiResponse {
  success: boolean;
  account: SafeAccountOverview | null;
  providerError?: string | null;
  inventory: CallerIdInventoryItem[];
  envAllowlistCount: number;
  storageInfo: {
    mode: string;
    maxEntries: number;
    persistenceNote: string;
  };
  providerVerificationSupported: boolean;
  providerVerificationGap: string;
  message?: string;
}

interface CallerIdManagerProps {
  mode: "page" | "modal";
  onInventoryChange?: (
    inventory: CallerIdInventoryItem[],
    account: SafeAccountOverview | null
  ) => void;
  onCloseModal?: () => void;
}

function renderVerificationBadge(status: CallerIdVerificationStatus) {
  switch (status) {
    case "verified":
      return <StatusBadge variant="success" label="Verified by SpoofWave" />;
    case "provider_assigned":
      return (
        <div className="space-y-1">
          <StatusBadge
            variant="success"
            label="No extra verification needed"
            className="whitespace-normal text-left sm:whitespace-nowrap"
          />
          <p className="text-[11px] text-slate-400">
            Assigned by SIP account · SpoofWave does not confirm independent
            ownership verification.
          </p>
        </div>
      );
    case "allowlisted_unverified":
      return (
        <StatusBadge
          variant="info"
          label="Pre-listed · Assign to SIP"
        />
      );
    default:
      return <StatusBadge variant="warning" label="Unassigned · Blocked" />;
  }
}

function renderOriginBadges(sources: CallerIdInventoryItem["sources"]) {
  const isSaved = sources.includes("saved_ui");
  const isProvider =
    sources.includes("owned_sip_account") || sources.includes("account_default");
  const isEnv = sources.includes("env_allowlist");

  return (
    <div className="flex flex-wrap justify-end gap-1.5 sm:justify-start min-w-0">
      {isProvider && <StatusBadge variant="info" label="Assigned by SIP account" />}
      {isSaved && <StatusBadge variant="neutral" label="Dashboard Saved" />}
      {isEnv && <StatusBadge variant="success" label="Env Allowlist" />}
    </div>
  );
}

export function CallerIdManager({
  mode,
  onInventoryChange,
  onCloseModal,
}: CallerIdManagerProps) {
  const router = useRouter();
  const { pushToast } = useToast();

  const tableCaptionId = useId();
  const accountsCaptionId = useId();
  const targetSipSelectId = useId();
  const modalTitleId = useId();
  const labelInputId = useId();
  const numberInputId = useId();
  const formSipSelectId = useId();
  const formErrorId = useId();

  const formDialogRef = useRef<HTMLDialogElement>(null);
  const onInventoryChangeRef = useRef(onInventoryChange);
  useEffect(() => {
    onInventoryChangeRef.current = onInventoryChange;
  }, [onInventoryChange]);

  const [data, setData] = useState<CallerIdsApiResponse | null>(null);
  const [targetSipId, setTargetSipId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add / Edit state
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CallerIdInventoryItem | null>(
    null
  );
  const [labelValue, setLabelValue] = useState("");
  const [numberValue, setNumberValue] = useState("");
  const [formSipId, setFormSipId] = useState<string>("");
  const [formError, setFormError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);

  // Delete & Set Default confirmations
  const [deleteTarget, setDeleteTarget] =
    useState<CallerIdInventoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [defaultTarget, setDefaultTarget] =
    useState<CallerIdInventoryItem | null>(null);
  const [settingDefault, setSettingDefault] = useState(false);

  const fetchCallerIdsData = useCallback(
    async (forceRefresh = false) => {
      const res = await fetch(
        `/api/caller-ids${forceRefresh ? "?refresh=1" : ""}`,
        { cache: "no-store" }
      );
      if (res.status === 401) {
        router.push("/login");
        return null;
      }
      const json = (await res.json()) as CallerIdsApiResponse;
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Failed to load Caller IDs.");
      }
      return json;
    },
    [router]
  );

  useEffect(() => {
    let active = true;
    // Always sync live assigned Caller IDs from SpoofWave on page load/refresh
    fetchCallerIdsData(true)
      .then((json) => {
        if (!active || !json) return;
        setData(json);
        onInventoryChangeRef.current?.(json.inventory, json.account);
        if (json.account && json.account.sipAccounts.length > 0) {
          setTargetSipId(
            (prev) => prev || String(json.account!.sipAccounts[0].id)
          );
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load Caller IDs."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchCallerIdsData]);

  // Only open native <dialog> for Add/Edit when running in full-page mode
  useEffect(() => {
    if (mode !== "page") return;
    const dialog = formDialogRef.current;
    if (!dialog) return;
    if (formOpen && !dialog.open) {
      dialog.showModal();
    } else if (!formOpen && dialog.open) {
      dialog.close();
      dialog.returnValue = "";
    }
  }, [formOpen, mode]);

  useEffect(() => {
    if (mode !== "page") return;
    const dialog = formDialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.returnValue = "";
      if (formOpen) setFormOpen(false);
    };
    const onCancel = (e: Event) => {
      if (savingForm) {
        e.preventDefault();
        return;
      }
      setFormOpen(false);
    };
    dialog.addEventListener("close", onClose);
    dialog.addEventListener("cancel", onCancel);
    return () => {
      dialog.removeEventListener("close", onClose);
      dialog.removeEventListener("cancel", onCancel);
    };
  }, [formOpen, savingForm, mode]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const json = await fetchCallerIdsData(true);
      if (!json) return;
      setData(json);
      onInventoryChange?.(json.inventory, json.account);
      pushToast({
        tone: "success",
        title: "Refreshed from SpoofWave",
        detail: `${json.inventory.length} Caller ID record(s) synchronized.`,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to refresh Caller IDs."
      );
    } finally {
      setRefreshing(false);
    }
  };

  const openAddForm = () => {
    setEditingItem(null);
    setLabelValue("");
    setNumberValue("");
    const defaultSip =
      targetSipId ||
      (data?.account?.sipAccounts?.[0]
        ? String(data.account.sipAccounts[0].id)
        : "");
    setFormSipId(defaultSip);
    setFormError(null);
    setDeleteTarget(null);
    setDefaultTarget(null);
    setFormOpen(true);
  };

  const openEditForm = (item: CallerIdInventoryItem) => {
    setEditingItem(item);
    setLabelValue(item.label);
    setNumberValue(item.formatted);
    const assignedSip =
      item.assignedSipAccountIds[0] !== undefined
        ? String(item.assignedSipAccountIds[0])
        : targetSipId ||
          (data?.account?.sipAccounts?.[0]
            ? String(data.account.sipAccounts[0].id)
            : "");
    setFormSipId(assignedSip);
    setFormError(null);
    setDeleteTarget(null);
    setDefaultTarget(null);
    setFormOpen(true);
  };

  const handleFormSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const trimmedLabel = labelValue.trim();
    const cleaned = numberValue.trim().replace(/[\s().-]/g, "");
    const withoutPlus = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
    const sipNum = Number.parseInt(formSipId, 10);

    if (!/^[1-9][0-9]{6,14}$/.test(withoutPlus)) {
      setFormError(
        "Enter 7 to 15 international E.164 digits with country code (e.g. +12025550123)."
      );
      return;
    }
    if (!trimmedLabel || trimmedLabel.length > 40) {
      setFormError("Enter a display name between 1 and 40 characters.");
      return;
    }

    const isEdit = Boolean(editingItem);
    const numberChanged = isEdit && editingItem!.digits !== withoutPlus;
    if ((!isEdit || numberChanged) && (!Number.isInteger(sipNum) || sipNum < 1)) {
      setFormError("Select a SIP account to assign this Caller ID via SpoofWave.");
      return;
    }

    setSavingForm(true);
    try {
      const res = await fetch("/api/caller-ids", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit
            ? {
                action: "edit",
                id: editingItem!.id,
                number: `+${withoutPlus}`,
                label: trimmedLabel,
                ...(Number.isInteger(sipNum) && sipNum >= 1
                  ? { sip_account_id: sipNum }
                  : {}),
              }
            : {
                action: "create_and_assign",
                number: `+${withoutPlus}`,
                label: trimmedLabel,
                sip_account_id: sipNum,
              }
        ),
      });

      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        account?: SafeAccountOverview | null;
        inventory?: CallerIdInventoryItem[];
      };

      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "SpoofWave could not assign this Caller ID.");
      }

      const nextInventory = json.inventory ?? data?.inventory ?? [];
      const nextAccount =
        json.account !== undefined ? json.account : data?.account ?? null;
      setData((prev) =>
        prev
          ? {
              ...prev,
              account: nextAccount,
              inventory: nextInventory,
            }
          : prev
      );
      onInventoryChange?.(nextInventory, nextAccount);
      setFormOpen(false);
      pushToast({
        tone: "success",
        title: isEdit ? "Caller ID updated" : "Caller ID assigned & saved",
        detail:
          json.message ?? `+${withoutPlus} ("${trimmedLabel}") assigned on SIP #${sipNum}.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to assign Caller ID.";
      setFormError(msg);
    } finally {
      setSavingForm(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/caller-ids", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deleteTarget.id }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        inventory?: CallerIdInventoryItem[];
      };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Failed to delete Caller ID.");
      }

      const nextInventory = json.inventory ?? [];
      setData((prev) => (prev ? { ...prev, inventory: nextInventory } : prev));
      onInventoryChange?.(nextInventory, data?.account ?? null);
      pushToast({
        tone: "success",
        title: "Caller ID deleted",
        detail: `${deleteTarget.formatted} removed from Dashboard Saved entries.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Delete failed",
        detail:
          err instanceof Error ? err.message : "Could not delete Caller ID.",
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleSetDefaultConfirm = async () => {
    if (!defaultTarget) return;
    setSettingDefault(true);
    try {
      const sipNum = targetSipId ? Number.parseInt(targetSipId, 10) : undefined;
      const res = await fetch("/api/caller-ids", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_default",
          id: defaultTarget.id,
          ...(sipNum ? { sip_account_id: sipNum } : {}),
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        account?: SafeAccountOverview | null;
        inventory?: CallerIdInventoryItem[];
      };
      if (!res.ok || !json.success) {
        throw new Error(json.message ?? "Failed to set default Caller ID.");
      }

      const nextAccount =
        json.account !== undefined ? json.account : data?.account ?? null;
      const nextInventory = json.inventory ?? data?.inventory ?? [];
      setData((prev) =>
        prev
          ? {
              ...prev,
              account: nextAccount,
              inventory: nextInventory,
            }
          : prev
      );
      onInventoryChange?.(nextInventory, nextAccount);
      pushToast({
        tone: "success",
        title: "Default Caller ID updated",
        detail: json.message ?? `${defaultTarget.formatted} set as default.`,
      });
      setDefaultTarget(null);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Cannot set as default",
        detail: err instanceof Error ? err.message : "Request rejected.",
      });
      setDefaultTarget(null);
    } finally {
      setSettingDefault(false);
    }
  };

  const inventory = data?.inventory ?? [];
  const sipAccounts = data?.account?.sipAccounts ?? [];
  const selectedSipObj =
    sipAccounts.find((a) => String(a.id) === targetSipId) ??
    sipAccounts[0] ??
    null;
  const activeCallerForSip = resolveAutoCallerIdForSipAccount({
    inventory,
    sipAccount: selectedSipObj,
    accountCallerId: data?.account?.callerId ?? null,
  });

  const renderFormBody = (isInline: boolean) => (
    <form
      onSubmit={handleFormSubmit}
      noValidate
      className={
        isInline
          ? "mw-glass-well rounded-xl border border-blue-400/35 p-4 space-y-4"
          : "p-6 space-y-6"
      }
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 id={modalTitleId} className="text-base font-semibold text-slate-50">
            {editingItem ? "Edit & Reassign Caller ID" : "Add & Assign Caller ID"}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-300">
            {editingItem ? (
              <>
                Update the display name, or change the Caller ID number by
                submitting the assignment to your selected SIP account via
                SpoofWave.
              </>
            ) : (
              <>
                Enter a Caller ID you own or are authorized to use and select an
                owned SIP account. SpoofWave determines whether the assignment is
                permitted before MyWave saves it.
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={savingForm}
          onClick={() => setFormOpen(false)}
          aria-label="Close form"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor={numberInputId}
            className="block text-xs font-medium text-slate-200"
          >
            Phone Number (E.164){" "}
            <span aria-hidden="true" className="text-sky-400">
              *
            </span>
          </label>
          <input
            id={numberInputId}
            type="tel"
            inputMode="tel"
            required
            autoFocus
            pattern="^\+?[1-9][0-9]{6,14}$"
            value={numberValue}
            onChange={(e) => {
              setNumberValue(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="+12025550123"
            className="mw-input mt-1.5 w-full font-mono"
          />
        </div>

        <div>
          <label
            htmlFor={labelInputId}
            className="block text-xs font-medium text-slate-200"
          >
            Display Name <span aria-hidden="true" className="text-sky-400">*</span>
          </label>
          <input
            id={labelInputId}
            type="text"
            required
            maxLength={40}
            value={labelValue}
            onChange={(e) => {
              setLabelValue(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="e.g. Support Desk, Main Line"
            className="mw-input mt-1.5 w-full"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor={formSipSelectId}
          className="block text-xs font-medium text-slate-200"
        >
          SIP Account{" "}
          <span aria-hidden="true" className="text-sky-400">
            *
          </span>
        </label>
        <select
          id={formSipSelectId}
          value={formSipId}
          onChange={(e) => {
            setFormSipId(e.target.value);
            if (formError) setFormError(null);
          }}
          disabled={sipAccounts.length === 0 || savingForm}
          className="mw-select mt-1.5 w-full"
        >
          {sipAccounts.length === 0 ? (
            <option value="">No SIP accounts loaded from SpoofWave</option>
          ) : (
            sipAccounts.map((acc) => (
              <option key={acc.id} value={String(acc.id)}>
                #{acc.id} — {acc.username} (
                {acc.callerId ? `current: +${acc.callerId}` : "unset"})
              </option>
            ))
          )}
        </select>
        {editingItem && (
          <p className="mt-1 text-[11px] text-slate-400">
            Changing the phone number will assign it to the selected SIP account
            through SpoofWave.
          </p>
        )}
      </div>

      {formError && (
        <p
          id={formErrorId}
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3 py-2.5 text-xs text-rose-200"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
            aria-hidden="true"
          />
          <span>{formError}</span>
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-3">
        <button
          type="button"
          disabled={savingForm}
          onClick={() => setFormOpen(false)}
          className="min-h-10 rounded-xl border border-[var(--mw-border-strong)] bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={savingForm || (!editingItem && sipAccounts.length === 0)}
          className="min-h-10 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
        >
          {savingForm
            ? "Assigning..."
            : editingItem
              ? "Save Changes"
              : "Save and Assign"}
        </button>
      </div>
    </form>
  );

  return (
    <div className="space-y-8 min-w-0">
      {/* Header Row */}
      {mode === "page" ? (
        <PageHeader
          breadcrumbs={[
            { label: "MyWave", href: "/" },
            { label: "Voice & Trunks" },
            { label: "Caller IDs" },
          ]}
          title="Caller ID Management"
          subtitle="Add, edit, delete, refresh from SpoofWave, and set authorized defaults."
          actions={
            <>
              <Button variant="primary" size="md" onClick={openAddForm}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add Caller ID</span>
              </Button>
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
                <span>{refreshing ? "Syncing..." : "Refresh from SpoofWave"}</span>
              </Button>
            </>
          }
        />
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="mw-type-section">Manage Caller IDs</h2>
              <Link
                href="/caller-ids"
                onClick={onCloseModal}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--mw-accent-bright)] hover:text-cyan-200"
              >
                <span>Full Page</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <p className="mw-type-supporting-sm mt-1">
              Add, edit, delete, refresh from SpoofWave, and set authorized defaults.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="md" onClick={openAddForm}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Caller ID</span>
            </Button>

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
              <span>{refreshing ? "Syncing..." : "Refresh from SpoofWave"}</span>
            </Button>

            {onCloseModal && (
              <button
                type="button"
                onClick={onCloseModal}
                aria-label="Close Caller ID manager"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--mw-border-strong)] bg-white/[0.045] text-[var(--mw-text-secondary)] hover:bg-white/[0.09] hover:text-[var(--mw-text)]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Inline Add/Edit & Confirmations when inside modal mode (avoids nested <dialog>) */}
      {mode === "modal" && formOpen && renderFormBody(true)}

      {mode === "modal" && deleteTarget && (
        <div
          role="alertdialog"
          aria-label="Confirm delete Caller ID"
          className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-400"
              aria-hidden="true"
            />
            <p className="text-xs leading-relaxed text-rose-100">
              Delete saved Caller ID <strong>{deleteTarget.label}</strong> (
              <span className="font-mono">{deleteTarget.formatted}</span>)?
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="min-h-9 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDeleteConfirm()}
              className="min-h-9 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              {deleting ? "Deleting..." : "Confirm Delete"}
            </button>
          </div>
        </div>
      )}

      {mode === "modal" && defaultTarget && (
        <div
          role="alertdialog"
          aria-label="Confirm set default Caller ID"
          className="rounded-xl border border-sky-500/40 bg-sky-950/30 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs leading-relaxed text-sky-100">
            Set <strong className="font-mono">{defaultTarget.formatted}</strong>{" "}
            (&ldquo;{defaultTarget.label}&rdquo;) as your default Caller ID
            {targetSipId ? ` on SIP #${targetSipId}` : ""}?
          </p>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              disabled={settingDefault}
              onClick={() => setDefaultTarget(null)}
              className="min-h-9 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={settingDefault}
              onClick={() => void handleSetDefaultConfirm()}
              className="min-h-9 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              {settingDefault ? "Updating..." : "Confirm Default"}
            </button>
          </div>
        </div>
      )}

      {mode === "page" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ProviderNotice
            tone="info"
            title="SIP Caller ID Assignment Rules"
            description={
              data?.providerVerificationGap ??
              "Assigning a Caller ID submits your number directly to your owned SpoofWave SIP account so SpoofWave determines whether it is permitted. Confirmed entries display 'Assigned by SIP account' and 'No extra verification needed'."
            }
            details={[
              "Only numbers actually assigned on your SpoofWave SIP account are permitted in Calling.",
              "Optional MYWAVE_AUTHORIZED_CALLER_IDS env entries appear as pre-listed options, without being required before trying an assignment.",
            ]}
          />

          <aside className="mw-glass-panel min-w-0 rounded-2xl border p-4 text-slate-100">
            <div className="flex items-start gap-3 min-w-0">
              <DatabaseZap
                className="mt-0.5 h-5 w-5 shrink-0 text-sky-400"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">
                  V1 No-Database Storage (Signed Cookie)
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-300 [overflow-wrap:anywhere]">
                  {data?.storageInfo?.persistenceNote ??
                    "Saved Caller IDs are stored in an HMAC-SHA256 signed HTTP-only cookie without a database. Data persists across Vercel cold starts on this browser (up to 25 entries / ~4 KB) and does not sync across separate browsers or devices."}
                </p>
              </div>
            </div>
          </aside>
        </div>
      )}

      {error && (
        <ProviderNotice
          tone="warning"
          title="Could not load Caller IDs"
          description={error}
        />
      )}

      {data?.providerError && !error && (
        <ProviderNotice
          tone="info"
          title="SpoofWave Account Sync Note"
          description={data.providerError}
        />
      )}

      {/* Management Table */}
      <GlassCard elevation="elevated" padding="default" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <BadgeCheck className="h-5 w-5 text-sky-400 shrink-0" aria-hidden="true" />
            <h2
              id={tableCaptionId}
              className="mw-type-card-title min-w-0"
            >
              Saved & Authorized Caller IDs ({inventory.length})
            </h2>
          </div>

          {sipAccounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <label
                htmlFor={targetSipSelectId}
                className="text-xs font-medium text-slate-300 whitespace-nowrap"
              >
                Target SIP Account:
              </label>
              <select
                id={targetSipSelectId}
                value={targetSipId}
                onChange={(e) => setTargetSipId(e.target.value)}
                className="mw-select min-h-10 min-w-0 max-w-full flex-1 sm:flex-initial py-1.5 text-xs"
              >
                {sipAccounts.map((acc) => (
                  <option key={acc.id} value={String(acc.id)}>
                    #{acc.id} — {acc.username}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {!loading && (
          <div className="mw-glass-well min-w-0 rounded-xl border border-[var(--mw-border-strong)] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-xs min-w-0 flex-1">
              <span className="font-semibold text-slate-300">
                Active Caller ID{selectedSipObj ? ` (SIP #${selectedSipObj.id})` : ""}:
              </span>
              {activeCallerForSip ? (
                <>
                  <span className="font-mono font-semibold text-sky-300">
                    {activeCallerForSip.formatted}
                  </span>
                  <span className="text-slate-200 font-medium [overflow-wrap:anywhere]">
                    — {activeCallerForSip.label}
                  </span>
                  <StatusBadge
                    variant="success"
                    label="Assigned by SIP account · No extra verification needed"
                  />
                </>
              ) : (
                <span className="text-amber-300">
                  No provider-permitted Caller ID assigned to this SIP account
                </span>
              )}
            </div>
            {activeCallerForSip && (
              <button
                type="button"
                onClick={() => openEditForm(activeCallerForSip)}
                className="inline-flex min-h-8 items-center gap-1.5 self-start sm:self-auto rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-slate-800"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>Edit Caller ID</span>
              </button>
            )}
          </div>
        )}

        {loading ? (
          <SkeletonRows rows={3} />
        ) : inventory.length === 0 ? (
          <EmptyState
            icon={BadgeCheck}
            title="No saved Caller IDs yet"
            description="Click Add Caller ID above to save an E.164 phone number and custom label directly from the dashboard."
            action={
              <Button variant="primary" size="sm" onClick={openAddForm}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add Caller ID</span>
              </Button>
            }
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="table-wrapper"
          >
            <table className="mw-table mw-table-stackable">
              <caption className="visually-hidden">
                Saved and authorized Caller IDs management table
              </caption>
              <thead>
                <tr>
                  <th scope="col">Display Name</th>
                  <th scope="col">Phone Number</th>
                  <th scope="col">Permission Status</th>
                  <th scope="col">Origin</th>
                  <th scope="col">Active / Default</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {inventory.map((item) => {
                  const isSavedUi = item.sources.includes("saved_ui");
                  const isActiveHere =
                    Boolean(activeCallerForSip) &&
                    item.digits === activeCallerForSip!.digits;
                  return (
                    <tr key={item.id}>
                      <th scope="row" data-label="Display Name" className="font-medium">
                        <div className="text-slate-100">{item.label}</div>
                      </th>
                      <td
                        data-label="Phone Number"
                        className="font-mono font-semibold text-sky-300"
                      >
                        {item.formatted}
                      </td>
                      <td data-label="Permission Status">
                        {renderVerificationBadge(item.verificationStatus)}
                      </td>
                      <td data-label="Origin">
                        {renderOriginBadges(item.sources)}
                      </td>
                      <td data-label="Active / Default">
                        {isActiveHere ? (
                          <StatusBadge variant="success" label="Active Default" />
                        ) : item.isDefault ? (
                          <StatusBadge variant="info" label="Default" />
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td data-label="Actions">
                        <div className="flex flex-wrap items-center justify-end gap-2 sm:justify-start">
                          <button
                            type="button"
                            onClick={() => openEditForm(item)}
                            title="Edit display name or reassign phone number via SpoofWave"
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--mw-border-strong)] bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            disabled={!isSavedUi}
                            onClick={() => setDeleteTarget(item)}
                            title={
                              isSavedUi
                                ? item.providerAssigned
                                  ? "Remove custom display name (provider number stays synced from SpoofWave)"
                                  : "Delete saved Caller ID"
                                : "Provider-assigned / server env entries stay synced automatically"
                            }
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/40 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </button>

                          <button
                            type="button"
                            disabled={!item.eligibleForSipDefault || item.isDefault}
                            onClick={() => setDefaultTarget(item)}
                            title={
                              !item.eligibleForSipDefault
                                ? "Blocked: arbitrary or unauthorized numbers cannot be set as active outbound default"
                                : item.isDefault
                                  ? "Already active default"
                                  : "Set as default outbound Caller ID"
                            }
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-950/35 px-2.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-900/45 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Star className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {item.isDefault ? "Default" : "Set as Default"}
                            </span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Current SIP Account Assignments from SpoofWave (Full Page Mode) */}
      {mode === "page" && (
        <section className="mw-card rounded-2xl border border-[var(--mw-border)] bg-[var(--mw-surface)] p-5 space-y-4">
          <h2
            id={accountsCaptionId}
            className="text-base font-semibold text-slate-100"
          >
            Current Caller IDs per Owned SIP Account
          </h2>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={accountsCaptionId}
            className="table-wrapper"
          >
            <table className="mw-table mw-table-stackable">
              <caption className="visually-hidden">
                Current outbound Caller ID configured on each SIP account
              </caption>
              <thead>
                <tr>
                  <th scope="col">SIP Account</th>
                  <th scope="col">Mode</th>
                  <th scope="col">Provider Caller ID</th>
                  <th scope="col">Account Status</th>
                </tr>
              </thead>
              <tbody>
                {sipAccounts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="py-6 text-center text-sm text-slate-300"
                    >
                      No SIP accounts loaded.
                    </td>
                  </tr>
                ) : (
                  sipAccounts.map((acc) => (
                    <tr key={acc.id}>
                      <th scope="row" data-label="SIP Account" className="font-mono">
                        {acc.username} (#{acc.id})
                      </th>
                      <td
                        data-label="Mode"
                        className="font-mono text-xs uppercase text-sky-300"
                      >
                        {acc.mode}
                      </td>
                      <td data-label="Provider Caller ID" className="font-mono">
                        {acc.callerId ? (
                          <span className="text-sky-300">+{acc.callerId}</span>
                        ) : (
                          <span className="text-slate-400">Not set</span>
                        )}
                      </td>
                      <td data-label="Account Status">
                        <StatusBadge
                          variant={acc.status === 1 ? "success" : "neutral"}
                          label={acc.statusLabel}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Native Modal Dialogs for Full-Page Mode */}
      {mode === "page" && (
        <>
          <dialog
            ref={formDialogRef}
            aria-labelledby={modalTitleId}
            className="mw-modal"
          >
            {renderFormBody(false)}
          </dialog>

          <ConfirmDialog
            open={Boolean(deleteTarget)}
            tone="warning"
            title="Delete Saved Caller ID"
            description={
              deleteTarget
                ? `Remove "${deleteTarget.label}" (${deleteTarget.formatted}) from your saved Caller IDs?`
                : ""
            }
            confirmLabel="Delete Caller ID"
            busy={deleting}
            onConfirm={() => void handleDeleteConfirm()}
            onCancel={() => setDeleteTarget(null)}
          />

          <ConfirmDialog
            open={Boolean(defaultTarget)}
            title="Set Default Outbound Caller ID"
            description={
              defaultTarget
                ? `Set ${defaultTarget.formatted} ("${defaultTarget.label}") as your default Caller ID${
                    targetSipId ? ` and apply it to SIP account #${targetSipId}` : ""
                  }?`
                : ""
            }
            confirmLabel="Set as Default"
            busy={settingDefault}
            onConfirm={() => void handleSetDefaultConfirm()}
            onCancel={() => setDefaultTarget(null)}
          />
        </>
      )}
    </div>
  );
}
