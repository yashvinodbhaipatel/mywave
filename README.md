# MyWave — Personalized SpoofWave Telecom Dashboard

MyWave is a dark-themed telecommunications operations dashboard built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **Lucide React**, and **Node.js server-side API routes**, integrating with the official [SpoofWave API](https://docs.spoofwave.com/) without a database in V1.

---

## Features & Modules

- **Overview (`/`)**: Live USD balance, active billing plan, owned SIP account counts (`dynamic` vs `static_ip`), SpoofWave rate-limit queue & health status, honest Call Statistics notice, quick navigation, and API coverage matrix.
- **SIP Account Management (`/sip-accounts`)**: Displays owned SIP accounts retrieved via `POST /api/call`, strips raw SIP passwords server-side, supports search/sorting, and switches account billing plans across all 31 live SpoofWave plans (`PATCH /api/sip-accounts`).
- **Authorized SIP Calling (`/calling`)**: Browser WebRTC SIP.js console (`UserAgent`, `Registerer`, `Inviter`) with explicit WSS transport status, SIP registration status, microphone permission checks, STUN/TURN ICE server configuration, mute/hang-up/DTMF controls, rate check, HLR lookup, and real SIP rejection reporting (never simulates successful calls). Supports both direct provider WSS (if supplied by SpoofWave support) and an independently hosted Asterisk / FreeSWITCH WebRTC gateway.
- **Connection Diagnostics (`/diagnostics`)**: Inspects live SpoofWave SIP account transport attributes, reports missing WebRTC provider requirements without fabricating URLs, checks STUN/TURN/WSS/microphone readiness interactively, runs a live non-calling SIP `REGISTER` probe, and provides starter Asterisk & FreeSWITCH configuration templates.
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
- **Safe Logging**: `src/lib/logger.ts` automatically redacts Bearer tokens, passwords, `license_key`, and environment secrets.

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

4. **Enable Browser WebRTC Calling (via Self-Hosted Asterisk/FreeSWITCH Gateway or Provider WSS)**:
   - SpoofWave does not publish direct WebRTC connection details in `openapi.yaml`. To place real WebRTC calls, host an **Asterisk 20+** or **FreeSWITCH** server (on a Linux VPS or Docker host with TLS certificate + Coturn STUN/TURN), inspect the copyable starter templates at **`/diagnostics`**, and add to `.env.local`:
     ```env
     ALLOW_BROWSER_SIP_WS=true
     WEBRTC_GATEWAY_MODE=asterisk
     WEBRTC_SIP_WSS_URL=wss://pbx.yourdomain.com:8089/ws
     WEBRTC_SIP_DOMAIN=pbx.yourdomain.com
     WEBRTC_SIP_USERNAME=mywave-webrtc
     WEBRTC_SIP_PASSWORD=strong-gateway-password
     WEBRTC_STUN_URLS=stun:stun.l.google.com:19302
     WEBRTC_TURN_URL=turns:turn.yourdomain.com:5349?transport=tcp
     WEBRTC_TURN_SECRET=your-coturn-static-auth-secret
     ```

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

## GitHub Deployment (`mywave`)

Ensure `.env.local` is untracked (`.gitignore` excludes `.env*` while keeping `.env.example`):

```bash
git status
git add .
git commit -m "Add WebRTC gateway adapter, STUN/TURN config, and diagnostics"
git branch -M main
git push -u origin main
```

---

## Vercel Deployment

> **Architecture note:** Vercel hosts the Next.js UI and authenticated API routes over HTTPS (`https://<app>.vercel.app`), which satisfies Chrome/Safari secure-context requirements for browser microphone access. Because Vercel serverless functions cannot run persistent SIP/RTP media sockets, your **Asterisk or FreeSWITCH WebRTC gateway + Coturn STUN/TURN server** runs separately on a public VPS/Docker host with valid TLS, and the browser connects directly from `/calling` to `wss://<your-gateway>` over TLS.

1. Go to [vercel.com/new](https://vercel.com/new) and import your `mywave` GitHub repository (Root Directory: `./` or `mywave` if monorepo).
2. Add **Environment Variables** in Vercel Project Settings (Production & Preview):
   - Core: `SPOOFWAVE_API_KEY`, `MYWAVE_PASSWORD`, `SESSION_SECRET`, `SESSION_TTL_SECONDS` (optional)
   - WebRTC Gateway (when using Asterisk/FreeSWITCH or provider WSS):
     - `ALLOW_BROWSER_SIP_WS=true`
     - `WEBRTC_GATEWAY_MODE=asterisk` (or `freeswitch` / `spoofwave_wss`)
     - `WEBRTC_SIP_WSS_URL=wss://...`
     - `WEBRTC_SIP_DOMAIN=...`
     - `WEBRTC_SIP_USERNAME=...` and `WEBRTC_SIP_PASSWORD=...` (or `WEBRTC_AUTH_SHARED_SECRET=...`)
     - `WEBRTC_STUN_URLS=...`
     - `WEBRTC_TURN_URL=...` and `WEBRTC_TURN_SECRET=...` (recommended over static TURN passwords)
3. Redeploy after adding/changing environment variables so serverless functions pick up the new configuration, then open `/diagnostics` to verify green checks and run the browser mic/WSS probe.
