# MyWave — Personalized SpoofWave Telecom Dashboard

MyWave is a dark-themed telecommunications operations dashboard built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **Lucide React**, and **Node.js server-side API routes**, integrating with the official [SpoofWave API](https://docs.spoofwave.com/) without a database in V1.

---

## Features & Modules

- **Overview (`/`)**: Live USD balance, active billing plan, owned SIP account counts (`dynamic` vs `static_ip`), SpoofWave rate-limit queue & health status, honest Call Statistics notice, quick navigation, and API coverage matrix.
- **SIP Account Management (`/sip-accounts`)**: Displays owned SIP accounts retrieved via `POST /api/call`, strips raw SIP passwords server-side, supports search/sorting, and switches account billing plans across all 31 live SpoofWave plans (`PATCH /api/sip-accounts`).
- **Authorized SIP Calling (`/calling`)**: Browser WebRTC `SIP.js` console (`UserAgent`, `Registerer`, `Inviter`, incoming `Invitation`) wired for **Siperb Hosted WebRTC Proxy** (`webwave` connection -> SpoofWave `sip.spoofwave.com:5060` UDP) as well as optional self-hosted Asterisk/FreeSWITCH gateways. Includes country code selector, dialpad (`0–9`, `*`, `#` + live DTMF), Answer/Decline controls, Hold/Resume, Mute/Unmute, timer with duration limit, microphone & registration checks, rate check, HLR lookup, and real session call log (never fakes successful calls).
- **8-Layer Connection Diagnostics (`/diagnostics`)**: Distinguishes backend readiness, live Siperb API connectivity (`POST /Login`, `Script` devices, `Connections`), Siperb browser WSS provisioning, microphone permission, SpoofWave SIP registration context, outbound routing readiness, WebRTC DTLS-SRTP/codec/ICE readiness, and actual call test verification (never claims calling works based on `REGISTER` alone).
- **Caller ID Management (`/caller-ids`)**: Assign Caller IDs directly to owned SpoofWave SIP accounts (`POST /api/call`), display `"Assigned by SIP account"` and `"No extra verification needed"` (without falsely claiming independent provider ownership verification), edit display names, and block arbitrary third-party calling without provider confirmation.

---

## Security Architecture (No Database in V1)

- **Server-Side API Proxy**: `SPOOFWAVE_API_KEY` is read exclusively in server-side Route Handlers (`src/app/api/*`) and never sent to browser JavaScript, logs, or `NEXT_PUBLIC_*` variables.
- **Single-Owner Authentication**: `/login` validates `MYWAVE_PASSWORD` using constant-time SHA-256 `crypto.timingSafeEqual`.
- **Signed HTTP-Only Cookies**: `mywave_session` is HMAC-SHA256 signed with `SESSION_SECRET` (`HttpOnly`, `SameSite=Lax`, `Secure` in production, configurable TTL).
- **V1 Caller ID Persistence (No Database)**: Saved Caller IDs created in the `/caller-ids` UI are stored in an HMAC-SHA256 signed `HttpOnly` cookie (`mywave_caller_ids`) signed with `SESSION_SECRET`.
  - **Vercel Persistence Limitations**: Because V1 uses no database and Vercel's serverless filesystem is read-only/ephemeral across instances, signed cookie storage persists across Vercel cold starts within the same browser, supports up to **25 saved Caller IDs** (~4 KB cookie budget), does **not** sync across separate browsers/devices or incognito sessions, and resets if cookies are cleared or `SESSION_SECRET` changes. Adding a database (V2) is required for multi-device sync and durable audit logs.
- **Defense-in-Depth**: Verified in `src/proxy.ts`, `(dashboard)/layout.tsx`, and every protected Route Handler, plus same-origin CSRF checks on mutating requests.
- **Rate Limiting**:
  - **Inbound**: Sliding-window per-IP protection on `/api/auth/login` (8 requests / 15 min) and protected `/api/*` routes.
  - **Outbound (SpoofWave Guard)**: Serialized queue enforcing `>= 450ms` spacing between authenticated SpoofWave requests (protecting against SpoofWave's 3 req/s soft limit and 30-minute timeout) plus automatic HTTP `429` `Retry-After` cooldown tracking.
- **Safe Logging**: `src/lib/logger.ts` automatically redacts Bearer tokens, passwords, `SIPERB_PAT`, `X-Siperb-Sid`, `SipJwt`, `SipPassword`, `license_key`, and environment secrets.

---

## SpoofWave API Coverage & Provider Gaps

Verified directly against `https://docs.spoofwave.com/openapi.yaml` and live endpoints:

| Capability | Status | Endpoint / Notes |
| --- | --- | --- |
| Account balance, active plan, SIP accounts | Supported | `POST https://spoofwave.com/api/call` (`{}`) |
| Switch account billing plan | Supported | `POST https://spoofwave.com/api/call` (`{ plan_id }`) |
| Assign Caller ID on owned SIP account | Partial | `POST https://spoofwave.com/api/call` (`{ sip_account_id, callerid }`). Submissions go directly to SpoofWave to determine whether the assignment is permitted; no provider OTP ownership API exists. |
| Call plans, Call rates & SMS routes | Partial | `GET https://spoofwave.com/api/rates`. Live server supports `?sms` and `?plan=<id>&q=<term>&all=1`; `?page`/`?limit` and `?call&number=...` currently return `invalid API action` live, so MyWave caches filtered queries and computes longest-prefix matches server-side. |
| HLR number verification (`$0.01`) | Supported | `POST https://spoofwave.com/api/call` (`action: hlr_lookup` / `hlr_status`) |
| Call History / CDR records | Undocumented | Not exposed in SpoofWave OpenAPI v1.0.0. |
| Browser SIP-over-WebSocket (`wss://`) | Undocumented | SpoofWave's API returns standard trunk params (`g729,gsm,alaw,ulaw`, `force_rport,comedia`) without publishing a WSS URL, SIP registrar domain/realm, STUN/TURN, or WebRTC token endpoint. Connect a SpoofWave WSS endpoint (if provided by support) or an independently hosted Asterisk/FreeSWITCH WebRTC gateway (`/diagnostics`). |

---

## Local Setup (macOS Development)

1. **Prerequisites (macOS)**:
   - Node.js 20+ (`node -v`), npm
   - Microphone permission for your browser (`http://localhost:3000` is a secure context for WebRTC `getUserMedia`; accessing over a LAN IP requires HTTPS).

2. **Install dependencies**:
   ```bash
   cd mywave
   npm install
   ```

3. **Create `.env.local`** from `.env.example`:
   ```bash
   cp .env.example .env.local
   openssl rand -hex 32
   ```
   Fill in required keys:
   - `SPOOFWAVE_API_KEY`: Your scoped SIP Portal API key (`call:read`, `call:write`, `hlr:run`, `hlr:read`).
   - `MYWAVE_PASSWORD`: Your private dashboard password.
   - `SESSION_SECRET`: 32+ character random hex string.

4. **Enable Zero-VPS Browser WebRTC Calling via Siperb (Recommended Hosted Gateway)**:
   SpoofWave uses standard UDP SIP (`sip.spoofwave.com:5060`), which web browsers cannot connect to directly. **Siperb** bridges browser `WSS + DTLS-SRTP` WebRTC to your SpoofWave SIP trunk without managing a VPS:
   - In Siperb Admin Control Panel, verify:
     1. Your **Outbound Registration** connection (e.g., `webwave`) points to `sip.spoofwave.com:5060` (`UDP`, DNS SRV enabled, e.g., SBC `eu-west-1-sbc-1.siperb.com`, Catch All dial pattern, status `Registered`).
     2. You have created at least one **`Script` device** (`Platform: script`, `RegistrationMode: Proxy`). Having an `OutboundRegistration` connection alone does not provision browser WSS credentials — the `Script` device supplies `SipWssServer`, `SipUsername`, `SipPassword`, `SipDomain`, static `SipContact`, and `SipJwt`.
     3. Fund your SpoofWave account (`> $0.00 USD`) before testing paid outbound PSTN calls.
   - Add to `.env.local`:
     ```env
     ALLOW_BROWSER_SIP_WS=true
     WEBRTC_GATEWAY_MODE=siperb
     SIPERB_PAT=your-siperb-personal-access-token
     SIPERB_CONNECTION_NAME=webwave
     # Optional if you have multiple Script devices:
     # SIPERB_DEVICE_TOKEN=your-script-device-token

     # SpoofWave trunk diagnostics metadata (server-side only):
     SPOOFWAVE_SIP_DOMAIN=sip.spoofwave.com
     SPOOFWAVE_SIP_PORT=5060
     SPOOFWAVE_SIP_TRANSPORT=UDP
     SPOOFWAVE_SIP_USERNAME=your-spoofwave-sip-username
     SPOOFWAVE_SIP_PASSWORD=your-spoofwave-sip-password
     WEBRTC_MAX_CALL_DURATION_SECONDS=3600
     ```
   - *(Optional Alternative)*: If you later operate a self-hosted **Asterisk 20+** or **FreeSWITCH** WebRTC server with Coturn STUN/TURN, inspect starter templates on `/diagnostics` and set `WEBRTC_GATEWAY_MODE=asterisk` (or `freeswitch`) plus `WEBRTC_SIP_WSS_URL`, `WEBRTC_SIP_DOMAIN`, and gateway credentials.

5. **Run development server & verify diagnostics**:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000), sign in at `/login`, open **`/diagnostics`** to run the **Browser Mic & WSS Probe**, then place calls from **`/calling`**.

6. **Run tests, lint, and production build**:
   ```bash
   npm test
   npm run lint
   npm run build
   ```

---

## GitHub & Vercel Deployment

> **Security check:** Never commit `.env.local` or any API/SIP secret to GitHub. Verify `.gitignore` excludes `.env*` while keeping `.env.example`.

### Vercel Hosting Architecture (Zero VPS with Siperb)

Vercel hosts the Next.js UI and authenticated API routes over HTTPS (`https://<app>.vercel.app`), which satisfies browser secure-context requirements for WebRTC `getUserMedia`. When calling, your browser connects directly via TLS `wss://` to Siperb's SBC (`eu-west-1-sbc-1.siperb.com:443`), which bridges signaling and SRTP/G.711/G.729 media to `sip.spoofwave.com:5060` (`UDP`).

### Exact Vercel Environment Variables

Add these in **Vercel Project Settings -> Environment Variables** (never prefix any secret with `NEXT_PUBLIC_`):

| Variable | Required | Description |
| --- | --- | --- |
| `SPOOFWAVE_API_KEY` | Yes | SpoofWave API key (`call:read`, `call:write`, `hlr:run`, `hlr:read`). |
| `MYWAVE_PASSWORD` | Yes | Private single-owner dashboard login password. |
| `SESSION_SECRET` | Yes | Random 32+ hex secret for HMAC-SHA256 cookies (`mywave_session`, `mywave_caller_ids`). |
| `SESSION_TTL_SECONDS` | No | Session lifetime in seconds (`300`–`604800`, default `43200`). |
| `ALLOW_BROWSER_SIP_WS` | Yes | Must be `true` to permit browser WebRTC calling provisioning. |
| `WEBRTC_GATEWAY_MODE` | Yes | Use `siperb` (recommended zero-VPS hosted gateway) or `auto` / `asterisk` / `freeswitch`. |
| `SIPERB_PAT` | Yes (Siperb) | Siperb Personal Access Token used server-side for `POST /Login` and Script device provisioning. |
| `SIPERB_DEVICE_TOKEN` | No | Optional explicit Siperb `Platform="script"` DeviceToken (otherwise auto-selects first Script device). |
| `SIPERB_CONNECTION_NAME` | No | Siperb outbound connection name to match (`webwave` by default). |
| `SPOOFWAVE_SIP_DOMAIN` | Recommended | SpoofWave SIP host for trunk diagnostics (`sip.spoofwave.com`). |
| `SPOOFWAVE_SIP_PORT` | Recommended | SpoofWave SIP port (`5060`). |
| `SPOOFWAVE_SIP_TRANSPORT` | Recommended | SpoofWave SIP transport (`UDP`). |
| `SPOOFWAVE_SIP_USERNAME` | Recommended | SpoofWave SIP account username (server-side trunk check only; never sent to browser). |
| `SPOOFWAVE_SIP_PASSWORD` | Recommended | SpoofWave SIP account password (server-side only; never sent to browser). |
| `WEBRTC_MAX_CALL_DURATION_SECONDS` | No | Auto-hangup safety cap per browser call (`60`–`14400`, default `3600`). |
| `WEBRTC_STUN_URLS` / `WEBRTC_TURN_URL` / `WEBRTC_TURN_SECRET` | No | Optional custom STUN/TURN ICE overrides merged with Siperb's ICE config. |

Redeploy after saving Vercel environment variables, sign in on `/login`, open **`/diagnostics`** to check Layers 1–8 and run the live Browser Mic & WSS Probe, then place authorized test calls on **`/calling`**.
