export interface ValidationResult<T> {
  valid: boolean;
  value?: T;
  error?: string;
}

/**
 * Validates international phone numbers / Caller IDs and strips leading '+'
 * or formatting spaces/hyphens/parentheses into pure E.164 digits (`^[1-9][0-9]{6,14}$`).
 */
export function validateE164Digits(input: unknown): {
  valid: boolean;
  digits?: string;
  error?: string;
} {
  if (typeof input !== "string") {
    return { valid: false, error: "Phone number must be a string." };
  }
  const cleaned = input.trim().replace(/[\s().-]/g, "");
  const withoutPlus = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;

  if (!/^[1-9][0-9]{6,14}$/.test(withoutPlus)) {
    return {
      valid: false,
      error:
        "Enter 7 to 15 international digits with country code (no leading zero, letters, or symbols).",
    };
  }
  return { valid: true, digits: withoutPlus };
}

export function validatePositiveInt(
  input: unknown,
  fieldName: string,
  max = 1_000_000_000
): ValidationResult<number> {
  const num =
    typeof input === "number"
      ? input
      : typeof input === "string" && /^\d+$/.test(input.trim())
        ? Number.parseInt(input.trim(), 10)
        : Number.NaN;

  if (!Number.isInteger(num) || num < 1 || num > max) {
    return {
      valid: false,
      error: `${fieldName} must be a positive integer.`,
    };
  }
  return { valid: true, value: num };
}

export function validateSearchQuery(
  input: unknown,
  maxLength = 100
): ValidationResult<string> {
  if (input === undefined || input === null) {
    return { valid: true, value: "" };
  }
  if (typeof input !== "string") {
    return { valid: false, error: "Search query must be a string." };
  }
  const trimmed = input.trim();
  if (trimmed.length > maxLength) {
    return {
      valid: false,
      error: `Search query cannot exceed ${maxLength} characters.`,
    };
  }
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return {
      valid: false,
      error: "Search query contains invalid control characters.",
    };
  }
  return { valid: true, value: trimmed };
}

export function validateHlrIdempotencyKey(input: unknown): ValidationResult<string> {
  if (typeof input !== "string") {
    return { valid: false, error: "Idempotency key is required." };
  }
  const trimmed = input.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(trimmed)) {
    return {
      valid: false,
      error:
        "Idempotency key must be 8-128 chars starting with a letter/digit (allowed: A-Z, a-z, 0-9, ., _, :, -).",
    };
  }
  return { valid: true, value: trimmed };
}

export function validateHlrJobId(input: unknown): ValidationResult<string> {
  if (typeof input !== "string") {
    return { valid: false, error: "Job ID is required." };
  }
  const trimmed = input.trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(trimmed)) {
    return { valid: false, error: "Job ID must be a 32-character hex identifier." };
  }
  return { valid: true, value: trimmed };
}

export function validateCallerIdLabel(input: unknown): ValidationResult<string> {
  if (typeof input !== "string") {
    return { valid: false, error: "Label must be a string." };
  }
  if (/[\x00-\x1F\x7F]/.test(input)) {
    return {
      valid: false,
      error: "Label contains invalid control characters.",
    };
  }
  const trimmed = input.trim().replace(/\s+/g, " ");
  if (trimmed.length < 1 || trimmed.length > 40) {
    return {
      valid: false,
      error: "Label must be between 1 and 40 characters.",
    };
  }
  return { valid: true, value: trimmed };
}

/**
 * Verifies same-origin for mutating requests (CSRF defense-in-depth alongside SameSite=Lax).
 */
export function validateSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");

  if (!origin) {
    // Non-browser curl/API calls or same-origin requests without Origin header:
    // if Sec-Fetch-Site is provided, block cross-site browser requests.
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return false;
    }
    return true;
  }

  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}
