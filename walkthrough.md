# Security Summary

**Reviewed Files**: 32
**Issues Resolved**: 17

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Instance Approval Replay | `src/lib/toolSecurity.ts` & `server.ts` | 457 / 22183 | Single-use HMAC tool confirmation tokens tracked consumed nonces only in memory, allowing replay against a second server instance. | High | Fixed | Verified nonces atomically via `runtimeStore.setIfNotExists` (Redis `SET NX` / Supabase unique PK) in `/api/agent/autonomous`. |
| Duplicate Execution & Resurrection Race | `src/server/state/idempotency.ts` & `src/server/routes/devlab.ts` | 293 / 645 | Completion/failure updates reset `attempt`/`createdAt`, owner-fenced workers could resurrect deleted keys, and DevLab lock release omitted `ownerId`. | High | Fixed | Preserved original `attempt`/`ownerId`/`createdAt`, enforced `if (!cur) return !ownerId;` in CAS predicates, and passed `idemOwnerId` to `releaseIdempotencyKey`. |
| L1 Divergence & Non-Atomic Counters | `src/server/state/runtimeStore.ts` | 429 | L1 cache could diverge on failed external writes, `increment()` fell back to a blind overwrite, and expired-row cleanup lacked rejection handling. | High | Fixed | Delayed L1 writes until backing storage confirms, replaced blind fallback with bounded CAS retries + jittered backoff, and caught cleanup rejections cleanly. |
| Classroom OAuth Fail-Open & Scope Gap | `src/server/routes/classroom.ts` | 100 | `tokeninfo` verification outages could fail open, `expires_in: 0` hit an operator-precedence bug, and empty `scopes` bypassed the Classroom scope check. | High | Fixed | Always fail closed with HTTP `503` on verification outage, treat `expires_in: 0` strictly as expired (`401`), and require a Classroom scope even when `scopes` is empty (`403`). |
| Unbounded Input & Missing Rate Limits | `src/server/routes/publicTools.ts`, `src/server/routes/devlab.ts`, `src/server/routes/memory.ts` | 32 / 25 / 130 | Public lookup routes lacked burst limiting and numeric/string bounds; DevLab `existingFiles` had no content/path length cap; memory IDs allowed `\` and `\0`. | Medium | Fixed | Added `burstRateLimitMiddleware` and range/ISO/length checks on public tools, capped `existingFiles` (`path` 300, `content` 200k), and rejected `\` and `\0` in memory IDs. |
| Stale Vector Index & Unpinned `search_path` | `supabase/migrations/002_pgvector_hnsw_hybrid.sql` & `scripts/verify-live-pgvector.ts` | 212 / 165 | Updating `embedding` left `embedding_vec` stale; SQL functions lacked `SET search_path`; `uid` lacked a non-empty check; live verification script reversed RPC arguments. | High | Fixed | Recomputed or cleared `embedding_vec` whenever `embedding` changes, pinned `SET search_path = public, pg_temp`, added `chk_vector_memories_uid_non_empty NOT VALID`, and aligned `verify-live-pgvector.ts` parameter order. |
| Destructive Canary Deploy & Masked Rollback | `ops/cloudrun-deploy-canary.sh` & `.github/workflows/deploy-canary.yml` | 14 / 42 | Deploy used `--set-env-vars`/`--set-secrets` (wiping unlisted bindings), omitted `--timeout=420` and optional provider/store secrets, picked `traffic[0]`, and masked rollback failure with `|| true`. | High | Fixed | Switched to `--update-env-vars`/`--update-secrets`, added `--timeout=420`, optional Secret Manager bindings and runtime SA flag, selected highest-percent serving revision, verified rollback exit code, and added `npm run lint` + security suites to CI. |
| Secret Leakage in Telemetry & Unbounded Metrics | `src/lib/observability.ts` & `ops/prometheus-alerts.yml` | 148 / 41 | Error messages sent to Sentry were unredacted, `providerErrorCounters` was uncapped and unexported, and alerts missed runtime degradation, Redis disconnect, event-loop lag, and high unhandled error rate. | Medium | Fixed | Added `redactSensitiveTelemetryText()`, capped error sources to 64 (`other` bucket), exported runtime/circuit/lag Prometheus gauges, and added 4 SLO alerts. |
| Unbounded Credential Caches & Backup Permissions | `src/lib/userProviderSettingsStore.ts` | 124 / 1213 | `derivedKeyCache` and `inMemoryCache` had no size cap, AES-GCM decryption skipped IV/tag length validation, rotation backups lacked `0o600` mode, and sync prod guard omitted `getAdminDb()`. | Medium | Fixed | Added bounded FIFO/LRU caps (16 keys / 1,000 users), enforced 12-byte IV & 16-byte tag validation, applied `chmod 0o600` to backups, and allowed `getAdminDb()` in sync guard. |
| Readiness Drift, Shutdown Drain & Fatal Telemetry | `server.ts` | 6066 / 26353 | `/readyz` omitted `sarvam` and returned `200` when `DISTRIBUTED_DEPLOYMENT=true` ran on memory; `/metrics` lacked live runtime gauges; shutdown didn't close `runtimeStore` and timed out at 1.5s; fatal handlers skipped telemetry. | Medium | Fixed | Added `sarvam` and strict distributed readiness (`503`), passed live runtime/circuit gauges to `/metrics`, added startup warnings, closed `runtimeStore` with an 8s drain timer, and wired `captureErrorTelemetry`. |
| Cloudflare Account ID Leakage in Ping Diagnostics | `src/lib/modelResponseValidator.ts` | 280 | `POST /api/ping/cloudflare` returned the raw Cloudflare Account ID inside `diagnostics.endpoint`. | Medium | Fixed | Redacted `/accounts/<id>/` segments to `/accounts/[REDACTED]/` inside `sanitizeDiagnosticEndpoint` and verified live. |
| Retired Gemini Intent-Router Model | `server.ts` | 5298 | The lightweight intent router called `gemini-2.5-flash-lite`, which returned live HTTP `404` (no longer available). | Medium | Fixed | Switched to `gemini-3.5-flash-lite`, verified live HTTP `200` (`651ms`). |
| Oversized 60MB JSON Limits on Non-Media & Control Routes | `server.ts` | 1881 / 7875 | Six governance/MCP/workspace/tool-confirm routes explicitly attached `jsonParser60mb`, `/api/devlab/build` was listed in `MEDIA_HEAVY_JSON_PATHS`, and compact control routes inherited the 10 MB signed-in default. | Medium | Fixed | Replaced `jsonParser60mb` with `jsonParser1mb` on all six routes, removed `/api/devlab/build` from `MEDIA_HEAVY_JSON_PATHS`, and added `COMPACT_CONTROL_JSON_PREFIXES` (`1 MB`) in `resolveVerifiedBodyLimitBytes`. |
| Unwrapped Web Grounding in Foundational Decomposer | `server.ts` | 23083 | `/api/foundational-model/decompose` interpolated retrieved `webGroundingText` directly into `systemPrompt` without untrusted-data framing. | Medium | Fixed | Wrapped `webGroundingText` via `wrapUntrustedExternalData(..., 'foundational-web-grounding')` with explicit data-only instructions. |
| Unframed Council Observations in Agent Consensus | `src/lib/autonomousAgentEngine.ts` | 2493 | `evaluateMultiModelConsensus` interpolated external observation summaries directly into `systemPrompt` without boundary framing. | Medium | Fixed | Wrapped observations with `frameUntrustedDataForAgent(..., 'agent-council-observations', 2500)` and added data-only framing instructions. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts` & `src/lib/userProviderSettingsStore.ts` | Server-only environment secrets; per-user credentials encrypted with AES-256-GCM using HKDF-derived keys, AAD bound to `uid:<uid>`, and strict IV/tag validation. |
| Database Isolation | `firestore.rules` & `supabase/migrations/` | `firestore.rules` passes ESLint cleanly and matches app paths (`users/{uid}`, `users/{uid}/drafts/active_draft`); Supabase tables enforce `FORCE ROW LEVEL SECURITY` and revoke `anon` access. |
| Preview Iframe Sandboxes | `src/components/InChatArtifactWidget.tsx`, `src/components/CodeSandbox.tsx`, `src/components/DevelopmentLab.tsx` | All untrusted AI-generated HTML/JS preview iframes use `sandbox="allow-scripts ..."` without `allow-same-origin`; `ResilientYouTubeEmbed.tsx` strictly validates 11-char IDs and embeds `https://www.youtube-nocookie.com/embed/...`. |
| Dependency Audit | `package.json` / `package-lock.json` | Transitive `ws` override bumped to `8.23.4` (>8.23.3 patched release), and `npm audit --omit=dev --audit-level=high` reports 0 vulnerabilities. |

