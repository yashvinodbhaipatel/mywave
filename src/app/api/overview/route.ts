import { cookies } from "next/headers";
import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import {
  CALLER_IDS_COOKIE_NAME,
  mergeCallerIdInventory,
  resolveAutoCallerIdForSipAccount,
  verifySavedCallerIdsToken,
} from "@/lib/caller-id-store";
import {
  getAuthorizedCallerIdsFromEnv,
  getEnvConfigStatus,
  getSessionSecret,
} from "@/lib/env";
import {
  buildAuthorizedCallerIdPool,
  fetchCallAccount,
  SpoofWaveApiError,
} from "@/lib/spoofwave/client";
import { getThrottleTelemetry } from "@/lib/spoofwave/throttle";
import { PROVIDER_CAPABILITY_MATRIX } from "@/lib/spoofwave/types";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "overview" });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";
  const envStatus = getEnvConfigStatus();
  const throttle = getThrottleTelemetry();
  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const savedRecords = verifySavedCallerIdsToken(
    cookieStore.get(CALLER_IDS_COOKIE_NAME)?.value,
    secret
  );
  const envAllowlist = getAuthorizedCallerIdsFromEnv();

  if (!envStatus.readyForProvider) {
    return jsonNoStore({
      success: true,
      providerConfigured: false,
      providerConnected: false,
      providerError:
        "SPOOFWAVE_API_KEY is not configured. Add it to your environment variables to connect your SpoofWave account.",
      account: null,
      authorizedCallerIdsCount: envStatus.authorizedCallerIdCount,
      activeCallerId: null,
      throttle,
      capabilities: PROVIDER_CAPABILITY_MATRIX,
      callStats: {
        cdrSupported: false,
        totalCalls: null,
        totalDurationSeconds: null,
        note: "SpoofWave REST API (openapi.yaml v1.0.0) does not provide a Call Detail Records endpoint.",
      },
    });
  }

  try {
    const { overview } = await fetchCallAccount({ forceRefresh });
    const authorizedPool = buildAuthorizedCallerIdPool(overview);
    const inventory = mergeCallerIdInventory({
      savedRecords,
      overview,
      envAllowlist,
    });
    const primarySip =
      overview.sipAccounts.find((a) => a.mode === "dynamic" && a.status === 1) ??
      overview.sipAccounts.find((a) => a.mode === "dynamic") ??
      overview.sipAccounts[0] ??
      null;
    const activeCallerId = resolveAutoCallerIdForSipAccount({
      inventory,
      sipAccount: primarySip,
      accountCallerId: overview.callerId,
    });

    return jsonNoStore({
      success: true,
      providerConfigured: true,
      providerConnected: true,
      providerError: null,
      account: overview,
      authorizedCallerIdsCount: authorizedPool.length,
      activeCallerId: activeCallerId
        ? {
            id: activeCallerId.id,
            digits: activeCallerId.digits,
            formatted: activeCallerId.formatted,
            label: activeCallerId.label,
            verificationStatus: activeCallerId.verificationStatus,
            providerAssigned: activeCallerId.providerAssigned,
            providerPermitted: activeCallerId.providerPermitted,
            sipAccountId: primarySip?.id ?? null,
            sipUsername: primarySip?.username ?? null,
          }
        : null,
      throttle: getThrottleTelemetry(),
      capabilities: PROVIDER_CAPABILITY_MATRIX,
      callStats: {
        cdrSupported: false,
        totalCalls: null,
        totalDurationSeconds: null,
        note: "SpoofWave REST API (openapi.yaml v1.0.0) does not provide a Call Detail Records endpoint.",
      },
    });
  } catch (err) {
    if (err instanceof SpoofWaveApiError && err.status >= 400 && err.status < 504) {
      return jsonNoStore({
        success: true,
        providerConfigured: true,
        providerConnected: false,
        providerError: err.message,
        providerErrorCode: err.code,
        retryAfterSeconds: err.retryAfterSeconds ?? null,
        account: null,
        authorizedCallerIdsCount: envStatus.authorizedCallerIdCount,
        activeCallerId: null,
        throttle: getThrottleTelemetry(),
        capabilities: PROVIDER_CAPABILITY_MATRIX,
        callStats: {
          cdrSupported: false,
          totalCalls: null,
          totalDurationSeconds: null,
          note: "SpoofWave REST API (openapi.yaml v1.0.0) does not provide a Call Detail Records endpoint.",
        },
      });
    }
    return handleRouteError(err);
  }
}
