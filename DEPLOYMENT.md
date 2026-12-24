# TATTVA AI • MITRA AI • VAJRA AI (OmniAgent) — Deployment & Security Guide

## 1. Required Production Environment Variables (Node.js >= 22.18.0)

Native `npm start` runs `NODE_ENV=production node server.ts` using Node.js type-stripping, so **Node.js `>=22.18.0`** is required.

Configure these variables in your hosting environment or `.env` (never commit real secrets into Git):

```env
NODE_ENV=production
PORT=3000

# Mandatory fail-closed encryption & admin secrets in production
SETTINGS_ENCRYPTION_SECRET=<strong-random-32+-byte-secret>
ADMIN_API_SECRET=<strong-random-32+-byte-secret>
TOOL_CONFIRMATION_SECRET=<strong-random-32+-byte-secret>

# Reverse proxy safety (enable ONLY when behind a trusted load balancer/proxy)
TRUST_PROXY=false

# Explicit CORS & Live WebSocket origin allow-list (disables wildcard defaults when set)
ALLOWED_ORIGINS=https://your-app.example.com

# Optional guest chat bot protection (authenticated users bypass Turnstile)
TURNSTILE_SECRET_KEY=<optional-cloudflare-turnstile-secret>
VITE_TURNSTILE_SITE_KEY=<optional-cloudflare-turnstile-site-key>

# Persistent data file paths (must be listed in PERSIST_ALLOWED_ROOTS in production!)
PERSIST_ALLOWED_ROOTS=/var/data/omniagent
CHROMA_PERSIST_PATH=/var/data/omniagent/.chroma-vector-store.json
USER_PROVIDER_SETTINGS_PATH=/var/data/omniagent/.user-provider-settings.json

# AI Provider Credentials (server-side only; never bundled into client assets)
GEMINI_API_KEY=<your-gemini-api-key>
GROQ_API_KEY=<your-groq-api-key>
NVIDIA_API_KEY=<your-nvidia-api-key>
OPENROUTER_API_KEY=<your-openrouter-api-key>
SARVAM_API_KEY=<your-sarvam-api-key>
TAVILY_API_KEY=<optional-tavily-search-key>
CLOUDFLARE_ACCOUNT_ID=<optional-cloudflare-account-id>
CLOUDFLARE_API_TOKEN=<optional-cloudflare-api-token>
```

### Generating Strong Production Secrets

Generate cryptographically strong secrets using Node.js or OpenSSL:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run twice to generate distinct values for `SETTINGS_ENCRYPTION_SECRET` and `ADMIN_API_SECRET`.

---

## 2. Fail-Closed Startup & Key Rotation Safety

- **Production Startup Guard (`validateProductionStartupConfig`)**:
  When `NODE_ENV=production` (or `STRICT_CONFIG_VALIDATION=true`), server startup will fail closed if `SETTINGS_ENCRYPTION_SECRET` or `ADMIN_API_SECRET` is unset, a placeholder string, or shorter than 16 characters. When `NODE_ENV=production`, startup also fails closed if `ALLOWED_ORIGINS` is empty unless `ALLOW_DEFAULT_ORIGINS=true` is explicitly set; wildcard origin defaults (`*.run.app`, `*.web.app`, `*.firebaseapp.com`, `*.google.com`, `*.googleusercontent.com`) are disabled outside development unless `ALLOW_DEFAULT_ORIGINS=true`.
- **Persistent Settings Storage (`USER_PROVIDER_SETTINGS_PATH`)**:
  Per-user BYOK provider credentials are encrypted at rest with AES-256-GCM keyed by `SETTINGS_ENCRYPTION_SECRET`. Point `USER_PROVIDER_SETTINGS_PATH` and `CHROMA_PERSIST_PATH` to durable persistent storage so container restarts do not lose encrypted user settings or vector memories.
