import { cookies } from "next/headers";
import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import {
  CALLER_IDS_COOKIE_NAME,
  isCallerIdPermittedForSipAccount,
  mergeCallerIdInventory,
  resolveAutoCallerIdForSipAccount,
  verifySavedCallerIdsToken,
} from "@/lib/caller-id-store";
import {
  getAuthorizedCallerIdsFromEnv,
  getEnvConfigStatus,
  getSessionSecret,
  getSipWssConfig,
  getSpoofWaveSipTrunkConfig,
  getWebRtcGatewayEnv,
  getWebRtcMaxCallDurationSeconds,
} from "@/lib/env";
import { safeLog } from "@/lib/logger";
import { inspectSiperbDiagnostics } from "@/lib/siperb/client";
import {
  buildAuthorizedCallerIdPool,
  fetchCallAccount,
} from "@/lib/spoofwave/client";
import { validateE164Digits, validatePositiveInt } from "@/lib/validation";
import { provisionWebRtcGatewaySession } from "@/lib/webrtc/gateway-adapter";
import { buildSafeIceSummary } from "@/lib/webrtc/ice";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "sip-calling" });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  const gw = getWebRtcGatewayEnv();
  const wss = getSipWssConfig();
  const iceSummary = buildSafeIceSummary();
  const envStatus = getEnvConfigStatus();
  const trunk = getSpoofWaveSipTrunkConfig();
  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const savedRecords = verifySavedCallerIdsToken(
    cookieStore.get(CALLER_IDS_COOKIE_NAME)?.value,
    secret
  );
  const envAllowlist = getAuthorizedCallerIdsFromEnv();
  const siperb = gw.mode === "siperb" || envStatus.siperbConfigured
    ? await inspectSiperbDiagnostics()
    : null;

  const gatewayReady =
    gw.mode === "siperb"
      ? Boolean(wss.enabled && siperb?.apiReachable && siperb.wssUrlMasked && siperb.sipContactPresent)
      : wss.enabled;

  const webrtcMeta = {
    gatewayMode: gw.mode,
    authStrategy: gw.authStrategy,
    sipRealm: gw.sipRealm,
    iceSummary,
    maxCallDurationSeconds: getWebRtcMaxCallDurationSeconds(),
    incomingSupported: gatewayReady,
  };

  if (!envStatus.readyForProvider) {
    const callerIds = mergeCallerIdInventory({
      savedRecords,
      overview: null,
      envAllowlist,
    });
    return jsonNoStore({
      success: true,
      providerConfigured: false,
      wssConfigured: gatewayReady,
      wssHostConfigured: Boolean(siperb?.wssUrlMasked ?? wss.wssUrl),
      sipDomainConfigured: Boolean(siperb?.wssUrlMasked ?? wss.sipDomain),
      webrtc: webrtcMeta,
      siperb,
      spoofwaveTrunk: trunk,
      account: null,
      authorizedCallerIds: [],
      callerIds,
      activeCallerId: null,
      providerGap: {
        title: "SpoofWave API Key Required Before WebRTC Calling",
        description:
          "Configure SPOOFWAVE_API_KEY in server environment variables to verify owned SIP accounts and Caller IDs before dialing through Siperb or another WSS gateway.",
      },
    });
  }

  try {
    const { overview } = await fetchCallAccount({ forceRefresh });
    const authorizedCallerIds = buildAuthorizedCallerIdPool(overview);
    const callerIds = mergeCallerIdInventory({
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
      inventory: callerIds,
      sipAccount: primarySip,
      accountCallerId: overview.callerId,
    });

    const gapNotice = gatewayReady
      ? null
      : gw.mode === "siperb" && siperb
        ? {
            title: "Siperb Script Device / Provisioning Incomplete",
            description:
              siperb.apiError ??
              `Siperb API connected, but browser WebRTC requires an enabled Script device (Platform: script, RegistrationMode: Proxy) alongside your "${siperb.preferredConnectionName}" OutboundRegistration connection. Check /diagnostics for details.`,
          }
        : {
            title: "Hosted WebRTC Gateway Required for SpoofWave UDP",
            description:
              "SpoofWave uses standard SIP over UDP (sip.spoofwave.com:5060). Set ALLOW_BROWSER_SIP_WS=true + SIPERB_PAT (zero-VPS hosted WebRTC proxy) or configure a self-hosted Asterisk/FreeSWITCH WSS gateway on /diagnostics.",
          };

    return jsonNoStore({
      success: true,
      providerConfigured: true,
      wssConfigured: gatewayReady,
      wssHostConfigured: Boolean(siperb?.wssUrlMasked ?? wss.wssUrl),
      sipDomainConfigured: Boolean(siperb?.wssUrlMasked ?? wss.sipDomain),
      webrtc: webrtcMeta,
      siperb,
      spoofwaveTrunk: trunk,
      account: overview,
      authorizedCallerIds,
      callerIds,
      activeCallerId,
      providerGap: gapNotice,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "sip-calling-session",
    rateLimitMax: 20,
  });
  if (!guard.ok) return guard.response;

  let body: {
    action?: unknown;
    sip_account_id?: unknown;
    caller_id?: unknown;
    destination?: unknown;
  };
  try {
    body = (await request.json()) as {
      action?: unknown;
      sip_account_id?: unknown;
      caller_id?: unknown;
      destination?: unknown;
    };
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const action =
    body.action === "provision_registration"
      ? "provision_registration"
      : "provision_call";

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

  const secret = getSessionSecret();
  const cookieStore = await cookies();
  const savedRecords = verifySavedCallerIdsToken(
    cookieStore.get(CALLER_IDS_COOKIE_NAME)?.value,
    secret
  );

  let overview = null;
  if (getEnvConfigStatus().readyForProvider) {
    try {
      const accountData = await fetchCallAccount({ forceRefresh: true });
      overview = accountData.overview;
    } catch (err) {
      return handleRouteError(err);
    }
  }

  const inventory = mergeCallerIdInventory({
    savedRecords,
    overview,
    envAllowlist: getAuthorizedCallerIdsFromEnv(),
  });
  const targetSip =
    overview?.sipAccounts.find((a) => a.id === sipCheck.value) ?? null;

  if (action === "provision_registration") {
    const autoCaller = resolveAutoCallerIdForSipAccount({
      inventory,
      sipAccount: targetSip,
      accountCallerId: overview?.callerId ?? null,
    });
    try {
      const sessionConfig = await provisionWebRtcGatewaySession({
        sipAccountId: sipCheck.value,
        callerIdDigits: autoCaller?.digits ?? null,
        callerDisplayName: autoCaller?.label ?? null,
      });
      safeLog("info", "sip_ws_registration_session_provisioned", {
        sipAccountId: sipCheck.value,
        gatewayMode: sessionConfig.gatewayMode,
      });
      return jsonNoStore({
        success: true,
        session: sessionConfig,
      });
    } catch (err) {
      return handleRouteError(err);
    }
  }

  let destinationDigits: string | null = null;
  if (body.destination !== undefined && body.destination !== null) {
    const destCheck = validateE164Digits(body.destination);
    if (!destCheck.valid || !destCheck.digits) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_destination_number",
          message:
            destCheck.error ??
            "Destination number must be 7-15 international digits in E.164 format.",
        },
        { status: 400 }
      );
    }
    destinationDigits = destCheck.digits;
  }

  const callerCheck = validateE164Digits(body.caller_id);
  if (!callerCheck.valid || !callerCheck.digits) {
    return jsonNoStore(
      {
        success: false,
        error: "unverified_caller_id_required",
        message:
          "Select your provider-permitted SIP Caller ID before initiating an outgoing call.",
      },
      { status: 403 }
    );
  }

  const selectedEntry = inventory.find((item) => item.digits === callerCheck.digits);

  if (!selectedEntry || !selectedEntry.eligibleForOutboundCall) {
    safeLog("warn", "outbound_call_blocked_unverified_caller_id", {
      sipAccountId: sipCheck.value,
      authorized: Boolean(selectedEntry?.authorized),
      providerAssigned: Boolean(selectedEntry?.providerAssigned),
      spoofwaveVerified: Boolean(selectedEntry?.spoofwaveVerified),
    });
    return jsonNoStore(
      {
        success: false,
        error: "unverified_or_unauthorized_caller_id",
        message:
          "Outgoing call blocked: no active provider-assigned Caller ID matched this number on your SIP account. Assign the Caller ID via Manage Caller IDs first.",
      },
      { status: 403 }
    );
  }

  if (
    overview &&
    !isCallerIdPermittedForSipAccount(selectedEntry, targetSip, overview.callerId)
  ) {
    safeLog("warn", "outbound_call_blocked_caller_id_not_permitted_for_sip", {
      sipAccountId: sipCheck.value,
    });
    return jsonNoStore(
      {
        success: false,
        error: "caller_id_not_permitted_for_sip",
        message:
          "Outgoing call blocked: SpoofWave has not assigned this Caller ID to the selected SIP account. Assign it in Manage Caller IDs -> Set as Default first.",
      },
      { status: 403 }
    );
  }

  try {
    const sessionConfig = await provisionWebRtcGatewaySession({
      sipAccountId: sipCheck.value,
      callerIdDigits: selectedEntry.digits,
      callerDisplayName: selectedEntry.label,
      destinationDigits,
    });
    safeLog("info", "sip_ws_session_provisioned", {
      sipAccountId: sipCheck.value,
      gatewayMode: sessionConfig.gatewayMode,
      matchedConnection: sessionConfig.matchedConnection?.name ?? null,
    });
    return jsonNoStore({
      success: true,
      session: sessionConfig,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
