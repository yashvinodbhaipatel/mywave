import { guardProtectedRoute, jsonNoStore } from "@/lib/api-response";
import {
  getEnvConfigStatus,
  getSpoofWaveSipTrunkConfig,
  getWebRtcGatewayEnv,
} from "@/lib/env";
import { inspectSiperbDiagnostics, provisionSiperbBrowserSession } from "@/lib/siperb/client";
import { fetchCallAccount } from "@/lib/spoofwave/client";
import type { SafeAccountOverview } from "@/lib/spoofwave/types";
import {
  buildWebRtcDiagnostics,
  inspectSipDomainDns,
} from "@/lib/webrtc/gateway-adapter";
import { getWebRtcIceTimeoutMs, provisionWebRtcIceServers } from "@/lib/webrtc/ice";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, {
    rateLimitKey: "calling-diagnostics",
  });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  const envStatus = getEnvConfigStatus();
  const trunk = getSpoofWaveSipTrunkConfig();
  let overview: SafeAccountOverview | null = null;
  let providerError: string | null = null;

  const dnsProbePromise = inspectSipDomainDns(trunk.domain);
  const siperbPromise = inspectSiperbDiagnostics();

  if (!envStatus.readyForProvider) {
    providerError =
      "SPOOFWAVE_API_KEY is not configured. Add it in .env.local (or Vercel Env) to inspect live SIP account compatibility.";
  } else {
    try {
      const accountData = await fetchCallAccount({ forceRefresh });
      overview = accountData.overview;
    } catch (err) {
      providerError =
        err instanceof Error
          ? err.message
          : "Failed to retrieve SpoofWave account metadata.";
    }
  }

  const [dnsProbe, siperb] = await Promise.all([dnsProbePromise, siperbPromise]);
  const diagnostics = buildWebRtcDiagnostics({
    overview,
    providerError,
    dnsProbe,
    siperb,
  });

  return jsonNoStore({
    success: true,
    diagnostics,
  });
}

export async function POST(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "calling-diagnostics-probe",
    rateLimitMax: 20,
  });
  if (!guard.ok) return guard.response;

  const gw = getWebRtcGatewayEnv();
  const iceServers = [...provisionWebRtcIceServers("diag_probe")];

  if (gw.mode === "siperb") {
    try {
      const siperbSession = await provisionSiperbBrowserSession();
      for (const s of siperbSession.iceServers) {
        iceServers.push({
          urls: s.urls,
          username: s.username,
          credential: s.credential,
        });
      }
    } catch {
      // Fallback below if Siperb Script device is not ready yet
    }
    if (iceServers.length === 0) {
      iceServers.push({ urls: "stun:stun.l.google.com:19302" });
    }
  }

  return jsonNoStore({
    success: true,
    iceServers,
    iceGatheringTimeoutMs: getWebRtcIceTimeoutMs(),
  });
}
