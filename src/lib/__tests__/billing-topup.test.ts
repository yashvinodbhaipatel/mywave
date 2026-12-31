import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  appendWalletTransaction,
  checkTopUpIdempotency,
  getSpoofWaveBillingCapability,
  getWalletPaymentMethods,
  MAX_WALLET_TX,
  recordTopUpIdempotency,
  resetTopUpIdempotencyForTests,
  signWalletTransactions,
  validatePaymentMethodId,
  validateTopUpAmountUsd,
  verifyWalletTransactionsToken,
  WALLET_TX_COOKIE_NAME,
  type WalletTransactionRecord,
} from "@/lib/spoofwave/billing";

const TEST_SECRET = "mywave-test-session-secret-0123456789";

vi.mock("next/headers", () => {
  const store = new Map<string, string>();
  return {
    __setMockCookies: (entries: Record<string, string>) => {
      store.clear();
      for (const [k, v] of Object.entries(entries)) {
        store.set(k, v);
      }
    },
    cookies: async () => ({
      get: (name: string) =>
        store.has(name) ? { name, value: store.get(name)! } : undefined,
    }),
  };
});

describe("SpoofWave In-Dashboard Billing & Top-Up Security", () => {
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    resetTopUpIdempotencyForTests();
    process.env.SESSION_SECRET = TEST_SECRET;
    process.env.MYWAVE_PASSWORD = "test-owner-password";
    delete process.env.SPOOFWAVE_API_KEY;
    const mod = (await import("next/headers")) as unknown as {
      __setMockCookies: (entries: Record<string, string>) => void;
    };
    const { token } = createSessionToken(TEST_SECRET, 3600);
    mod.__setMockCookies({ [SESSION_COOKIE_NAME]: token });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("enforces min $5.00, max $1,000.00, and 2-decimal precision for USD amounts", () => {
    expect(validateTopUpAmountUsd("4.99").valid).toBe(false);
    expect(validateTopUpAmountUsd("1000.01").valid).toBe(false);
    expect(validateTopUpAmountUsd("25.123").valid).toBe(false);
    expect(validateTopUpAmountUsd("-10").valid).toBe(false);
    expect(validateTopUpAmountUsd("abc").valid).toBe(false);

    const ok = validateTopUpAmountUsd("25.5");
    expect(ok.valid).toBe(true);
    expect(ok.formattedUsd).toBe("25.50");
    expect(ok.cents).toBe(2550);
  });

  it("validates payment methods and marks official SpoofWave top-up API as unsupported", () => {
    const cap = getSpoofWaveBillingCapability();
    expect(cap.topupApiSupported).toBe(false);
    expect(cap.missingSpecs.length).toBeGreaterThanOrEqual(3);

    const methods = getWalletPaymentMethods();
    expect(methods.length).toBe(3);
    expect(methods.every((m) => m.apiSupported === false)).toBe(true);

    expect(validatePaymentMethodId("crypto_deposit").valid).toBe(true);
    expect(validatePaymentMethodId("card_checkout").valid).toBe(true);
    expect(validatePaymentMethodId("unknown_gateway").valid).toBe(false);
  });

  it("signs, verifies, rejects tampering, and bounds wallet transaction cookie history", () => {
    const sample: WalletTransactionRecord[] = Array.from({ length: 20 }, (_, i) => ({
      id: `tx_${i}`,
      reference: `SW-TOPUP-${String(i).padStart(4, "0")}`,
      idempotencyKey: `mw-topup-key-${i}-${"x".repeat(6)}`,
      createdAt: "2026-12-31T08:00:00.000Z",
      amountUsd: "25.00",
      currency: "USD",
      methodId: "crypto_deposit",
      methodLabel: "Cryptocurrency Deposit",
      status: "pending",
      statusLabel: "Payment Integration Required",
      statusReason: "Pending: Payment Integration Required.",
    }));

    const token = signWalletTransactions(sample, TEST_SECRET);
    expect(Buffer.byteLength(token, "utf8")).toBeLessThanOrEqual(3900);

    const verified = verifyWalletTransactionsToken(token, TEST_SECRET);
    expect(verified.length).toBeGreaterThan(0);
    expect(verified.length).toBeLessThanOrEqual(MAX_WALLET_TX);

    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(verifyWalletTransactionsToken(tampered, TEST_SECRET)).toEqual([]);
  });

  it("deduplicates identical idempotency keys and rejects conflicting payloads", () => {
    const tx: WalletTransactionRecord = {
      id: "tx_1",
      reference: "SW-TOPUP-AAAA1111",
      idempotencyKey: "mw-topup-idem-12345678",
      createdAt: "2026-12-31T08:00:00.000Z",
      amountUsd: "50.00",
      currency: "USD",
      methodId: "card_checkout",
      methodLabel: "Card / Payment Gateway",
      status: "pending",
      statusLabel: "Payment Integration Required",
      statusReason: "No official API.",
    };

    recordTopUpIdempotency(tx);
    const list = appendWalletTransaction([], tx);

    const dup = checkTopUpIdempotency({
      idempotencyKey: "mw-topup-idem-12345678",
      amountUsd: "50.00",
      methodId: "card_checkout",
      existingRecords: list,
    });
    expect(dup.state).toBe("duplicate");

    const conflict = checkTopUpIdempotency({
      idempotencyKey: "mw-topup-idem-12345678",
      amountUsd: "75.00",
      methodId: "card_checkout",
      existingRecords: list,
    });
    expect(conflict.state).toBe("conflict");
  });

  it("POST /api/billing/topup blocks cross-origin, rejects invalid input, logs real failed attempt without faking balance, and stops duplicate replays", async () => {
    const { POST } = await import("@/app/api/billing/topup/route");

    const csrfRes = await POST(
      new Request("http://localhost:3000/api/billing/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          Host: "localhost:3000",
        },
        body: JSON.stringify({
          amountUsd: "25.00",
          paymentMethod: "crypto_deposit",
          idempotencyKey: "mw-topup-csrf-test-1234",
        }),
      })
    );
    expect(csrfRes.status).toBe(403);

    const badAmountRes = await POST(
      new Request("http://localhost:3000/api/billing/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Host: "localhost:3000",
        },
        body: JSON.stringify({
          amountUsd: "1.00",
          paymentMethod: "crypto_deposit",
          idempotencyKey: "mw-topup-bad-amt-1234",
        }),
      })
    );
    expect(badAmountRes.status).toBe(400);

    const firstRes = await POST(
      new Request("http://localhost:3000/api/billing/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Host: "localhost:3000",
        },
        body: JSON.stringify({
          amountUsd: "25.00",
          paymentMethod: "crypto_deposit",
          idempotencyKey: "mw-topup-real-attempt-1",
        }),
      })
    );
    expect(firstRes.status).toBe(202);
    const firstJson = (await firstRes.json()) as {
      success: boolean;
      supported: boolean;
      integrationRequired: boolean;
      status: string;
      statusLabel: string;
      transaction: WalletTransactionRecord;
      transactions: WalletTransactionRecord[];
    };
    expect(firstJson.success).toBe(true);
    expect(firstJson.supported).toBe(false);
    expect(firstJson.integrationRequired).toBe(true);
    expect(firstJson.status).toBe("pending");
    expect(firstJson.statusLabel).toBe("Payment Integration Required");
    expect(firstJson.transaction.status).toBe("pending");
    expect(firstJson.transaction.statusLabel).toBe("Payment Integration Required");
    expect(firstJson.transaction.amountUsd).toBe("25.00");
    expect(firstJson.transactions.length).toBe(1);
    expect(firstRes.headers.get("set-cookie")).toContain(WALLET_TX_COOKIE_NAME);

    // Same idempotencyKey + identical payload prevents duplicate transaction
    const replayRes = await POST(
      new Request("http://localhost:3000/api/billing/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Host: "localhost:3000",
        },
        body: JSON.stringify({
          amountUsd: "25.00",
          paymentMethod: "crypto_deposit",
          idempotencyKey: "mw-topup-real-attempt-1",
        }),
      })
    );
    const replayJson = (await replayRes.json()) as {
      duplicate: boolean;
      error: string;
      transaction: WalletTransactionRecord;
    };
    expect(replayRes.status).toBe(202);
    expect(replayJson.duplicate).toBe(true);
    expect(replayJson.error).toBe("duplicate_topup_prevented");
    expect(replayJson.transaction.reference).toBe(firstJson.transaction.reference);

    // Same key with changed amount returns 409 Conflict
    const conflictRes = await POST(
      new Request("http://localhost:3000/api/billing/topup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Host: "localhost:3000",
        },
        body: JSON.stringify({
          amountUsd: "99.00",
          paymentMethod: "crypto_deposit",
          idempotencyKey: "mw-topup-real-attempt-1",
        }),
      })
    );
    expect(conflictRes.status).toBe(409);
  });
});
