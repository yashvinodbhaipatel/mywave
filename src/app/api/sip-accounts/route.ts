import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import { safeLog } from "@/lib/logger";
import {
  assignAuthorizedCallerId,
  buildAuthorizedCallerIdPool,
  fetchCallAccount,
  fetchPlansList,
  updateBillingPlan,
} from "@/lib/spoofwave/client";
import { validateE164Digits, validatePositiveInt } from "@/lib/validation";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "sip-accounts" });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get("refresh") === "1";

  try {
    const [{ overview }, plans] = await Promise.all([
      fetchCallAccount({ forceRefresh }),
      fetchPlansList().catch(() => []),
    ]);

    return jsonNoStore({
      success: true,
      account: overview,
      authorizedPool: buildAuthorizedCallerIdPool(overview),
      plans,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request) {
  const guard = await guardProtectedRoute(request, {
    requireCsrf: true,
    rateLimitKey: "sip-accounts-write",
    rateLimitMax: 20,
  });
  if (!guard.ok) return guard.response;

  let body: {
    action?: unknown;
    plan_id?: unknown;
    sip_account_id?: unknown;
    callerid?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonNoStore(
      { success: false, error: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  // Update SIP account Caller ID via SpoofWave POST /api/call (with ownership/allowlist check)
  if (
    body.action === "update_caller_id" ||
    (body.sip_account_id !== undefined && body.callerid !== undefined)
  ) {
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

    const cidCheck = validateE164Digits(body.callerid);
    if (!cidCheck.valid || !cidCheck.digits) {
      return jsonNoStore(
        {
          success: false,
          error: "invalid_caller_id",
          message: cidCheck.error ?? "Invalid E.164 Caller ID format.",
        },
        { status: 400 }
      );
    }

    try {
      const result = await assignAuthorizedCallerId({
        sipAccountId: sipCheck.value,
        callerIdInput: cidCheck.digits,
      });
      safeLog("info", "sip_caller_id_updated", {
        sipAccountId: sipCheck.value,
      });
      return jsonNoStore({
        success: true,
        message: result.updatedMessage,
        account: result.overview,
        authorizedPool: result.authorizedPool,
      });
    } catch (err) {
      return handleRouteError(err);
    }
  }

  const planCheck = validatePositiveInt(body.plan_id, "plan_id", 10_000);
  if (!planCheck.valid || !planCheck.value) {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_plan_id",
        message: planCheck.error ?? "Invalid plan_id.",
      },
      { status: 400 }
    );
  }

  try {
    const overview = await updateBillingPlan(planCheck.value);
    safeLog("info", "billing_plan_updated", {
      planId: planCheck.value,
      planName: overview.planName,
    });
    return jsonNoStore({
      success: true,
      message: overview.message,
      account: overview,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