## PoC Verification

### Classroom OAuth Verification Outage, Expired Token, and Missing Scope
| Field | Value |
|---|---|
| Issue Type | Fail-open authentication / expired token bypass / missing scope check |
| Impact | High |
| Affected File | `src/server/routes/classroom.ts` |
| Test Scenario | Call `GET /api/classroom/courses` with (1) `tokeninfo` unreachable, (2) `expires_in: "0"`, and (3) empty `scope`. |

| Step | Outcome |
|---|---|
| 1 | `tokeninfo` network failure -> HTTP `503` (fails closed instead of allowing access) |
| 2 | `expires_in: "0"` -> HTTP `401` (expired token strictly rejected) |
| 3 | Empty `scope` -> HTTP `403` (missing Classroom scope strictly rejected) |

**Fix Verified** — Verified via `tests/zip22ProductionHardening.test.ts` (9/9 passing).

### Three-Surface Security Hardening (Body Limits, Preview Sandboxes & Prompt/Auth Boundaries)
| Field | Value |
|---|---|
| Issue Type | Request payload over-allocation, iframe isolation, server auth & indirect prompt boundary |
| Impact | Medium |
| Affected Files | `server.ts`, `src/lib/autonomousAgentEngine.ts`, `tests/redTeamSecurity.test.ts`, `tests/groupASecurityLeftovers.test.ts` |
| Test Scenario | Send 1.2 MB chunked JSON to `/api/enterprise/inspect`, `/api/mcp/servers`, and `/api/workspaces` with valid auth; send spoofed `x-user-id`/`isAdmin` headers to `/api/diagnostics/scan` and `/api/self-healing/execute-app-heal`; pass `</UNTRUSTED_EXTERNAL_DATA>` breakout text into `buildMultiModelConsensusSystemPrompt`; audit preview iframe `sandbox` attributes. |

