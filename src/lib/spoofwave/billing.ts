import crypto from "node:crypto";
import { validateHlrIdempotencyKey } from "@/lib/validation";

export const WALLET_TX_COOKIE_NAME = "mywave_wallet_tx";
export const MAX_WALLET_TX = 15;
export const WALLET_TX_COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days
export const MIN_TOPUP_USD = 5;
export const MAX_TOPUP_USD = 1000;

export type WalletPaymentMethodId =
  | "crypto_deposit"
  | "card_checkout"
  | "bank_transfer";

export type WalletTransactionStatus = "pending" | "successful" | "failed";

export interface WalletPaymentMethodOption {
  id: WalletPaymentMethodId;
  label: string;
  description: string;
  apiSupported: boolean;
  requirementNote: string;
}

export interface WalletTransactionRecord {
  id: string;
  reference: string;
  idempotencyKey: string;
  createdAt: string;
  amountUsd: string;
  currency: "USD";
  methodId: WalletPaymentMethodId;
  methodLabel: string;
  status: WalletTransactionStatus;
  statusLabel: string;
  statusReason: string;
}

export interface SpoofWaveBillingCapability {
  topupApiSupported: boolean;
  providerName: "SpoofWave";
  openApiVersion: string;
  summary: string;
  missingSpecs: string[];
}

interface SignedWalletTxEnvelope {
  v: 1;
  records: WalletTransactionRecord[];
}

const VALID_METHODS: Record<WalletPaymentMethodId, WalletPaymentMethodOption> = {
  crypto_deposit: {
    id: "crypto_deposit",
    label: "Cryptocurrency Deposit",
    description:
      "On-chain crypto deposit to credit your SpoofWave USD calling balance.",
    apiSupported: false,
    requirementNote:
      "Requires an official SpoofWave deposit invoice / wallet address API endpoint.",
  },
  card_checkout: {
    id: "card_checkout",
    label: "Card / Payment Gateway",
    description:
      "Tokenized payment processor checkout without storing card numbers locally.",
    apiSupported: false,
    requirementNote:
      "Requires an official SpoofWave payment intent or billing checkout API.",
  },
  bank_transfer: {
    id: "bank_transfer",
    label: "Direct Account Credit",
    description: "Server-verified balance voucher or programmatic top-up transfer.",
    apiSupported: false,
    requirementNote:
      "Requires an official SpoofWave billing credit & webhook verification API.",
  },
};

export function getWalletPaymentMethods(): WalletPaymentMethodOption[] {
  return Object.values(VALID_METHODS);
}

/**
 * SpoofWave OpenAPI v1.0.0 exposes only POST /api/call (balance readback, callerid,
 * plan_id, hlr_lookup/hlr_status), GET /api/rates, and /api/sip-sms.
 * No wallet deposit, payment initiation, or invoice status endpoints exist.
 */
export function getSpoofWaveBillingCapability(): SpoofWaveBillingCapability {
  return {
    topupApiSupported: false,
    providerName: "SpoofWave",
    openApiVersion: "openapi.yaml v1.0.0",
    summary:
      "Payment Integration Required: SpoofWave currently exposes read-only USD balance retrieval via POST /api/call without a wallet deposit, hosted checkout embed, or payment confirmation API. Requested top-ups remain pending and no funds are deposited.",
    missingSpecs: [
      "Official SpoofWave wallet deposit / payment initiation REST endpoint & schema",
      "Embeddable hosted checkout or payment gateway session URL with origin allowance",
      "Server-side payment confirmation endpoint and webhook signature verification",
      "Scoped SIP Portal API key permission (e.g. billing:write)",
    ],
  };
}

export function validateTopUpAmountUsd(input: unknown): {
  valid: boolean;
  cents?: number;
  formattedUsd?: string;
  error?: string;
} {
  if (typeof input !== "string" && typeof input !== "number") {
    return { valid: false, error: "Enter a USD top-up amount." };
  }

  const normalized = String(input).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return {
      valid: false,
      error: "Enter a valid USD amount with up to two decimal places (e.g. 25.00).",
    };
  }

  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) {
    return { valid: false, error: "Amount is not a finite number." };
  }

  const cents = Math.round(parsed * 100);
  if (cents < MIN_TOPUP_USD * 100 || cents > MAX_TOPUP_USD * 100) {
    return {
      valid: false,
      error: `Amount must be between $${MIN_TOPUP_USD.toFixed(2)} and $${MAX_TOPUP_USD.toLocaleString("en-US")}.00 USD.`,
    };
  }

  return {
    valid: true,
    cents,
    formattedUsd: (cents / 100).toFixed(2),
  };
}

export function validatePaymentMethodId(input: unknown): {
  valid: boolean;
  method?: WalletPaymentMethodOption;
  error?: string;
} {
  if (typeof input !== "string") {
    return { valid: false, error: "Select a payment method." };
  }
  const key = input.trim() as WalletPaymentMethodId;
  const matched = VALID_METHODS[key];
  if (!matched) {
    return { valid: false, error: "Selected payment method is invalid." };
  }
  return { valid: true, method: matched };
}

export function validateTopUpIdempotencyKey(input: unknown) {
  return validateHlrIdempotencyKey(input);
}

// Server-side in-memory deduplication against double-clicks & rapid replay attacks.
interface IdempotencyEntry {
  fingerprint: string;
  record: WalletTransactionRecord;
  createdAtMs: number;
}

const idempotencyCache = new Map<string, IdempotencyEntry>();
const IDEMPOTENCY_TTL_MS = 10 * 60_000;

