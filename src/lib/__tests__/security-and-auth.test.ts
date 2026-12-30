import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  verifyOwnerPassword,
  verifySessionToken,
} from "@/lib/auth";
import { sanitizeForLog } from "@/lib/logger";
import { checkRateLimit, resetRateLimitsForTests } from "@/lib/rate-limit";
import {
  validateE164Digits,
  validateHlrIdempotencyKey,
  validateHlrJobId,
  validatePositiveInt,
  validateSameOrigin,
  validateSearchQuery,
} from "@/lib/validation";

describe("Authentication & Signed Session Tokens", () => {
  const secret = "super-secure-session-secret-123456";

  it("verifies owner password in constant time", () => {
    expect(verifyOwnerPassword("my-secret-pass", "my-secret-pass")).toBe(true);
    expect(verifyOwnerPassword("my-secret-pas", "my-secret-pass")).toBe(false);
    expect(verifyOwnerPassword("wrong-password!", "my-secret-pass")).toBe(false);
    expect(verifyOwnerPassword("", "my-secret-pass")).toBe(false);
  });

  it("creates and verifies valid HMAC-SHA256 session tokens", () => {
    const now = 1_750_000_000;
    const { token, payload } = createSessionToken(secret, 3600, now);
    expect(payload.exp).toBe(now + 3600);

    const verified = verifySessionToken(token, secret, now + 10);
    expect(verified).not.toBeNull();
    expect(verified?.sub).toBe("owner");
    expect(verified?.jti).toBe(payload.jti);
  });

  it("rejects expired or tampered session tokens", () => {
    const now = 1_750_000_000;
    const { token } = createSessionToken(secret, 60, now);

    // Expired
    expect(verifySessionToken(token, secret, now + 61)).toBeNull();

    // Tampered signature
    const [body, sig] = token.split(".");
    const tamperedSig = sig.slice(0, -1) + (sig.endsWith("a") ? "b" : "a");
    expect(verifySessionToken(`${body}.${tamperedSig}`, secret, now + 5)).toBeNull();

    // Wrong secret
    expect(verifySessionToken(token, "different-secret-value-9999", now + 5)).toBeNull();
  });
});

describe("Input Validation & CSRF Checks", () => {
  it("normalizes and validates international E.164 digits", () => {
    expect(validateE164Digits("+1 (202) 555-0123")).toEqual({
      valid: true,
      digits: "12025550123",
    });
    expect(validateE164Digits("905551234567")).toEqual({
      valid: true,
      digits: "905551234567",
    });
    expect(validateE164Digits("01234567").valid).toBe(false);
    expect(validateE164Digits("123").valid).toBe(false);
    expect(validateE164Digits("1202555abcd").valid).toBe(false);
  });

  it("validates positive integers, queries, and HLR fields", () => {
    expect(validatePositiveInt("42", "plan_id")).toEqual({ valid: true, value: 42 });
    expect(validatePositiveInt(0, "plan_id").valid).toBe(false);
    expect(validatePositiveInt(-5, "plan_id").valid).toBe(false);

    expect(validateSearchQuery("  Germany  ")).toEqual({
      valid: true,
      value: "Germany",
    });
    expect(validateSearchQuery("a".repeat(101)).valid).toBe(false);

    expect(validateHlrIdempotencyKey("hlr-order-20261229-001").valid).toBe(true);
    expect(validateHlrIdempotencyKey("short").valid).toBe(false);
    expect(validateHlrJobId("0123456789abcdef0123456789abcdef").valid).toBe(true);
    expect(validateHlrJobId("not-a-job-id").valid).toBe(false);
  });

  it("enforces same-origin CSRF checks", () => {
    const sameOriginReq = new Request("https://mywave.vercel.app/api/caller-ids", {
      method: "POST",
      headers: {
        origin: "https://mywave.vercel.app",
        host: "mywave.vercel.app",
      },
    });
    expect(validateSameOrigin(sameOriginReq)).toBe(true);

    const crossOriginReq = new Request("https://mywave.vercel.app/api/caller-ids", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        host: "mywave.vercel.app",
      },
    });
    expect(validateSameOrigin(crossOriginReq)).toBe(false);
  });
});

describe("Rate Limiter & Safe Logging", () => {
  it("blocks requests exceeding sliding window limit and resets after window", () => {
    resetRateLimitsForTests();
    const base = 1_750_000_000_000;
    expect(checkRateLimit("test:1.2.3.4", 2, 10_000, base).allowed).toBe(true);
    expect(checkRateLimit("test:1.2.3.4", 2, 10_000, base + 500).allowed).toBe(true);
    const blocked = checkRateLimit("test:1.2.3.4", 2, 10_000, base + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    expect(checkRateLimit("test:1.2.3.4", 2, 10_000, base + 10_001).allowed).toBe(true);
  });

  it("redacts sensitive credentials from log objects", () => {
    const sanitized = sanitizeForLog({
      authorization: "Bearer sk_live_secret_token",
      SPOOFWAVE_API_KEY: "secret_key",
      SPOOFWAVE_SIP_PASSWORD: "sip_trunk_password",
      SIPERB_PAT: "siperb_pat_value",
      "X-Siperb-Sid": "sid_value",
      nested: {
        password: "pw",
        sipJwt: "jwt_value",
        sipPassword: "proxy_pw",
        note: "Bearer abc.123.xyz",
      },
    }) as Record<string, unknown>;

    expect(sanitized.authorization).toBe("[REDACTED]");
    expect(sanitized.SPOOFWAVE_API_KEY).toBe("[REDACTED]");
    expect(sanitized.SPOOFWAVE_SIP_PASSWORD).toBe("[REDACTED]");
    expect(sanitized.SIPERB_PAT).toBe("[REDACTED]");
    expect(sanitized["X-Siperb-Sid"]).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).sipJwt).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).sipPassword).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).note).toBe("Bearer [REDACTED]");
  });
});