| Step | Outcome |
|---|---|
| 1 | Signed-in 1.2 MB requests to compact governance/MCP/workspace routes -> HTTP `413 PAYLOAD_TOO_LARGE` (`jsonParser60mb` absent from all non-media route handlers) |
| 2 | Spoofed `x-user-id` / `isAdmin: true` on admin & self-healing routes -> HTTP `401`/`403` (server-verified credentials only) |
| 3 | Breakout `</UNTRUSTED_EXTERNAL_DATA>` in agent observations -> escaped cleanly to `&lt;/UNTRUSTED_EXTERNAL_DATA&gt;` inside single framed block |
| 4 | Preview iframe sandboxes -> confirmed `allow-scripts` is never paired with `allow-same-origin` |

**Fix Verified** — Verified via `tests/redTeamSecurity.test.ts`, `tests/groupASecurityLeftovers.test.ts`, `tests/authAndSettingsDiagnostics.test.ts`, `tests/securityRegressionOwasp.test.ts`, and `tests/auditRoadmapFixes.test.ts` (`56/56` passing).

### Final Verification Snapshot
- **Typecheck & Targeted Security Suites**: `npm run typecheck` (`PASS`, 0 errors); `56/56` tests passing across `tests/redTeamSecurity.test.ts`, `tests/groupASecurityLeftovers.test.ts`, `tests/authAndSettingsDiagnostics.test.ts`, `tests/securityRegressionOwasp.test.ts`, and `tests/auditRoadmapFixes.test.ts`.
- **Playwright Real Headless Chromium E2E (`npm run test:e2e`)**: `PASS` — pre-installed `/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell` ran desktop navigation, secret-leak DOM checks, sandboxed WebGL + real Three.js r170 render verification, forged `postMessage` defense, and mobile zero-overflow checks (`390x844`, `360x800`, `412x915`); 10 screenshots saved in `test-results/playwright/`.
- **Live AI Provider API Probes (`POST /api/ping/*`)**: `PASS` (6/6 HTTP `200`) — Gemini (`gemini-helium`, `2274ms`), Groq (`openai/gpt-oss-120b`, `464ms`), NVIDIA (`nvidia/nemotron-3.5-lightning-30b-a3b`, `677ms`), Cloudflare (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, `1383ms`, account ID redacted), OpenRouter (`nvidia/nemotron-3.5-super-vl:free`, `1616ms`), and Sarvam (`sarvam-105b`, `378ms`). Live `/api/weather` and `/api/tools/currency` also returned HTTP `200`.
- **Live Gemini SDK Check**: `gemini-2.5-flash` and `gemini-2.5-flash-lite` returned HTTP `404` (retired); `gemini-3.5-flash-lite` (`651ms`) and `gemini-3-flash-preview` (`950ms`) returned `OK`.
- **Live Readiness & Supabase Runtime (`/readyz`)**: `PASS` (`HTTP 200`, `supabase_postgres_vector_memories` available & healthy, `runtimeStore.backend: "supabase"`).
- **Live Config Issue Found (Action Needed)**: `/readyz` reports `redis-cli command pasted into REDIS_URL — paste only the rediss://... or redis://... URL`. Replace `REDIS_URL` with only the bare `rediss://...` URI so Redis connects and `rateLimiter` leaves memory fallback mode.
- **Build, Lint & Security Checks**: `compile_applet` (`PASS`), `lint_applet` (`PASS`), `npm run typecheck` (`PASS`), `bash -n ops/cloudrun-deploy-canary.sh` (`PASS`), `npx eslint firestore.rules` (`PASS`), `npm run ops:backup-drill` (`PASS`).
- **Blocked (Needs Postgres DDL Credentials)**: Direct SQL DDL execution of `supabase/migrations/002_pgvector_hnsw_hybrid.sql` (`npm run verify:live-pgvector`) requires `DATABASE_URL` / `SUPABASE_DB_URL` and `psql`, which are not configured in this environment. Also not executed: live Cloud Run canary rollout/rollback.
