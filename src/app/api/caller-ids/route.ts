import crypto from "node:crypto";
import { cookies } from "next/headers";
import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import {
  CALLER_IDS_COOKIE_NAME,
  createSavedCallerIdRecord,
  deleteSavedCallerIdRecord,
  getCallerIdsCookieOptions,
  MAX_SAVED_CALLER_IDS,
  mergeCallerIdInventory,
  signSavedCallerIds,
  updateSavedCallerIdRecord,
  verifySavedCallerIdsToken,
  type SavedCallerIdRecord,
} from "@/lib/caller-id-store";
import {
  getAuthorizedCallerIdsFromEnv,
  getEnvConfigStatus,
  getSessionSecret,
} from "@/lib/env";
import { safeLog } from "@/lib/logger";
import {
  assignAuthorizedCallerId,
  buildAuthorizedCallerIdPool,
  fetchCallAccount,
} from "@/lib/spoofwave/client";
import type { SafeAccountOverview } from "@/lib/spoofwave/types";
import {
  validateCallerIdLabel,
  validateE164Digits,
  validatePositiveInt,
} from "@/lib/validation";

const STORAGE_INFO = {
  mode: "signed_http_only_cookie" as const,
  maxEntries: MAX_SAVED_CALLER_IDS,
  persistenceNote:
    "V1 uses an HMAC-SHA256 signed HTTP-only cookie without a database. Saved Caller IDs persist across reloads and Vercel serverless cold starts within this browser, up to 25 entries (~4 KB limit), and do not sync across different browsers or devices.",
};

const PROVIDER_VERIFICATION_GAP =
  "Assigning a Caller ID submits your number directly to your owned SpoofWave SIP account so SpoofWave determines whether it is permitted. Confirmed assignments are labeled 'Assigned by SIP account' with 'No extra verification needed' inside MyWave (SpoofWave does not expose independent ownership OTP verification).";

async function readSavedRecordsFromCookie(): Promise<SavedCallerIdRecord[]> {
  const secret = getSessionSecret();
  if (!secret) return [];
  const store = await cookies();
  const raw = store.get(CALLER_IDS_COOKIE_NAME)?.value;
  return verifySavedCallerIdsToken(raw, secret);
}

async function tryLoadOverview(forceRefresh = false): Promise<{
  overview: SafeAccountOverview | null;
  providerError: string | null;
}> {
  if (!getEnvConfigStatus().readyForProvider) {
    return {
      overview: null,
      providerError:
        "SPOOFWAVE_API_KEY is not configured. Saved Caller ID management still works locally; connect your API key to sync owned SIP accounts.",
    };
  }
  try {
    const { overview } = await fetchCallAccount({ forceRefresh });
    return { overview, providerError: null };
  } catch (err) {
    return {
      overview: null,
      providerError:
        err instanceof Error ? err.message : "Could not reach SpoofWave account API.",
    };
  }
}

function attachSignedCallerIdsCookie(
  response: ReturnType<typeof jsonNoStore>,
  records: SavedCallerIdRecord[]
) {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("SESSION_SECRET is required to store signed Caller IDs.");
  }
  const signed = signSavedCallerIds(records, secret);
  const opts = getCallerIdsCookieOptions();
  response.cookies.set(opts.name, signed, {
    httpOnly: opts.httpOnly,
    sameSite: opts.sameSite,
    secure: opts.secure,
    path: opts.path,
    maxAge: opts.maxAge,
  });
  return response;
}

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "caller-ids" });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  const [savedRecords, { overview, providerError }] = await Promise.all([
    readSavedRecordsFromCookie(),
    tryLoadOverview(forceRefresh),
  ]);

  const envAllowlist = getAuthorizedCallerIdsFromEnv();
  const inventory = mergeCallerIdInventory({
    savedRecords,
    overview,
    envAllowlist,
  });

  return jsonNoStore({
    success: true,
    account: overview,
    providerError,
    inventory,
    authorizedPool: overview ? buildAuthorizedCallerIdPool(overview) : [],
    envAllowlistCount: envAllowlist.length,
    storageInfo: STORAGE_INFO,
    providerVerificationSupported: false,
    providerVerificationGap: PROVIDER_VERIFICATION_GAP,
  });
}

