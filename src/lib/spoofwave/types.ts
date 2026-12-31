export interface SpoofWaveSipAccountRaw {
  id: number;
  name: string | null;
  username: string | null;
  password?: string | null;
  callerid: string | null;
  mode: "dynamic" | "static_ip" | string;
  host: string | null;
  status: number | null;
  context?: string | null;
  codec?: string | null;
  nat?: string | null;
  qualify?: string | null;
  accountcode?: string | null;
  max_contacts?: number | null;
  allow?: string | null;
  disallow?: string | null;
}

export interface SafeSipAccount {
  id: number;
  name: string;
  username: string;
  hasPassword: boolean;
  passwordDisplay: string;
  callerId: string | null;
  mode: "dynamic" | "static_ip" | string;
  host: string | null;
  status: number | null;
  statusLabel: "Active" | "Inactive" | "Unknown";
  context: string | null;
  codec: string | null;
  nat: string | null;
  qualify: string | null;
  accountcode: string | null;
  maxContacts: number | null;
  allow: string | null;
  disallow: string | null;
}

export interface SpoofWaveCallAccountResponse {
  success: boolean;
  message?: string;
  balance?: string;
  plan_id?: number | null;
  plan_name?: string | null;
  callerid?: string | null;
  selected_sip_account_id?: number | null;
  sip_accounts?: SpoofWaveSipAccountRaw[];
  error?: string;
  retry_after?: number;
}

export interface SafeAccountOverview {
  balance: string;
  balanceNumber: number;
  currency: "USD";
  planId: number | null;
  planName: string | null;
  callerId: string | null;
  selectedSipAccountId: number | null;
  sipAccounts: SafeSipAccount[];
  message: string;
  fetchedAt: string;
  authMode: "bearer_api_key" | "legacy_credentials";
}

export interface SpoofWavePlan {
  id: number;
  name: string;
}

export interface NormalizedCallRate {
  destination: string;
  prefix: string;
  rateInitial: number;
  rateFormatted: string;
  initBlock: number;
  billingBlock: number;
  planName: string;
}

export interface SpoofWaveSmsOption {
  name: string;
  type: string;
  price: string;
}

export interface SpoofWaveSmsCountry {
  country: string;
  prefix: string;
  default_price: string;
  options: SpoofWaveSmsOption[];
}

export interface SpoofWaveSmsRatesResponse {
  success: boolean;
  mode: "sms";
  currency: string;
  unit: string;
  updated?: string;
  count: number;
  countries: SpoofWaveSmsCountry[];
}

export interface HlrResult {
  number: string;
  status: "pending" | "processing" | "completed" | "failed" | string;
  valid: boolean | null;
  live: boolean | null;
  number_status?: string;
  country?: string;
  network?: string;
  reason_code?: string;
  fallback?: string;
  reason?: string;
}

export interface HlrJob {
  id: string;
  state: string;
  total: number;
  charged: number | null;
  refund: number;
  message: string;
  results: HlrResult[];
  created_at: number;
}

export interface HlrResponse {
  success: boolean;
  currency: "USD";
  price_per_number: number;
  job: HlrJob;
  message?: string;
}

export interface AuthorizedCallerIdEntry {
  digits: string;
  formatted: string;
  sources: Array<"env_allowlist" | "owned_sip_account" | "account_default">;
  assignedSipAccountIds: number[];
}

export interface ProviderCapabilityItem {
  id: string;
  feature: string;
  status: "supported" | "partial" | "undocumented";
  endpoint: string;
  details: string;
}

export const PROVIDER_CAPABILITY_MATRIX: ProviderCapabilityItem[] = [
  {
    id: "account_overview",
    feature: "Account balance, active plan & owned SIP accounts",
    status: "supported",
    endpoint: "POST /api/call",
    details:
      "Documented via SIP portal Bearer API key (call:read) or legacy credentials.",
  },
  {
    id: "plan_switching",
    feature: "Switch account billing plan",
    status: "supported",
    endpoint: "POST /api/call ({ plan_id })",
    details: "Supported via call:write scope against documented plans.",
  },
  {
    id: "caller_id_update",
    feature: "Assign Caller ID to owned SIP account",
    status: "partial",
    endpoint: "POST /api/call ({ sip_account_id, callerid })",
    details:
      "Updates Caller ID directly on owned SIP accounts so SpoofWave determines whether the assignment is permitted. SpoofWave's OpenAPI exposes no independent OTP ownership-verification endpoint.",
  },
  {
    id: "public_rates",
    feature: "Call plans, Call rates & SMS route pricing",
    status: "partial",
    endpoint: "GET /api/rates",
    details:
      "Publicly accessible without credentials. Live server supports ?sms and ?plan=<id>&q=<term>&all=1; documented ?page/?limit and ?call&number currently return 'invalid API action' on live API.",
  },
  {
    id: "hlr_lookup",
    feature: "Paid HLR number validation ($0.01/number)",
    status: "supported",
    endpoint: "POST /api/call (action: hlr_lookup / hlr_status)",
    details:
      "Supported with hlr:run and hlr:read scopes plus idempotency protection.",
  },
  {
    id: "call_history_cdr",
    feature: "Call History / Call Detail Records (CDR)",
    status: "undocumented",
    endpoint: "Not present in openapi.yaml v1.0.0",
    details:
      "SpoofWave documentation provides no CDR/call-history endpoint. MyWave does not fabricate records.",
  },
  {
    id: "sip_websocket_gateway",
    feature: "Browser SIP-over-WebSocket (WebPhone WSS) configuration",
    status: "undocumented",
    endpoint: "Not present in openapi.yaml v1.0.0",
    details:
      "SpoofWave mentions a portal browser webphone in prefix docs but omits WSS URL, SIP realm, and ephemeral WebRTC credentials from API docs. Configurable optionally via env if supplied by provider support.",
  },
  {
    id: "billing_topup",
    feature: "Direct wallet top-up & payment initiation",
    status: "undocumented",
    endpoint: "Not present in openapi.yaml v1.0.0",
    details:
      "SpoofWave exposes balance readback via POST /api/call but provides no official wallet top-up, deposit invoice, or payment-method API in openapi.yaml v1.0.0. Direct in-dashboard top-ups require an official billing/payment API from SpoofWave.",
  },
];
