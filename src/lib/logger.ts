const SENSITIVE_KEYS = new Set([
  "authorization",
  "spoofwave_api_key",
  "mywave_password",
  "session_secret",
  "password",
  "license_key",
  "cookie",
  "set-cookie",
  "token",
  "secret",
  "credential",
  "turn_credential",
  "webrtc_sip_password",
  "webrtc_turn_credential",
  "webrtc_turn_secret",
  "webrtc_auth_shared_secret",
  "siperb_pat",
  "sessiontoken",
  "x-api-key",
  "x-siperb-sid",
  "sipjwt",
  "sip_jwt",
  "sippassword",
]);

const SENSITIVE_KEY_SUFFIX_RE =
  /(?:password|secret|token|jwt|credential|api_key|_pat)$/i;

function isSensitiveLogKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEYS.has(lower) || SENSITIVE_KEY_SUFFIX_RE.test(lower);
}

function redactString(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(
      /(license_key|password|token|secret|X-Siperb-Sid|X-Api-Key)=([^&\s]+)/gi,
      "$1=[REDACTED]"
    );
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[Truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveLogKey(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function safeLog(
  level: "info" | "warn" | "error",
  event: string,
  context?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(context ? { context: sanitizeValue(context) } : {}),
  };

  if (level === "error") {
    console.error(JSON.stringify(payload));
  } else if (level === "warn") {
    console.warn(JSON.stringify(payload));
  } else {
    console.info(JSON.stringify(payload));
  }
}

export function sanitizeForLog(value: unknown): unknown {
  return sanitizeValue(value);
}
