import crypto from "node:crypto";
import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import { safeLog } from "@/lib/logger";
import { getHlrStatus, startHlrLookup } from "@/lib/spoofwave/client";
import {
  validateE164Digits,
  validateHlrIdempotencyKey,
  validateHlrJobId,
} from "@/lib/validation";

export async function POST(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "hlr",
    rateLimitMax: 20,
  });
  if (!guard.ok) return guard.response;

  let body: {
    action?: unknown;
    number?: unknown;
    idempotency_key?: unknown;
    job_id?: unknown;
    confirmedCostAck?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  if (body.action === "hlr_status") {
    const jobCheck = validateHlrJobId(body.job_id);
    if (!jobCheck.valid || !jobCheck.value) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_job_id",
          message: jobCheck.error ?? "Invalid HLR job_id.",
        },
        { status: 400 }
      );
    }

    try {
      const result = await getHlrStatus(jobCheck.value);
      return jsonNoStore(result);
    } catch (err) {
      return handleRouteError(err);
    }
  }

  if (body.action === "hlr_lookup") {
    if (body.confirmedCostAck !== true) {
      return jsonNoStore(
        {
          success: false,
          error: "cost_confirmation_required",
          message:
            "HLR lookup charges $0.01 USD from your SpoofWave balance. Explicit confirmation is required.",
        },
        { status: 400 }
      );
    }

    const numCheck = validateE164Digits(body.number);
    if (!numCheck.valid || !numCheck.digits) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_number",
          message: numCheck.error ?? "Invalid phone number.",
        },
        { status: 400 }
      );
    }

    const rawKey =
      typeof body.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key
        : `mywave-hlr-${crypto.randomBytes(8).toString("hex")}`;

    const keyCheck = validateHlrIdempotencyKey(rawKey);
    if (!keyCheck.valid || !keyCheck.value) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_idempotency_key",
          message: keyCheck.error ?? "Invalid idempotency_key.",
        },
        { status: 400 }
      );
    }

    try {
      const result = await startHlrLookup({
        number: `+${numCheck.digits}`,
        idempotencyKey: keyCheck.value,
      });
      safeLog("info", "hlr_lookup_started", {
        jobId: result.job?.id,
        state: result.job?.state,
      });
      return jsonNoStore(result);
    } catch (err) {
      return handleRouteError(err);
    }
  }

  return jsonNoStore(
    {
      success: false,
      error: "invalid_action",
      message: "Action must be 'hlr_lookup' or 'hlr_status'.",
    },
    { status: 400 }
  );
}