export async function POST(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "caller-ids-write",
    rateLimitMax: 30,
  });
  if (!guard.ok) return guard.response;

  let body: {
    action?: unknown;
    number?: unknown;
    label?: unknown;
    sip_account_id?: unknown;
    callerid?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  // Assign existing or newly entered authorized Caller ID directly to an owned SIP account via SpoofWave
  if (
    body.action === "create_and_assign" ||
    body.action === "assign" ||
    body.sip_account_id !== undefined ||
    body.callerid !== undefined
  ) {
    const sipCheck = validatePositiveInt(body.sip_account_id, "sip_account_id");
    if (!sipCheck.valid || !sipCheck.value) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_sip_account_id",
          message: sipCheck.error ?? "Select a valid target SIP account.",
        },
        { status: 400 }
      );
    }

    const rawPhone = body.number !== undefined ? body.number : body.callerid;
    const cidCheck = validateE164Digits(rawPhone);
    if (!cidCheck.valid || !cidCheck.digits) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_number",
          message: cidCheck.error ?? "Invalid E.164 phone number format.",
        },
        { status: 400 }
      );
    }

    const hasCustomLabel = body.label !== undefined && String(body.label).trim().length > 0;
    const labelCheck = hasCustomLabel
      ? validateCallerIdLabel(body.label)
      : { valid: true as const, value: `SIP #${sipCheck.value} Caller ID` };
    if (!labelCheck.valid || !labelCheck.value) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_label",
          message: labelCheck.error ?? "Invalid Caller ID display name.",
        },
        { status: 400 }
      );
    }

    let result;
    try {
      result = await assignAuthorizedCallerId({
        sipAccountId: sipCheck.value,
        callerIdInput: cidCheck.digits,
      });
    } catch (err) {
      return handleRouteError(err);
    }

    const existing = await readSavedRecordsFromCookie();
    const envAllowlist = getAuthorizedCallerIdsFromEnv();
    const authorizedSet = new Set<string>(envAllowlist);
    for (const entry of result.authorizedPool) {
      authorizedSet.add(entry.digits);
    }

    let nextRecords: SavedCallerIdRecord[];
    let savedRecord: SavedCallerIdRecord;
    const existingMatch = existing.find((r) => r.digits === cidCheck.digits);

    if (existingMatch) {
      const updatedExisting = updateSavedCallerIdRecord({
        id: existingMatch.id,
        digits: cidCheck.digits,
        label: labelCheck.value,
        existing,
        isAuthorizedNumber: (d) => authorizedSet.has(d),
      });
      if (!updatedExisting.ok) {
        return jsonNoStore(
          { success: false, error: "caller_id_save_failed", message: updatedExisting.error },
          { status: updatedExisting.status }
        );
      }
      nextRecords = updatedExisting.records.map((r) => ({
        ...r,
        isDefault: r.id === updatedExisting.record.id,
      }));
      savedRecord = { ...updatedExisting.record, isDefault: true };
    } else {
      const created = createSavedCallerIdRecord({
        digits: cidCheck.digits,
        label: labelCheck.value,
        existing,
      });
      if (!created.ok) {
        return jsonNoStore(
          { success: false, error: "caller_id_create_failed", message: created.error },
          { status: created.status }
        );
      }
      nextRecords = created.records.map((r) => ({
        ...r,
        isDefault: r.id === created.record.id,
      }));
      savedRecord = { ...created.record, isDefault: true };
    }

    const inventory = mergeCallerIdInventory({
      savedRecords: nextRecords,
      overview: result.overview,
      envAllowlist,
    });

    safeLog("info", "caller_id_assigned_and_saved", { sipAccountId: sipCheck.value });

    try {
      const res = jsonNoStore(
        {
          success: true,
          message: result.updatedMessage,
          account: result.overview,
          authorizedPool: result.authorizedPool,
          record: savedRecord,
          inventory,
        },
        { status: body.action === "create_and_assign" ? 201 : 200 }
      );
      return attachSignedCallerIdsCookie(res, nextRecords);
    } catch (err) {
      return jsonNoStore(
        {
          success: false,
          error: "cookie_storage_error",
          message: err instanceof Error ? err.message : "Could not persist Caller ID display name.",
        },
        { status: 400 }
      );
    }
  }

  return jsonNoStore(
    {
      success: false,
      error: "sip_account_required",
      message: "Adding a Caller ID requires selecting an owned SIP account to assign via SpoofWave.",
    },
    { status: 400 }
  );
}