- **Key Rotation Warning**:
  Rotating `SETTINGS_ENCRYPTION_SECRET` prevents decryption of previously stored per-user provider keys encrypted under the prior key. Before overwriting an undecryptable record with a new key save, OmniAgent automatically writes a `.pre-rekey.<timestamp>.bak` backup file alongside `USER_PROVIDER_SETTINGS_PATH`.
- **Reverse Proxy Header Handling (`TRUST_PROXY`)**:
  Defaults to `false` (or `1` on managed Cloud Run when `K_SERVICE` is set) so spoofed `X-Forwarded-For` headers cannot bypass IP rate limits when exposed directly. Set `TRUST_PROXY=true` (or an explicit hop count/subnet) only when deployed behind a custom reverse proxy.
- **Firebase Token Revocation Enforcement (`ALLOW_REVOCATION_FALLBACK`)**:
  In `production`, Firebase ID token verification always enforces revocation checks (`checkRevoked = true`) and fails closed if Identity Toolkit lookup fails. Ensure the Cloud Run runtime service account holds `roles/firebaseauth.viewer`, or set `ALLOW_REVOCATION_FALLBACK=true` only if operating in an IAM-restricted container without revocation lookup access.

---

## 3. Build & Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run test:evals
npm run bench:pgvector
npm run ops:backup-drill
npm run build
npm run test:e2e
npm start
```

---

## 4. Zero-Downtime Secret Rotation & SIEM / Custom Claims (S7)

- **AES-256-GCM Settings Key Rotation**:
  1. Keep your retiring secret in `SETTINGS_ENCRYPTION_SECRET_PREVIOUS` (comma-separated if multiple) and place the new secret in `SETTINGS_ENCRYPTION_SECRET`.
  2. Deploy or run `npm run ops:rotate-secrets` (or `POST /api/admin/security/rotate-local-settings`). Existing user records decrypt seamlessly with the previous key and are atomically re-encrypted with the new key (`.pre-rotation.*.bak` preserved).
- **Admin API Secret Rotation**:
  Set `ADMIN_API_SECRET_PREVIOUS=<old-secret>` alongside `ADMIN_API_SECRET=<new-secret>` during rollout, then remove `ADMIN_API_SECRET_PREVIOUS` once callers rotate.
- **Firebase Admin Custom Claims & SIEM**:
  - Assign/revoke claims via `POST /api/admin/custom-claims` (`{ "uid": "<uid>", "admin": true, "role": "admin" }`).
  - Forward security alerts to your SIEM collector by setting `SIEM_WEBHOOK_URL` and `SIEM_WEBHOOK_SECRET` (HMAC SHA-256 signed in `x-siem-signature`). Inspect recent events at `GET /api/admin/siem/events`.

---

## 5. Firebase Client API Key Referrer Restriction (S12)

Public `VITE_FIREBASE_API_KEY` values identify the Firebase project in client bundles and **must** be restricted in **Google Cloud Console → APIs & Services → Credentials**:
1. Select the Browser API key used by Firebase Auth.
2. Under **Application restrictions**, select **Websites** and add only your production origin(s), e.g. `https://your-app.example.com/*` and `https://*.firebaseapp.com/*`.
3. Under **API restrictions**, restrict the key exclusively to **Identity Toolkit API** and **Token Service API** (plus Firebase Installations if used).

---

## 6. Database (`pgvector` HNSW), Observability (P4) & Load Testing (R6/P7)

- **Supabase `pgvector` HNSW**: Apply `supabase/migrations/001_omniagent_core_tables.sql` followed by `supabase/migrations/002_pgvector_hnsw_hybrid.sql`, then benchmark with `npm run bench:pgvector`.
- **Observability & Alerts**:
  - Every response carries W3C `traceparent` + `x-trace-id`.
  - Scrape Prometheus metrics from `GET /metrics` (admin-protected by default, or set `METRICS_PUBLIC=true` on private VPC networks) using alert rules in `ops/prometheus-alerts.yml`.
  - Optional OpenTelemetry / Sentry export: set `OTEL_EXPORTER_OTLP_ENDPOINT` and `SENTRY_DSN`.
