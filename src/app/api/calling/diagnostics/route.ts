import { guardProtectedRoute, jsonNoStore } from "@/lib/api-response";
import { getEnvConfigStatus } from "@/lib/env";
import { fetchCallAccount } from "@/lib/spoofwave/client";
import type { SafeAccountOverview } from "@/lib/spoofwave/types";
import { buildWebRtcDiagnostics } from "@/lib/webrtc/gateway-adapter";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, {
    rateLimitKey: "calling-diagnostics",
  });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  const envStatus = getEnvConfigStatus();
  let overview: SafeAccountOverview | null = null;
  let providerError: string | null = null;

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

  const diagnostics = buildWebRtcDiagnostics({ overview, providerError });

  return jsonNoStore({
    success: true,
    diagnostics,
  });
}