function pruneIdempotencyCache(now: number): void {
  for (const [k, v] of idempotencyCache.entries()) {
    if (now - v.createdAtMs > IDEMPOTENCY_TTL_MS) {
      idempotencyCache.delete(k);
    }
  }
}

export function resetTopUpIdempotencyForTests(): void {
  idempotencyCache.clear();
}

function buildPayloadFingerprint(amountUsd: string, methodId: WalletPaymentMethodId): string {
  return `${amountUsd}:${methodId}`;
}

export function checkTopUpIdempotency(params: {
  idempotencyKey: string;
  amountUsd: string;
  methodId: WalletPaymentMethodId;
  existingRecords: WalletTransactionRecord[];
}):
  | { state: "new" }
  | { state: "duplicate"; record: WalletTransactionRecord }
  | { state: "conflict"; message: string } {
  const now = Date.now();
  pruneIdempotencyCache(now);

  const fingerprint = buildPayloadFingerprint(params.amountUsd, params.methodId);
  const cached = idempotencyCache.get(params.idempotencyKey);
  if (cached) {
    if (cached.fingerprint !== fingerprint) {
      return {
        state: "conflict",
        message:
          "This idempotency key was already used for a different amount or payment method.",
      };
    }
    return { state: "duplicate", record: cached.record };
  }

  const fromCookie = params.existingRecords.find(
    (item) => item.idempotencyKey === params.idempotencyKey
  );
  if (fromCookie) {
    const cookieFingerprint = buildPayloadFingerprint(
      fromCookie.amountUsd,
      fromCookie.methodId
    );
    if (cookieFingerprint !== fingerprint) {
      return {
        state: "conflict",
        message:
          "This idempotency key was already used for a different amount or payment method.",
      };
    }
    return { state: "duplicate", record: fromCookie };
  }

  return { state: "new" };
}

export function recordTopUpIdempotency(record: WalletTransactionRecord): void {
  if (idempotencyCache.size > 200) {
    const oldest = idempotencyCache.keys().next().value;
    if (oldest) idempotencyCache.delete(oldest);
  }
  idempotencyCache.set(record.idempotencyKey, {
    fingerprint: buildPayloadFingerprint(record.amountUsd, record.methodId),
    record,
    createdAtMs: Date.now(),
  });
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

export function signWalletTransactions(
  records: WalletTransactionRecord[],
  secret: string
): string {
  if (!secret || secret.length < 16) {
    throw new Error("SESSION_SECRET must be at least 16 characters long.");
  }

  let bounded = records.slice(0, MAX_WALLET_TX);
  // Ensure serialized signed cookie stays below 4 KB browser limit even with long reasons.
  while (bounded.length > 0) {
    const envelope: SignedWalletTxEnvelope = { v: 1, records: bounded };
    const encoded = toBase64Url(JSON.stringify(envelope));
    const token = `${encoded}.${signPayload(encoded, secret)}`;
    if (Buffer.byteLength(token, "utf8") <= 3800) {
      return token;
    }
    bounded = bounded.slice(0, -1);
  }

  const emptyEnvelope: SignedWalletTxEnvelope = { v: 1, records: [] };
  const encoded = toBase64Url(JSON.stringify(emptyEnvelope));
  return `${encoded}.${signPayload(encoded, secret)}`;
}

export function verifyWalletTransactionsToken(
  token: string | undefined,
  secret: string | undefined
): WalletTransactionRecord[] {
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
    ) as Partial<SignedWalletTxEnvelope>;
    if (parsed.v !== 1 || !Array.isArray(parsed.records)) {
      return [];
    }

    const sanitized: WalletTransactionRecord[] = [];
    for (const raw of parsed.records.slice(0, MAX_WALLET_TX)) {
      if (!raw || typeof raw !== "object") continue;
      const amountCheck = validateTopUpAmountUsd(raw.amountUsd);
      const methodCheck = validatePaymentMethodId(raw.methodId);
      const keyCheck = validateTopUpIdempotencyKey(raw.idempotencyKey);
      const validStatus =
        raw.status === "pending" ||
        raw.status === "successful" ||
        raw.status === "failed";
      if (
        typeof raw.id !== "string" ||
        typeof raw.reference !== "string" ||
        typeof raw.createdAt !== "string" ||
        typeof raw.statusReason !== "string" ||
        !amountCheck.valid ||
        !amountCheck.formattedUsd ||
        !methodCheck.valid ||
        !methodCheck.method ||
        !keyCheck.valid ||
        !keyCheck.value ||
        !validStatus
      ) {
        continue;
      }

      sanitized.push({
        id: raw.id,
        reference: raw.reference,
        idempotencyKey: keyCheck.value,
        createdAt: raw.createdAt,
        amountUsd: amountCheck.formattedUsd,
        currency: "USD",
        methodId: methodCheck.method.id,
        methodLabel: methodCheck.method.label,
        status: raw.status,
        statusLabel:
          typeof raw.statusLabel === "string" && raw.statusLabel.trim()
            ? raw.statusLabel.trim().slice(0, 60)
            : raw.status === "pending"
              ? "Payment Integration Required"
              : raw.status === "successful"
                ? "Confirmed"
                : "Failed",
        statusReason: raw.statusReason.slice(0, 220),
      });
    }
    return sanitized;
  } catch {
    return [];
  }
}

export function appendWalletTransaction(
  existing: WalletTransactionRecord[],
  next: WalletTransactionRecord
): WalletTransactionRecord[] {
  const deduped = existing.filter(
    (entry) => entry.idempotencyKey !== next.idempotencyKey
  );
  return [next, ...deduped].slice(0, MAX_WALLET_TX);
}
