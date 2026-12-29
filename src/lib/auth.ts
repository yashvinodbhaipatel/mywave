import crypto from "node:crypto";

export const SESSION_COOKIE_NAME = "mywave_session";

export interface SessionPayload {
  v: 1;
  sub: "owner";
  iat: number;
  exp: number;
  jti: string;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + padding, "base64");
}

function signData(data: string, secret: string): string {
  return toBase64Url(crypto.createHmac("sha256", secret).update(data).digest());
}

/**
 * Constant-time password verification using SHA-256 digests so
 * input length never leaks through early returns.
 */
export function verifyOwnerPassword(
  submittedPassword: string,
  configuredPassword: string
): boolean {
  if (!submittedPassword || !configuredPassword) {
    return false;
  }
  const submittedDigest = crypto.createHash("sha256").update(submittedPassword, "utf8").digest();
  const configuredDigest = crypto.createHash("sha256").update(configuredPassword, "utf8").digest();
  return crypto.timingSafeEqual(submittedDigest, configuredDigest);
}

export function createSessionToken(
  secret: string,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000)
): { token: string; payload: SessionPayload } {
  if (!secret || secret.length < 16) {
    throw new Error("SESSION_SECRET must be at least 16 characters long.");
  }
  const payload: SessionPayload = {
    v: 1,
    sub: "owner",
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
    jti: crypto.randomBytes(12).toString("hex"),
  };

  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signature = signData(encodedPayload, secret);
  return {
    token: `${encodedPayload}.${signature}`,
    payload,
  };
}

export function verifySessionToken(
  token: string | undefined,
  secret: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000)
): SessionPayload | null {
  if (!token || !secret || secret.length < 16) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) {
    return null;
  }

  const expectedSignature = signData(encodedPayload, secret);
  const providedBuf = Buffer.from(providedSignature, "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encodedPayload).toString("utf8")) as Partial<SessionPayload>;
    if (
      parsed.v !== 1 ||
      parsed.sub !== "owner" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      typeof parsed.jti !== "string"
    ) {
      return null;
    }

    if (parsed.exp <= nowSeconds || parsed.iat > nowSeconds + 60) {
      return null;
    }

    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

export function getSessionCookieOptions(maxAgeSeconds: number) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}
