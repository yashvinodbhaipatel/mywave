import type { SafeSipAccount } from "@/lib/spoofwave/types";
import { validateE164Digits } from "@/lib/validation";

export type CallerIdVerificationStatus =
  | "verified"
  | "provider_assigned"
  | "allowlisted_unverified"
  | "unverified";

export type CallerIdOriginSource =
  | "saved_ui"
  | "env_allowlist"
  | "owned_sip_account"
  | "account_default";

export interface CallerIdInventoryItem {
  id: string;
  digits: string;
  formatted: string;
  label: string;
  isDefault: boolean;
  verificationStatus: CallerIdVerificationStatus;
  spoofwaveVerified: boolean;
  providerAssigned: boolean;
  providerPermitted: boolean;
  authorized: boolean;
  eligibleForOutboundCall: boolean;
  eligibleForSipDefault: boolean;
  sources: CallerIdOriginSource[];
  assignedSipAccountIds: number[];
  createdAt: string | null;
  updatedAt: string | null;
}

/**
 * Determines whether SpoofWave currently permits `item` as the Caller ID for `sipAccount`.
 * Local un-assigned entries and unassigned allowlist entries return false until assigned by SpoofWave.
 */
export function isCallerIdPermittedForSipAccount(
  item: CallerIdInventoryItem | null | undefined,
  sipAccount: Pick<SafeSipAccount, "id" | "callerId"> | null | undefined,
  accountDefaultCallerId: string | null | undefined
): boolean {
  if (!item || !item.eligibleForOutboundCall) return false;
  if (item.spoofwaveVerified) return true;
  if (!item.providerAssigned) return false;

  if (!sipAccount) {
    return item.providerPermitted;
  }

  if (item.assignedSipAccountIds.includes(sipAccount.id)) {
    return true;
  }

  if (sipAccount.callerId) {
    const sipCid = validateE164Digits(sipAccount.callerId);
    if (sipCid.valid && sipCid.digits === item.digits) {
      return true;
    }
  }

  if (!sipAccount.callerId && accountDefaultCallerId) {
    const accCid = validateE164Digits(accountDefaultCallerId);
    if (accCid.valid && accCid.digits === item.digits) {
      return true;
    }
  }

  return false;
}

/**
 * Automatically picks the active Caller ID permitted for the given SIP account,
 * preferring the SIP account's SpoofWave-assigned Caller ID without requiring
 * a separate manual verification step inside MyWave.
 */
export function resolveAutoCallerIdForSipAccount(params: {
  inventory: CallerIdInventoryItem[];
  sipAccount: Pick<SafeSipAccount, "id" | "callerId"> | null | undefined;
  accountCallerId: string | null | undefined;
}): CallerIdInventoryItem | null {
  const permitted = params.inventory.filter((item) =>
    isCallerIdPermittedForSipAccount(item, params.sipAccount, params.accountCallerId)
  );
  if (permitted.length === 0) return null;

  if (params.sipAccount?.callerId) {
    const sipCid = validateE164Digits(params.sipAccount.callerId);
    if (sipCid.valid && sipCid.digits) {
      const directMatch = permitted.find((item) => item.digits === sipCid.digits);
      if (directMatch) return directMatch;
    }
  }

  if (params.accountCallerId) {
    const accCid = validateE164Digits(params.accountCallerId);
    if (accCid.valid && accCid.digits) {
      const accountMatch = permitted.find((item) => item.digits === accCid.digits);
      if (accountMatch) return accountMatch;
    }
  }

  return permitted.find((item) => item.isDefault) ?? permitted[0];
}
