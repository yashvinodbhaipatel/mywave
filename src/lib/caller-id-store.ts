import crypto from "node:crypto";
import {
  isCallerIdPermittedForSipAccount,
  resolveAutoCallerIdForSipAccount,
  type CallerIdInventoryItem,
  type CallerIdOriginSource,
  type CallerIdVerificationStatus,
} from "@/lib/caller-id-policy";
import type { SafeAccountOverview } from "@/lib/spoofwave/types";
import { validateCallerIdLabel, validateE164Digits } from "@/lib/validation";

export {
  isCallerIdPermittedForSipAccount,
  resolveAutoCallerIdForSipAccount,
  type CallerIdInventoryItem,
  type CallerIdOriginSource,
  type CallerIdVerificationStatus,
};

export const CALLER_IDS_COOKIE_NAME = "mywave_caller_ids";
export const MAX_SAVED_CALLER_IDS = 25;
export const CALLER_IDS_COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

export interface SavedCallerIdRecord {
  id: string;
  digits: string;
  formatted: string;
  label: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SignedCallerIdEnvelope {
  v: 1;
  records: SavedCallerIdRecord[];
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding =
    normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + padding, "base64");
}

function signPayload(data: string, secret: string): string {
  return toBase64Url(crypto.createHmac("sha256", secret).update(data).digest());
}

export function signSavedCallerIds(
  records: SavedCallerIdRecord[],
  secret: string
): string {
  if (!secret || secret.length < 16) {
    throw new Error("SESSION_SECRET must be at least 16 characters long.");
  }
  const bounded = records.slice(0, MAX_SAVED_CALLER_IDS);
  const envelope: SignedCallerIdEnvelope = { v: 1, records: bounded };
  const encoded = toBase64Url(JSON.stringify(envelope));
  const signature = signPayload(encoded, secret);
  const token = `${encoded}.${signature}`;
  if (Buffer.byteLength(token, "utf8") > 3900) {
    throw new Error(
      "Saved Caller ID list exceeds browser cookie storage limit (4 KB). Delete unused entries first."
    );
  }
  return token;
}

export function verifySavedCallerIdsToken(
  token: string | undefined,
  secret: string | undefined
): SavedCallerIdRecord[] {
  if (!token || !secret || secret.length < 16) {
    return [];
  }

  const parts = token.split(".");
  if (parts.length !== 2) return [];

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return [];

  const expectedSig = signPayload(encoded, secret);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return [];
  }

  try {
    const parsed = JSON.parse(
      fromBase64Url(encoded).toString("utf8")
    ) as Partial<SignedCallerIdEnvelope>;
    if (parsed.v !== 1 || !Array.isArray(parsed.records)) {
      return [];
    }

    const sanitized: SavedCallerIdRecord[] = [];
    const seenDigits = new Set<string>();

    for (const raw of parsed.records.slice(0, MAX_SAVED_CALLER_IDS)) {
      if (!raw || typeof raw !== "object") continue;
      const e164 = validateE164Digits(raw.digits);
      const labelCheck = validateCallerIdLabel(raw.label);
      if (
        typeof raw.id !== "string" ||
        !raw.id ||
        !e164.valid ||
        !e164.digits ||
        !labelCheck.valid ||
        !labelCheck.value
      ) {
        continue;
      }
      if (seenDigits.has(e164.digits)) continue;
      seenDigits.add(e164.digits);

      sanitized.push({
        id: raw.id,
        digits: e164.digits,
        formatted: `+${e164.digits}`,
        label: labelCheck.value,
        isDefault: Boolean(raw.isDefault),
        createdAt:
          typeof raw.createdAt === "string"
            ? raw.createdAt
            : new Date().toISOString(),
        updatedAt:
          typeof raw.updatedAt === "string"
            ? raw.updatedAt
            : new Date().toISOString(),
      });
    }

    return sanitized;
  } catch {
    return [];
  }
}

