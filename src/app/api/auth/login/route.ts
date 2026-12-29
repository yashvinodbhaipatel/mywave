import { jsonNoStore } from "@/lib/api-response";
import {
  createSessionToken,
  getSessionCookieOptions,
  verifyOwnerPassword,
} from "@/lib/auth";
import {
  getOwnerPassword,
  getSessionSecret,
  getSessionTtlSeconds,
} from "@/lib/env";
import { safeLog } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { validateSameOrigin } from "@/lib/validation";

export async function POST(request: Request) {
  if (!validateSameOrigin(request)) {
    return jsonNoStore(
      {
        success: false,
        error: "forbidden_origin",
        message: "Cross-origin sign-in rejected.",
      },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit(`auth:login:${ip}`, 8, 15 * 60_000);
  if (!rl.allowed) {
    safeLog("warn", "login_rate_limited", { ip });
    return jsonNoStore(
      {
        success: false,
        error: "too_many_login_attempts",
        message: `Too many sign-in attempts. Wait ${rl.retryAfterSeconds} seconds before trying again.`,
        retryAfterSeconds: rl.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      }
    );
  }

  const configuredPassword = getOwnerPassword();
  const sessionSecret = getSessionSecret();

  if (!configuredPassword || !sessionSecret || sessionSecret.length < 16) {
    return jsonNoStore(
      {
        success: false,
        error: "server_misconfigured",
        message:
          "Authentication environment variables are incomplete. Set MYWAVE_PASSWORD and SESSION_SECRET (>= 16 characters).",
      },
      { status: 503 }
    );
  }

  let body: { password?: unknown };
  try {
    body = (await request.json()) as { password?: unknown };
  } catch {
    return jsonNoStore(
      {
        success: false,
        error: "invalid_json",
        message: "Invalid request payload.",
      },
      { status: 400 }
    );
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    return jsonNoStore(
      {
        success: false,
        error: "missing_password",
        message: "Password is required.",
      },
      { status: 400 }
    );
  }

  if (!verifyOwnerPassword(password, configuredPassword)) {
    safeLog("warn", "login_failed", { ip });
    return jsonNoStore(
      {
        success: false,
        error: "invalid_credentials",
        message: "Incorrect dashboard password.",
      },
      { status: 401 }
    );
  }

  const ttlSeconds = getSessionTtlSeconds();
  const { token, payload } = createSessionToken(sessionSecret, ttlSeconds);
  const cookieOpts = getSessionCookieOptions(ttlSeconds);

  safeLog("info", "login_succeeded", { ip, exp: payload.exp });

  const response = jsonNoStore({
    success: true,
    expiresAt: payload.exp,
  });
  response.cookies.set(cookieOpts.name, token, {
    httpOnly: cookieOpts.httpOnly,
    sameSite: cookieOpts.sameSite,
    secure: cookieOpts.secure,
    path: cookieOpts.path,
    maxAge: cookieOpts.maxAge,
  });

  return response;
}
