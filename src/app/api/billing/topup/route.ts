import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  guardProtectedRoute,
  jsonNoStore,
} from "@/lib/api-response";
import { getEnvConfigStatus, getSessionSecret } from "@/lib/env";
import { safeLog } from "@/lib/logger";
import {
  appendWalletTransaction,
  checkTopUpIdempotency,
  getSpoofWaveBillingCapability,
  getWalletPaymentMethods,
  recordTopUpIdempotency,
  signWalletTransactions,
  validatePaymentMethodId,
  validateTopUpAmountUsd,
  validateTopUpIdempotencyKey,
  verifyWalletTransactionsToken,
  WALLET_TX_COOKIE_MAX_AGE,
  WALLET_TX_COOKIE_NAME,
  type WalletTransactionRecord,
} from "@/lib/spoofwave/billing";
import { fetchCallAccount } from "@/lib/spoofwave/client";

async function loadLiveWalletBalance(forceRefresh: boolean) {
  if (!getEnvConfigStatus().readyForProvider) {
    return {
      accountBalance: null,
      providerConfigured: false,
      providerError:
        "SPOOFWAVE_API_KEY is not configured in server environment variables.",
    };
  }

  try {
    const { overview } = await fetchCallAccount({ forceRefresh });
    return {
      accountBalance: {
        balance: overview.balance,
        currency: overview.currency,
        planId: overview.planId,
        planName: overview.planName,
        fetchedAt: overview.fetchedAt,
      },
      providerConfigured: true,
      providerError: null,
    };
  } catch (err) {
    return {
      accountBalance: null,
      providerConfigured: true,
      providerError:
        err instanceof Error
          ? err.message
          : "Could not load SpoofWave wallet balance.",
    };
  }
}

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, {
    rateLimitKey: "billing-topup-read",
  });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const transactions = verifyWalletTransactionsToken(
    cookieStore.get(WALLET_TX_COOKIE_NAME)?.value,
    secret
  );

  const live = await loadLiveWalletBalance(forceRefresh);

  return jsonNoStore({
    success: true,
    capability: getSpoofWaveBillingCapability(),
    paymentMethods: getWalletPaymentMethods(),
    accountBalance: live.accountBalance,
    providerConfigured: live.providerConfigured,
    providerError: live.providerError,
    transactions,
  });
}

export async function POST(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "billing-topup-write",
    rateLimitMax: 20,
  });
  if (!guard.ok) return guard.response;

  let body: {
    amountUsd?: unknown;
    paymentMethod?: unknown;
    idempotencyKey?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const amountCheck = validateTopUpAmountUsd(body.amountUsd);
  if (!amountCheck.valid || !amountCheck.formattedUsd) {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_amount",
        message: amountCheck.error ?? "Invalid top-up amount.",
      },
      { status: 400 }
    );
  }

  const methodCheck = validatePaymentMethodId(body.paymentMethod);
  if (!methodCheck.valid || !methodCheck.method) {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_payment_method",
        message: methodCheck.error ?? "Invalid payment method.",
      },
      { status: 400 }
    );
  }

  const keyCheck = validateTopUpIdempotencyKey(body.idempotencyKey);
  if (!keyCheck.valid || !keyCheck.value) {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_idempotency_key",
        message: keyCheck.error ?? "Invalid idempotencyKey.",
      },
      { status: 400 }
    );
  }

  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const existingTransactions = verifyWalletTransactionsToken(
    cookieStore.get(WALLET_TX_COOKIE_NAME)?.value,
    secret
  );

  const idem = checkTopUpIdempotency({
    idempotencyKey: keyCheck.value,
    amountUsd: amountCheck.formattedUsd,
    methodId: methodCheck.method.id,
    existingRecords: existingTransactions,
  });

  if (idem.state === "conflict") {
    return jsonNoStore(
      {
        success: false,
        error: "idempotency_key_conflict",
        message: idem.message,
      },
      { status: 409 }
    );
  }

  const capability = getSpoofWaveBillingCapability();

  if (idem.state === "duplicate") {
    const live = await loadLiveWalletBalance(false);
    return jsonNoStore(
      {
        success: true,
        supported: capability.topupApiSupported,
        integrationRequired: !capability.topupApiSupported,
        duplicate: true,
        status: idem.record.status,
        statusLabel: idem.record.statusLabel,
        error: "duplicate_topup_prevented",
        message: `Duplicate request prevented. Transaction ${idem.record.reference} remains pending ("${idem.record.statusLabel}").`,
        transaction: idem.record,
        transactions: existingTransactions,
        accountBalance: live.accountBalance,
        capability,
      },
      { status: 202 }
    );
  }

  // Per Section 5: When SpoofWave exposes no official wallet funding API or payment
  // gateway method, keep the requested transaction pending cleanly without claiming money
  // was deposited or mutating the live SpoofWave USD balance.
  const refSuffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  const pendingRecord: WalletTransactionRecord = {
    id: `tx_${crypto.randomBytes(6).toString("hex")}`,
    reference: `SW-TOPUP-${refSuffix}`,
    idempotencyKey: keyCheck.value,
    createdAt: new Date().toISOString(),
    amountUsd: amountCheck.formattedUsd,
    currency: "USD",
    methodId: methodCheck.method.id,
    methodLabel: methodCheck.method.label,
    status: "pending",
    statusLabel: "Payment Integration Required",
    statusReason:
      "Pending: Payment Integration Required — SpoofWave exposes no official wallet funding or checkout confirmation API (openapi.yaml v1.0.0). No funds deposited.",
  };

  recordTopUpIdempotency(pendingRecord);
  const nextTransactions = appendWalletTransaction(existingTransactions, pendingRecord);

  safeLog("info", "wallet_topup_pending_integration_required", {
    reference: pendingRecord.reference,
    amountUsd: pendingRecord.amountUsd,
    methodId: pendingRecord.methodId,
  });

  // Always re-read live balance from SpoofWave; never credit balance locally.
  const live = await loadLiveWalletBalance(true);

  const response = NextResponse.json(
    {
      success: true,
      supported: false,
      integrationRequired: true,
      status: "pending",
      statusLabel: "Payment Integration Required",
      message:
        "Payment Integration Required — requested top-up is kept pending. No money has been deposited until an official SpoofWave payment API or checkout confirms settlement.",
      transaction: pendingRecord,
      transactions: nextTransactions,
      accountBalance: live.accountBalance,
      providerError: live.providerError,
      capability,
    },
    {
      status: 202,
      headers: { "Cache-Control": "no-store" },
    }
  );

  if (secret && secret.length >= 16) {
    response.cookies.set(
      WALLET_TX_COOKIE_NAME,
      signWalletTransactions(nextTransactions, secret),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: WALLET_TX_COOKIE_MAX_AGE,
      }
    );
  }

  return response;
}
