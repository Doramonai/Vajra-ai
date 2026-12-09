# TATTVA AI • MITRA AI • VAJRA AI (OmniAgent) — Deployment & Security Guide

## 1. Required Production Environment Variables

Configure these variables in your hosting environment or `.env` (never commit real secrets into Git):

```env
NODE_ENV=production
PORT=3000

# Mandatory fail-closed encryption & admin secrets in production
SETTINGS_ENCRYPTION_SECRET=<strong-random-32+-byte-secret>
ADMIN_API_SECRET=<strong-random-32+-byte-secret>

# Reverse proxy safety (enable ONLY when behind a trusted load balancer/proxy)
TRUST_PROXY=false

# Persistent data file paths (configure onto persistent mounted volume in production)
CHROMA_PERSIST_PATH=/var/data/omniagent/.chroma-vector-store.json
USER_PROVIDER_SETTINGS_PATH=/var/data/omniagent/.user-provider-settings.json

# AI Provider Credentials (server-side only; never bundled into client assets)
GEMINI_API_KEY=<your-gemini-api-key>
GROQ_API_KEY=<your-groq-api-key>
NVIDIA_API_KEY=<your-nvidia-api-key>
OPENROUTER_API_KEY=<your-openrouter-api-key>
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
  When `NODE_ENV=production` (or `STRICT_CONFIG_VALIDATION=true`), server startup will fail closed if `SETTINGS_ENCRYPTION_SECRET` or `ADMIN_API_SECRET` is unset, a placeholder string, or shorter than 16 characters.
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
npm test
npm run build
npm run test:e2e
npm start
```
