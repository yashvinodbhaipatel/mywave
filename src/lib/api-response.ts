import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { requireApiSession } from "@/lib/session";
import { SpoofWaveApiError } from "@/lib/spoofwave/client";
import { validateSameOrigin } from "@/lib/validation";

export function jsonNoStore(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> }
): NextResponse {
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: {
      "Cache-Control": "no-store",
      ...(init?.headers ?? {}),
    },
  });
}

export async function guardProtectedRoute(
  request: Request,
  options?: {
    requireCsrf?: boolean;
    rateLimitKey?: string;
    rateLimitMax?: number;
    rateLimitWindowMs?: number;
  }
): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  const ip = getClientIp(request);
  const rl = checkRateLimit(
    `${options?.rateLimitKey ?? "api"}:${ip}`,
    options?.rateLimitMax ?? 60,
    options?.rateLimitWindowMs ?? 60_000
  );

  if (!rl.allowed) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          success: false,
          error: "too_many_requests",
          message: `Too many requests. Please retry after ${rl.retryAfterSeconds} seconds.`,
          retryAfterSeconds: rl.retryAfterSeconds,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        }
      ),
    };
  }

  if (options?.requireCsrf && !validateSameOrigin(request)) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          success: false,
          error: "forbidden_origin",
          message: "Cross-origin request rejected.",
        },
        { status: 403 }
      ),
    };
  }

  const auth = await requireApiSession();
  if (!auth.ok) {
    return { ok: false, response: auth.response };
  }

  return { ok: true };
}

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof SpoofWaveApiError) {
    const headers: Record<string, string> = {};
    if (err.retryAfterSeconds) {
      headers["Retry-After"] = String(err.retryAfterSeconds);
    }
    return jsonNoStore(
      {
        success: false,
        error: err.code,
        message: err.message,
        retryAfterSeconds: err.retryAfterSeconds,
      },
      { status: err.status, headers }
    );
  }

  return jsonNoStore(
    {
      success: false,
      error: "internal_error",
      message: "An unexpected server error occurred.",
    },
    { status: 500 }
  );
}