export function getCallerIdsCookieOptions(maxAge = CALLER_IDS_COOKIE_MAX_AGE) {
  return {
    name: CALLER_IDS_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export function createSavedCallerIdRecord(params: {
  digits: string;
  label: string;
  existing: SavedCallerIdRecord[];
}): { ok: true; record: SavedCallerIdRecord; records: SavedCallerIdRecord[] } | { ok: false; status: number; error: string } {
  if (params.existing.length >= MAX_SAVED_CALLER_IDS) {
    return {
      ok: false,
      status: 400,
      error: `Maximum of ${MAX_SAVED_CALLER_IDS} saved Caller IDs reached for cookie storage.`,
    };
  }
  if (params.existing.some((r) => r.digits === params.digits)) {
    return {
      ok: false,
      status: 409,
      error: `Number +${params.digits} is already saved in your Caller ID list.`,
    };
  }

  const now = new Date().toISOString();
  const record: SavedCallerIdRecord = {
    id: `cid_${crypto.randomBytes(6).toString("hex")}`,
    digits: params.digits,
    formatted: `+${params.digits}`,
    label: params.label,
    isDefault: false,
    createdAt: now,
    updatedAt: now,
  };

  return {
    ok: true,
    record,
    records: [record, ...params.existing],
  };
}

export function updateSavedCallerIdRecord(params: {
  id: string;
  digits: string;
  label: string;
  existing: SavedCallerIdRecord[];
  isAuthorizedNumber: (digits: string) => boolean;
}): { ok: true; record: SavedCallerIdRecord; records: SavedCallerIdRecord[] } | { ok: false; status: number; error: string } {
  const index = params.existing.findIndex((r) => r.id === params.id);
  if (index === -1) {
    return {
      ok: false,
      status: 404,
      error: "Saved Caller ID entry not found.",
    };
  }

  const duplicate = params.existing.find(
    (r) => r.digits === params.digits && r.id !== params.id
  );
  if (duplicate) {
    return {
      ok: false,
      status: 409,
      error: `Another saved entry ("${duplicate.label}") already uses +${params.digits}.`,
    };
  }

  const prev = params.existing[index];
  const numberChanged = prev.digits !== params.digits;
  const keepDefault =
    prev.isDefault && (!numberChanged || params.isAuthorizedNumber(params.digits));

  const updated: SavedCallerIdRecord = {
    ...prev,
    digits: params.digits,
    formatted: `+${params.digits}`,
    label: params.label,
    isDefault: keepDefault,
    updatedAt: new Date().toISOString(),
  };

  const nextRecords = [...params.existing];
  nextRecords[index] = updated;
  return { ok: true, record: updated, records: nextRecords };
}

export function deleteSavedCallerIdRecord(params: {
  id: string;
  existing: SavedCallerIdRecord[];
}): { ok: true; records: SavedCallerIdRecord[] } | { ok: false; status: number; error: string } {
  const exists = params.existing.some((r) => r.id === params.id);
  if (!exists) {
    return {
      ok: false,
      status: 404,
      error: "Saved Caller ID entry not found (server env entries cannot be deleted here).",
    };
  }
  return {
    ok: true,
    records: params.existing.filter((r) => r.id !== params.id),
  };
}

/**
 * Merges saved UI records, server env MYWAVE_AUTHORIZED_CALLER_IDS, and live
 * SpoofWave SIP account Caller IDs without ever claiming SpoofWave verification
 * unless SpoofWave's documented API confirms it.
 */
export function mergeCallerIdInventory(params: {
  savedRecords: SavedCallerIdRecord[];
  overview: SafeAccountOverview | null;
  envAllowlist: string[];
}): CallerIdInventoryItem[] {
  const byDigits = new Map<string, CallerIdInventoryItem>();

  const getOrCreate = (digits: string): CallerIdInventoryItem => {
    const existing = byDigits.get(digits);
    if (existing) return existing;
    const item: CallerIdInventoryItem = {
      id: `sys_${digits}`,
      digits,
      formatted: `+${digits}`,
      label: `Authorized Number`,
      isDefault: false,
      verificationStatus: "unverified",
      spoofwaveVerified: false, // SpoofWave OpenAPI v1.0.0 has no verified-number API
      providerAssigned: false,
      providerPermitted: false,
      authorized: false,
      eligibleForOutboundCall: false,
      eligibleForSipDefault: false,
      sources: [],
      assignedSipAccountIds: [],
      createdAt: null,
      updatedAt: null,
    };
    byDigits.set(digits, item);
    return item;
  };

  for (const saved of params.savedRecords) {
    const item = getOrCreate(saved.digits);
    item.id = saved.id;
    item.label = saved.label;
    item.isDefault = saved.isDefault;
    item.createdAt = saved.createdAt;
    item.updatedAt = saved.updatedAt;
    if (!item.sources.includes("saved_ui")) {
      item.sources.push("saved_ui");
    }
  }

  for (const digits of params.envAllowlist) {
    const item = getOrCreate(digits);
    item.authorized = true;
    if (!item.sources.includes("env_allowlist")) {
      item.sources.push("env_allowlist");
    }
    if (item.label === "Authorized Number" && !item.sources.includes("saved_ui")) {
      item.label = "Server Allowlist";
    }
  }

  if (params.overview) {
    if (params.overview.callerId) {
      const check = validateE164Digits(params.overview.callerId);
      if (check.valid && check.digits) {
        const item = getOrCreate(check.digits);
        item.authorized = true;
        if (!item.sources.includes("account_default")) {
          item.sources.push("account_default");
        }
        if (item.label === "Authorized Number" && !item.sources.includes("saved_ui")) {
          item.label = "Account Caller ID";
        }
      }
    }

    for (const acc of params.overview.sipAccounts) {
      if (acc.callerId) {
        const check = validateE164Digits(acc.callerId);
        if (check.valid && check.digits) {
          const item = getOrCreate(check.digits);
          item.authorized = true;
          if (!item.sources.includes("owned_sip_account")) {
            item.sources.push("owned_sip_account");
          }
          if (!item.assignedSipAccountIds.includes(acc.id)) {
            item.assignedSipAccountIds.push(acc.id);
          }
          if (item.label === "Authorized Number" && !item.sources.includes("saved_ui")) {
            item.label = `SIP #${acc.id} Caller ID`;
          }
        }
      }
    }
  }

  for (const item of byDigits.values()) {
    const hasProvider =
      item.sources.includes("owned_sip_account") ||
      item.sources.includes("account_default");
    const hasAllowlist = item.sources.includes("env_allowlist");

    item.providerAssigned = hasProvider;
    item.providerPermitted = item.spoofwaveVerified || hasProvider;
    item.authorized = item.spoofwaveVerified || hasProvider || hasAllowlist;

    if (!item.authorized) {
      item.isDefault = false;
    }

    // Never claim SpoofWave OTP verification unless SpoofWave API explicitly confirms it.
    if (item.spoofwaveVerified) {
      item.verificationStatus = "verified";
    } else if (hasProvider) {
      item.verificationStatus = "provider_assigned";
    } else if (hasAllowlist) {
      item.verificationStatus = "allowlisted_unverified";
    } else {
      item.verificationStatus = "unverified";
    }

    item.eligibleForSipDefault = item.authorized;
    // Provider-assigned Caller IDs on the owned SpoofWave account need no extra MyWave verification;
    // arbitrary UI numbers and unassigned allowlist entries stay blocked from direct outbound calls.
    item.eligibleForOutboundCall = item.providerPermitted;
  }

  // Automatically mark the active SpoofWave provider-assigned Caller ID as default
  // when the user has not explicitly selected another authorized default in cookie storage.
  const hasExplicitDefault = Array.from(byDigits.values()).some(
    (item) => item.authorized && item.isDefault
  );
  if (!hasExplicitDefault) {
    const defaultDigits = resolveInitialProviderDefaultDigits(params.overview);
    if (defaultDigits) {
      const candidate = byDigits.get(defaultDigits);
      if (candidate && candidate.authorized) {
        candidate.isDefault = true;
      }
    }
  }

  return Array.from(byDigits.values()).sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.eligibleForOutboundCall !== b.eligibleForOutboundCall) {
      return a.eligibleForOutboundCall ? -1 : 1;
    }
    if (a.authorized !== b.authorized) return a.authorized ? -1 : 1;
    return a.digits.localeCompare(b.digits);
  });
}

function resolveInitialProviderDefaultDigits(
  overview: SafeAccountOverview | null
): string | null {
  if (!overview) return null;
  if (overview.callerId) {
    const check = validateE164Digits(overview.callerId);
    if (check.valid && check.digits) return check.digits;
  }
  const preferredSip =
    overview.sipAccounts.find((a) => a.mode === "dynamic" && a.status === 1 && a.callerId) ??
    overview.sipAccounts.find((a) => a.callerId);
  if (preferredSip?.callerId) {
    const check = validateE164Digits(preferredSip.callerId);
    if (check.valid && check.digits) return check.digits;
  }
  return null;
}
