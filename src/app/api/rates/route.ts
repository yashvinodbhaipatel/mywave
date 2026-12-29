import {
  guardProtectedRoute,
  handleRouteError,
  jsonNoStore,
} from "@/lib/api-response";
import { getEnvConfigStatus } from "@/lib/env";
import {
  fetchCallAccount,
  fetchPlansList,
  fetchSmsRates,
  lookupDestinationRate,
  searchCallRates,
} from "@/lib/spoofwave/client";
import {
  validateE164Digits,
  validatePositiveInt,
  validateSearchQuery,
} from "@/lib/validation";

export async function GET(request: Request) {
  const guard = await guardProtectedRoute(request, { rateLimitKey: "rates" });
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const mode = url.searchParams.get("mode") ?? "call";
  const withAccount = url.searchParams.get("withAccount") === "1";
  const forceRefresh = url.searchParams.get("refresh") === "1";

  let accountBalance: {
    balance: string;
    currency: "USD";
    planId: number | null;
    planName: string | null;
  } | null = null;
  let accountError: string | null = null;

  if (withAccount && getEnvConfigStatus().readyForProvider) {
    try {
      const { overview } = await fetchCallAccount({ forceRefresh });
      accountBalance = {
        balance: overview.balance,
        currency: overview.currency,
        planId: overview.planId,
        planName: overview.planName,
      };
    } catch (err) {
      accountError = err instanceof Error ? err.message : "Could not load account balance.";
    }
  }

  try {
    if (mode === "plans") {
      const plans = await fetchPlansList();
      return jsonNoStore({
        success: true,
        mode: "plans",
        plans,
        accountBalance,
        accountError,
      });
    }

    if (mode === "sms") {
      const qCheck = validateSearchQuery(url.searchParams.get("q") ?? "");
      if (!qCheck.valid) {
        return jsonNoStore(
          { success: false, error: "invalid_query", message: qCheck.error },
          { status: 400 }
        );
      }
      const smsData = await fetchSmsRates(qCheck.value ?? "");
      return jsonNoStore({
        success: true,
        mode: "sms",
        currency: smsData.currency || "USD",
        unit: smsData.unit || "segment",
        updated: smsData.updated ?? null,
        count: smsData.count,
        countries: smsData.countries,
        accountBalance,
        accountError,
      });
    }

    if (mode === "lookup") {
      const numberCheck = validateE164Digits(url.searchParams.get("number"));
      if (!numberCheck.valid || !numberCheck.digits) {
        return jsonNoStore(
          {
            success: false,
            error: "invalid_number",
            message: numberCheck.error ?? "Invalid destination number.",
          },
          { status: 400 }
        );
      }
      const planParam = url.searchParams.get("plan");
      const planCheck = planParam
        ? validatePositiveInt(planParam, "plan", 10_000)
        : { valid: true, value: accountBalance?.planId ?? 1 };
      if (!planCheck.valid || !planCheck.value) {
        return jsonNoStore(
          { success: false, error: "invalid_plan", message: planCheck.error },
          { status: 400 }
        );
      }

      const lookup = await lookupDestinationRate({
        numberDigits: numberCheck.digits,
        planId: planCheck.value,
      });

      return jsonNoStore({
        success: true,
        mode: "lookup",
        numberDigits: numberCheck.digits,
        planId: planCheck.value,
        match: lookup.match,
        sourceMethod: lookup.sourceMethod,
        accountBalance,
        accountError,
      });
    }

    // Default: call catalog filtered search
    const planParam = url.searchParams.get("plan") ?? String(accountBalance?.planId ?? 1);
    const planCheck = validatePositiveInt(planParam, "plan", 10_000);
    if (!planCheck.valid || !planCheck.value) {
      return jsonNoStore(
        { success: false, error: "invalid_plan", message: planCheck.error },
        { status: 400 }
      );
    }

    const qCheck = validateSearchQuery(url.searchParams.get("q") ?? "");
    if (!qCheck.valid) {
      return jsonNoStore(
        { success: false, error: "invalid_query", message: qCheck.error },
        { status: 400 }
      );
    }

    const pageCheck = validatePositiveInt(url.searchParams.get("page") ?? "1", "page", 10_000);
    const limitCheck = validatePositiveInt(url.searchParams.get("limit") ?? "25", "limit", 100);
    const sortParam = url.searchParams.get("sort");
    const sort =
      sortParam === "destination" || sortParam === "rate" || sortParam === "prefix"
        ? sortParam
        : "prefix";
    const dir = url.searchParams.get("dir") === "desc" ? "desc" : "asc";

    const callCatalog = await searchCallRates({
      planId: planCheck.value,
      query: qCheck.value ?? "",
      page: pageCheck.valid && pageCheck.value ? pageCheck.value : 1,
      limit: limitCheck.valid && limitCheck.value ? limitCheck.value : 25,
      sort,
      dir,
    });

    return jsonNoStore({
      success: true,
      mode: "call",
      currency: "USD",
      unit: "minute",
      ...callCatalog,
      accountBalance,
      accountError,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