- **Load & Backup Drills**:
  - Local 50-VU concurrency smoke test: `npm run test:load`
  - Remote `k6` 60-VU test: `k6 run -e BASE_URL=https://staging.example.com tests/load/k6-omniagent-load.js`
  - Encrypted restore drill: `npm run ops:backup-drill`
- **Multi-Instance Durability Note**:
  - Distributed rate limits, locks, and idempotency keys use Redis / Supabase runtime store when configured.
  - `WorkspaceRbacManager` (`src/lib/workspaceRbac.ts`) currently reports `backend: 'memory'` / `durable: false` / `distributed: false`; multi-instance workspace sharing requires wiring snapshot persistence to Postgres/Supabase or Firestore.

---

## 7. Package Manager, Secret Manager & 10% Canary Rollout (P6 / P8)

- **Authoritative Lockfile**: `package-lock.json` is the single authoritative lockfile (`bun.lock` removed). CI (`.github/workflows/security-ci.yml`, `.github/workflows/deploy-canary.yml`, `.github/workflows/build-apk.yml`) and `Dockerfile` all install with `npm ci` (`npm ci --omit=dev` in the production container stage). Run `npm audit --audit-level=high` before releases.
- **Canary Rollout**: Use `ops/cloudrun-deploy-canary.sh` (builds the repository `Dockerfile` if `CONTAINER_IMAGE` is unset, or deploys the image built by `.github/workflows/deploy-canary.yml`) to deploy a tagged `canary` revision bound to Google Cloud Secret Manager (`--update-secrets`) with `CLOUD_RUN_TIMEOUT_SEC=540` (above `server.requestTimeout = 190_000` and `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 170_000`), probe `/livez` + `/healthz` + `/readyz`, and shift 10% traffic before full promotion.
- **Operational Runbooks**: See `docs/PRODUCTION_RUNBOOK.md` for incident playbooks, alert triage, rollback commands, and threat model.

---

## 8. Upstream Governor & Timeout Hierarchy (Group P1 / P4)

To prevent request amplification, proxy HTML 504 pages, and stuck provider failovers, OmniAgent enforces the following bounded timeout hierarchy:

| Layer | Default | Env Var Override |
|---|---|---|
| Provider connect timeout | `20_000 ms` (20s) | — |
| First chunk timeout (standard) | `45_000 ms` (45s) | — |
| First chunk timeout (reasoning models) | `90_000 ms` (90s) | — |
| Stream idle chunk timeout (standard) | `30_000 ms` (30s) | — |
| Stream idle chunk timeout (reasoning models) | `60_000 ms` (60s) | — |
| Per-model hard cap | `120_000 ms` (120s) | — |
| Per-tier budget | `150_000 ms` (150s) | — |
| Overall `/api/chat` request deadline | `170_000 ms` (170s) | `MAX_CHAT_REQUEST_DEADLINE_MS` (must stay below platform proxy limit) |
| Node HTTP `server.requestTimeout` | `190_000 ms` (190s) | — |
| SSE keepalive comment heartbeat | Every `15_000 ms` (`: keepalive`) | — |

### Upstream Governor Controls (`src/lib/upstreamGovernor.ts`)

- `UPSTREAM_GOVERNOR=off` — disables request caps and cooldowns on governed providers (`openrouter`, `nvidia`, `cloudflare`, `gemini`). `groq` and `sarvam` are never governed.
- `GOVERNOR_OPENROUTER_FREE_RPM=15` — sliding-window RPM budget for OpenRouter `:free` models per account key.
- `GOVERNOR_NVIDIA_RPM=30` — sliding-window RPM budget for NVIDIA NIM models per account key.
- Per-request caps: max `3` distinct models per provider account and max `3` attempts per model per request.
- Diagnostics endpoint (admin only): `GET /api/admin/providers/diagnostics`.
- Real-key smoke test: `npx tsx scripts/provider-smoke.ts`.


