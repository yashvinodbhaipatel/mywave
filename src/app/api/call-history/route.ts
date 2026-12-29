import { guardProtectedRoute, jsonNoStore } from "@/lib/api-response";
import { getEnvConfigStatus } from "@/lib/env";
import { fetchCallAccount } from "@/lib/spoofwave/client";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "call-history" });
  if (!guard.ok) return guard.response;

  let sipAccounts: Array<{ id: number; name: string; username: string; callerId: string | null }> =
    [];

  if (getEnvConfigStatus().readyForProvider) {
    try {
      const { overview } = await fetchCallAccount();
      sipAccounts = overview.sipAccounts.map((acc) => ({
        id: acc.id,
        name: acc.name,
        username: acc.username,
        callerId: acc.callerId,
      }));
    } catch {
      // Non-fatal: still return honest provider capability report
    }
  }

  return jsonNoStore({
    success: true,
    supported: false,
    providerGap: {
      title: "Provider CDR Endpoint Not Available in SpoofWave Documentation",
      description:
        "SpoofWave's official OpenAPI specification (docs.spoofwave.com/openapi.yaml v1.0.0) documents account management (POST /api/call), public rates (GET /api/rates), SMS delivery status by ID (GET /api/sip-sms?id=...), and HLR jobs—but does not expose a Call Detail Records (CDR) or call history listing endpoint.",
      missingEndpoint: "GET /api/call/history or POST /api/call (action: cdr_list)",
      requiredFields: [
        "call_id",
        "started_at (ISO 8601 / Unix timestamp)",
        "duration_seconds",
        "status (answered / busy / failed / no_answer)",
        "sip_account_id",
        "callerid",
        "destination",
        "cost_usd",
      ],
    },
    sipAccounts,
    records: [],
  });
}
