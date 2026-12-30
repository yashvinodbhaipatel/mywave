import { validateE164Digits } from "@/lib/validation";

export interface CountryDialCodeOption {
  iso: string;
  name: string;
  dialCode: string;
}

export const COUNTRY_DIAL_CODES: CountryDialCodeOption[] = [
  { iso: "US", name: "United States / Canada", dialCode: "1" },
  { iso: "IN", name: "India", dialCode: "91" },
  { iso: "GB", name: "United Kingdom", dialCode: "44" },
  { iso: "AE", name: "United Arab Emirates", dialCode: "971" },
  { iso: "AU", name: "Australia", dialCode: "61" },
  { iso: "DE", name: "Germany", dialCode: "49" },
  { iso: "FR", name: "France", dialCode: "33" },
  { iso: "TR", name: "Turkey", dialCode: "90" },
  { iso: "SA", name: "Saudi Arabia", dialCode: "966" },
  { iso: "SG", name: "Singapore", dialCode: "65" },
  { iso: "ES", name: "Spain", dialCode: "34" },
  { iso: "IT", name: "Italy", dialCode: "39" },
  { iso: "NL", name: "Netherlands", dialCode: "31" },
  { iso: "CH", name: "Switzerland", dialCode: "41" },
  { iso: "SE", name: "Sweden", dialCode: "46" },
  { iso: "PL", name: "Poland", dialCode: "48" },
  { iso: "BR", name: "Brazil", dialCode: "55" },
  { iso: "MX", name: "Mexico", dialCode: "52" },
  { iso: "JP", name: "Japan", dialCode: "81" },
  { iso: "KR", name: "South Korea", dialCode: "82" },
  { iso: "MY", name: "Malaysia", dialCode: "60" },
  { iso: "ID", name: "Indonesia", dialCode: "62" },
  { iso: "PH", name: "Philippines", dialCode: "63" },
  { iso: "ZA", name: "South Africa", dialCode: "27" },
  { iso: "NG", name: "Nigeria", dialCode: "234" },
  { iso: "EG", name: "Egypt", dialCode: "20" },
  { iso: "PK", name: "Pakistan", dialCode: "92" },
  { iso: "BD", name: "Bangladesh", dialCode: "880" },
];

const SORTED_BY_PREFIX_LEN = [...COUNTRY_DIAL_CODES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

export function splitE164IntoCountryAndLocal(rawE164: string): {
  dialCode: string;
  localDigits: string;
} | null {
  const cleaned = rawE164.trim().replace(/[\s().-]/g, "");
  const digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
  if (!/^[1-9][0-9]{6,14}$/.test(digits)) {
    return null;
  }

  for (const option of SORTED_BY_PREFIX_LEN) {
    if (digits.startsWith(option.dialCode) && digits.length > option.dialCode.length + 3) {
      return {
        dialCode: option.dialCode,
        localDigits: digits.slice(option.dialCode.length),
      };
    }
  }
  return null;
}

export function composeE164FromCountryAndInput(
  selectedDialCode: string,
  rawInput: string
): {
  valid: boolean;
  digits?: string;
  formatted?: string;
  matchedDialCode?: string;
  error?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: "Enter a destination phone number.",
    };
  }

  const stripped = trimmed.replace(/[\s().-]/g, "");
  if (stripped.startsWith("+")) {
    const check = validateE164Digits(stripped);
    if (!check.valid || !check.digits) {
      return { valid: false, error: check.error };
    }
    const matched = splitE164IntoCountryAndLocal(check.digits);
    return {
      valid: true,
      digits: check.digits,
      formatted: `+${check.digits}`,
      matchedDialCode: matched?.dialCode ?? selectedDialCode,
    };
  }

  const localDigits = stripped.replace(/^0+/, "");
  if (!/^[0-9]{4,14}$/.test(localDigits)) {
    return {
      valid: false,
      error: "Enter digits only (no letters or symbols), or paste a full +E.164 number.",
    };
  }

  const cleanCode = selectedDialCode.replace(/[^0-9]/g, "");
  const combined = `${cleanCode}${localDigits}`;
  const check = validateE164Digits(combined);
  if (!check.valid || !check.digits) {
    return { valid: false, error: check.error };
  }

  return {
    valid: true,
    digits: check.digits,
    formatted: `+${check.digits}`,
    matchedDialCode: cleanCode,
  };
}
