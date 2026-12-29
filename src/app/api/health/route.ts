import { connection } from "next/server";
import { jsonNoStore } from "@/lib/api-response";
import { getEnvConfigStatus } from "@/lib/env";

export async function GET() {
  await connection();
  const status = getEnvConfigStatus();
  return jsonNoStore({
    ok: true,
    service: "mywave",
    timestamp: new Date().toISOString(),
    config: {
      readyForAuth: status.readyForAuth,
      readyForProvider: status.readyForProvider,
      ownerPasswordConfigured: status.ownerPasswordConfigured,
      sessionSecretConfigured: status.sessionSecretConfigured,
      sessionSecretStrong: status.sessionSecretStrong,
      spoofwaveApiKeyConfigured: status.spoofwaveApiKeyConfigured,
      wssCallingConfigured: status.wssCallingConfigured,
    },
  });
}