export async function PATCH(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "caller-ids-write",
    rateLimitMax: 30,
  });
  if (!guard.ok) return guard.response;

  let body: {
    action?: unknown;
    id?: unknown;
    number?: unknown;
    label?: unknown;
    sip_account_id?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) {
    return jsonNoStore(
      { success: false, error: "missing_id", message: "Caller ID entry id is required." },
      { status: 400 }
    );
  }

  const existing = await readSavedRecordsFromCookie();
  const envAllowlist = getAuthorizedCallerIdsFromEnv();

  if (body.action === "set_default") {
    const { overview } = await tryLoadOverview(true);
    const inventory = mergeCallerIdInventory({
      savedRecords: existing,
      overview,
      envAllowlist,
    });

    const target = inventory.find((item) => item.id === id);
    if (!target) {
      return jsonNoStore(
        { success: false, error: "not_found", message: "Caller ID entry not found." },
        { status: 404 }
      );
    }

    const hasSipId =
      body.sip_account_id !== undefined && body.sip_account_id !== null;

    if (!target.authorized && !hasSipId) {
      return jsonNoStore(
        {
          success: false,
          error: "unverified_caller_id_blocked",
          message:
            "Select an owned SIP account to submit and confirm this Caller ID through SpoofWave before setting it as default.",
        },
        { status: 403 }
      );
    }

    let updatedOverview = overview;
    let providerMessage = `Default Caller ID set to ${target.formatted}.`;

    if (hasSipId) {
      const sipCheck = validatePositiveInt(body.sip_account_id, "sip_account_id");
      if (!sipCheck.valid || !sipCheck.value) {
        return jsonNoStore(
          {
            success: false,
            error: "invalid_sip_account_id",
            message: sipCheck.error ?? "Invalid sip_account_id.",
          },
          { status: 400 }
        );
      }

      try {
        const assigned = await assignAuthorizedCallerId({
          sipAccountId: sipCheck.value,
          callerIdInput: target.digits,
        });
        updatedOverview = assigned.overview;
        providerMessage = assigned.updatedMessage;
      } catch (err) {
        return handleRouteError(err);
      }
    }

    // Update default marker in saved records (create saved wrapper if env/SIP entry)
    const now = new Date().toISOString();
    let foundSaved = false;
    const nextRecords: SavedCallerIdRecord[] = existing.map((rec) => {
      const match = rec.id === target.id || rec.digits === target.digits;
      if (match) foundSaved = true;
      return {
        ...rec,
        isDefault: match,
        updatedAt: match ? now : rec.updatedAt,
      };
    });

    if (!foundSaved) {
      if (nextRecords.length >= MAX_SAVED_CALLER_IDS) {
        return jsonNoStore(
          {
            success: false,
            error: "max_saved_caller_ids",
            message: `Cannot persist default: maximum of ${MAX_SAVED_CALLER_IDS} saved entries reached.`,
          },
          { status: 400 }
        );
      }
      nextRecords.unshift({
        id: `cid_${crypto.randomBytes(6).toString("hex")}`,
        digits: target.digits,
        formatted: target.formatted,
        label: target.label,
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      });
    }

    const updatedInventory = mergeCallerIdInventory({
      savedRecords: nextRecords,
      overview: updatedOverview,
      envAllowlist,
    });

    const res = jsonNoStore({
      success: true,
      message: providerMessage,
      account: updatedOverview,
      inventory: updatedInventory,
    });
    return attachSignedCallerIdsCookie(res, nextRecords);
  }

  // Rename display name only, or edit phone number via SpoofWave provider assignment
  const labelCheck = validateCallerIdLabel(body.label);
  if (!labelCheck.valid || !labelCheck.value) {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_label",
        message: labelCheck.error ?? "Invalid Caller ID label.",
      },
      { status: 400 }
    );
  }

  const { overview: initialOverview } = await tryLoadOverview(false);
  let activeOverview = initialOverview;
  const currentInventory = mergeCallerIdInventory({
    savedRecords: existing,
    overview: activeOverview,
    envAllowlist,
  });
  const targetItem = currentInventory.find((item) => item.id === id);

  let targetDigits: string;
  let providerMessage: string | null = null;
  let updatedAuthorizedPool = activeOverview
    ? buildAuthorizedCallerIdPool(activeOverview)
    : [];

  if (body.action === "rename") {
    if (!targetItem) {
      return jsonNoStore(
        { success: false, error: "not_found", message: "Caller ID entry not found." },
        { status: 404 }
      );
    }
    targetDigits = targetItem.digits;
  } else {
    const numCheck = validateE164Digits(body.number);
    if (!numCheck.valid || !numCheck.digits) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_number",
          message: numCheck.error ?? "Invalid E.164 phone number.",
        },
        { status: 400 }
      );
    }
    targetDigits = numCheck.digits;

    const numberChanged = !targetItem || targetItem.digits !== targetDigits;
    const hasSipId =
      body.sip_account_id !== undefined &&
      body.sip_account_id !== null &&
      String(body.sip_account_id).trim() !== "";
    const resolvedSipId = hasSipId
      ? validatePositiveInt(body.sip_account_id, "sip_account_id")
      : targetItem?.assignedSipAccountIds[0]
        ? { valid: true as const, value: targetItem.assignedSipAccountIds[0] }
        : { valid: false as const, error: "Select a target SIP account for provider assignment." };

    const targetSipAccount =
      resolvedSipId.valid && resolvedSipId.value && activeOverview
        ? activeOverview.sipAccounts.find((a) => a.id === resolvedSipId.value) ?? null
        : null;
    const sipAlreadyHasNumber =
      Boolean(targetSipAccount?.callerId) &&
      validateE164Digits(targetSipAccount!.callerId!).digits === targetDigits;

    // Requirement 5: editing the actual phone number or changing SIP assignment MUST go through SpoofWave
    if (numberChanged || (hasSipId && !sipAlreadyHasNumber)) {
      if (!resolvedSipId.valid || !resolvedSipId.value) {
        return jsonNoStore(
          {
            success: false,
            error: "sip_account_required",
            message: resolvedSipId.error ?? "Select a valid SIP account to assign the edited Caller ID.",
          },
          { status: 400 }
        );
      }

      try {
        const assigned = await assignAuthorizedCallerId({
          sipAccountId: resolvedSipId.value,
          callerIdInput: targetDigits,
        });
        activeOverview = assigned.overview;
        updatedAuthorizedPool = assigned.authorizedPool;
        providerMessage = assigned.updatedMessage;
      } catch (err) {
        return handleRouteError(err);
      }
    }
  }

  const authorizedSet = new Set<string>(envAllowlist);
  if (activeOverview) {
    for (const entry of buildAuthorizedCallerIdPool(activeOverview)) {
      authorizedSet.add(entry.digits);
    }
  }

  // Persist Display Name / wrapper record cleanly after any provider assignment succeeds
  let updated: ReturnType<typeof updateSavedCallerIdRecord>;
  if (id.startsWith("sys_") && !existing.some((r) => r.id === id)) {
    const sysDigits = id.slice(4);
    const existingByDigits =
      existing.find((r) => r.digits === targetDigits) ??
      existing.find((r) => r.digits === sysDigits);
    if (existingByDigits) {
      updated = updateSavedCallerIdRecord({
        id: existingByDigits.id,
        digits: targetDigits,
        label: labelCheck.value,
        existing,
        isAuthorizedNumber: (digits) => authorizedSet.has(digits),
      });
    } else {
      updated = createSavedCallerIdRecord({
        digits: targetDigits,
        label: labelCheck.value,
        existing,
      });
    }
  } else {
    const duplicateByNewDigits = existing.find(
      (r) => r.digits === targetDigits && r.id !== id
    );
    const filteredExisting = duplicateByNewDigits
      ? existing.filter((r) => r.id !== duplicateByNewDigits.id)
      : existing;
    updated = updateSavedCallerIdRecord({
      id,
      digits: targetDigits,
      label: labelCheck.value,
      existing: filteredExisting,
      isAuthorizedNumber: (digits) => authorizedSet.has(digits),
    });
  }

  if (!updated.ok) {
    return jsonNoStore(
      { success: false, error: "caller_id_update_failed", message: updated.error },
      { status: updated.status }
    );
  }

  const shouldPromoteDefault = providerMessage !== null;
  const finalRecords = shouldPromoteDefault
    ? updated.records.map((r) => ({
        ...r,
        isDefault: r.digits === targetDigits,
      }))
    : updated.records;
  const finalRecord = shouldPromoteDefault
    ? { ...updated.record, isDefault: true }
    : updated.record;

  const inventory = mergeCallerIdInventory({
    savedRecords: finalRecords,
    overview: activeOverview,
    envAllowlist,
  });

  const res = jsonNoStore({
    success: true,
    message:
      providerMessage ??
      `Updated "${labelCheck.value}" (+${targetDigits}).`,
    account: activeOverview,
    authorizedPool: updatedAuthorizedPool,
    record: finalRecord,
    inventory,
  });
  return attachSignedCallerIdsCookie(res, finalRecords);
}

export async function DELETE(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "caller-ids-write",
    rateLimitMax: 30,
  });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  let id = url.searchParams.get("id")?.trim() ?? "";
  if (!id) {
    try {
      const body = (await request.json()) as { id?: unknown };
      if (typeof body.id === "string") id = body.id.trim();
    } catch {
      // Ignore empty body
    }
  }

  if (!id) {
    return jsonNoStore(
      { success: false, error: "missing_id", message: "Caller ID entry id is required." },
      { status: 400 }
    );
  }

  const existing = await readSavedRecordsFromCookie();
  const removed = deleteSavedCallerIdRecord({ id, existing });
  if (!removed.ok) {
    return jsonNoStore(
      { success: false, error: "caller_id_delete_failed", message: removed.error },
      { status: removed.status }
    );
  }

  const { overview } = await tryLoadOverview(false);
  const inventory = mergeCallerIdInventory({
    savedRecords: removed.records,
    overview,
    envAllowlist: getAuthorizedCallerIdsFromEnv(),
  });

  const res = jsonNoStore({
    success: true,
    message: "Caller ID deleted.",
    inventory,
  });
  return attachSignedCallerIdsCookie(res, removed.records);
}
