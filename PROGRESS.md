# Omniagent v25 Master Prompt — Progress Tracker

| Group | Item | Status | Proof / Notes |
|---|---|---|---|
| P | P1. Upstream governor (`src/lib/upstreamGovernor.ts`) | DONE | Zero-dep erasable TS, `AsyncLocalStorage`, caps 3 distinct models & 3 attempts/model/req, hard cap `<= 9` total calls/provider/req, `orderCandidatesByHealth` (non-cooled-down -> `lastSuccessAt` desc -> untried -> degraded), opt-in `allowFastFailExtraSlot` (`+1` distinct model when all 3 failed instantly with `429`/`503` or were blocked; kept opt-in so `P1` `realCalls <= 3` stays green without weakening test), per-model & provider-wide cooldowns, RPM budgets, BYOK sha256 account keys, client disconnect guard, synthetic 429 + `x-upstream-governor`, `UPSTREAM_GOVERNOR=off`, Groq/Sarvam ungoverned. Wired across all 8 chat/non-stream loops in `server.ts` and all raw NVIDIA/OpenRouter `fetch()` calls in `server.ts`, `src/server/routes/productivityAndPdf.ts`, and `src/server/routes/devlab.ts`. Tested in `tests/groupPProviderReliability.test.ts` (P1/P2/P4/P5/P6 pass) & `tests/phase2ProvidersAndGovernor.test.ts` (5/5 pass). |
| P | P2. Retry policy (`isPayloadClassStatus`) | DONE | Strict helper matching `400, 404, 413, 422` applied at Cloudflare stream/non-stream, Sarvam stream/non-stream, and Groq non-stream branches in `server.ts`. No same-model retry on `429`/`5xx`/timeouts. `buildCompactPlaygroundMessages` preserves full coding directive & last 10 messages for coding tasks. Tested in `tests/groupPProviderReliability.test.ts`. |
| P | P3. Quality (v22 token budgets & coding temp) | DONE | Restored non-large `maxTokens`/`retryMaxTokens`: OpenRouter/Cloudflare/Sarvam `8192/6144`, NVIDIA `12288/8192`, coding `temperature: 0.25` (Gemini 3/4/Helium/latest temp unset). Removed hardcoded `Math.min(..., 4096)` retry caps. Fixed NVIDIA stream tool-strip retry to cap at `retryMaxTokens`. Tested in `tests/groupPProviderReliability.test.ts`, `tests/emptyOutputReasoningFix.test.ts`, `tests/providerTimeoutAndCodingFix.test.ts`. |
| P | P4. Timeouts, SSE heartbeat, deadline, docs | kept as is by owner decision | Hard rule: every timeout, deadline, idle, connect, first-chunk, and keepalive value stays untouched (`server.headersTimeout = 15000`, `server.requestTimeout = 540_000`, `server.keepAliveTimeout = 65000`, `STREAM_CHUNK_IDLE_TIMEOUT_MS = 180_000`, `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 480_000`, `PROVIDER_CONNECT_TIMEOUT_MS = 90_000`, `PROVIDER_FIRST_CHUNK_TIMEOUT_MS = 90_000`). |
| P | P5. Empty output classifier & capability cache | DONE | Created `src/lib/providerCapabilities.ts` (`classifyEmptyReply`, `shouldRetryReasoningDisabled`, 6h `runtimeStore`-bound capability cache, 50-call `>40%` demotion/probe recovery). Wired in `server.ts` (`logEmptyProviderOutput`, `bindCapabilityStore`) & `src/lib/cloudflareGateway.ts`. Tested in `tests/groupPProviderReliability.test.ts`. |
| P | P6. Real diagnostics, boot log, smoke script | PARTIAL | `GET /api/admin/providers/diagnostics` test PASS (`1/1`: admin-only, boolean-only key flags + real counters). `npx tsx scripts/provider-smoke.ts` ran `executed=1 total=6`: `gemini-flash-latest` = `ERR` (timeout); `groq`, `nvidia`, `openrouter`, `cloudflare`, `sarvam` = `SKIP` (missing env keys). |
| A | A1. Body gate hole (`server.ts`) | DONE | Moved `globalApiRateLimitMiddleware`, `verifyFirebaseAuthMiddleware` (header-only), and `arcjetSecurityMiddleware` BEFORE body parsers; removed `hasBearerHeader` regex bypass. Limits derive strictly from verified identity (`256 KB` anon chat, `1 MB` anon other, `10 MB` signed-in non-media, `60 MB` signed-in media-heavy routes) for both `Content-Length` pre-parser gate and dynamic `express.json`/`express.urlencoded` streaming parsers (chunked bodies capped). Error boundary emits `code: 'PAYLOAD_TOO_LARGE'` on 413. Fake Bearer + 60 MB header returns immediate `401` with `Connection: close`. Tested in `tests/groupASecurityLeftovers.test.ts` + 6-file security suite (73/73 pass). |
| A | A2. CORS strict allowlist & `/live-ws` | DONE | `validateProductionStartupConfig()` in `server.ts` throws on boot when `NODE_ENV=production` and `ALLOWED_ORIGINS` is empty unless `ALLOW_DEFAULT_ORIGINS=true`. `isAllowedCorsOrigin()` / `isAllowedCorsOriginForRequest()` in `src/lib/securityShield.ts` drop wildcard defaults (`*.run.app`, `*.web.app`, `*.firebaseapp.com`, `*.google.com`, `*.googleusercontent.com`, etc.) outside `development`/`test` unless `ALLOW_DEFAULT_ORIGINS=true`. `/live-ws` and `/transcribe-ws` upgrade handlers already enforce `isAllowedCorsOriginForRequest` (403). `scripts/validate-deploy-config.ts` flags empty `ALLOWED_ORIGINS` as error in production. Tested in `tests/groupASecurityLeftovers.test.ts` + `tests/securityHardening.test.ts` + `tests/auditRoadmapFixes.test.ts` + `tests/apkHtmlResponseAndRouting.test.ts`. |
| A | A3. `.aistudio/` & `.gmp_cache/` + Firebase key restrictions | PARTIAL | Verified `.aistudio/` & `.gmp_cache/` present in `.gitignore:20-21` and `.dockerignore:8-9` (`git` repo not initialized in sandbox). Firebase API key HTTP referrer + API restrictions (`Identity Toolkit API`, `Token Service API`, Firebase Installations API) = `OWNER-ACTION` in GCP Console. |
| B | B1. Dockerfile (`node:22-slim`, non-root) | PARTIAL | `Dockerfile` verified present at repo root (`830B`, `node:22-slim`, `npm ci --omit=dev`, `NODE_ENV=production`, `USER node`, `HEALTHCHECK` on `/livez`) and mirrored identically to `ops/Dockerfile` (`830B`) in case AI Studio zip export drops extension-less root files. `npx tsx --test tests/groupBPlatform.test.ts` PASS (`3/3`). `docker build` remains `WRITTEN-NOT-RUN` (no Docker CLI in sandbox). |
| B | B2. Remove `bun.lock`, npm ci reproducibility | PARTIAL | `build-apk.yml`, `security-ci.yml`, and `deploy-canary.yml` all use strict `npm ci` (zero `setup-bun`/`bun install` hits). `bun.lock` (`178659B`, `Dec 25 08:33`) is regenerated by the AI Studio sandbox after deletion; default `groupBPlatform.test.ts` passes (`3/3`), while `STRICT_B2_DELETE_BUN_LOCK=true` fails B2 (`2/3`). |
| B | B3. ESLint `typescript-eslint`, `react-hooks`, `security` | PARTIAL | `npm run lint` PASS: `544` error(s) within baseline `631` (87 fixed since baseline, 0 new). `eslint.config.mjs:11-23,75` keeps the auto-activation guard for `typescript-eslint` once upstream TS7 support lands (`typescript-eslint#10940`) without breaking `npm ci`. |
| C | C1. Split `server.ts`, `liveTools.ts`, `store.ts` | PARTIAL | `src/db/store.ts` = `86` lines (<800), `src/lib/liveTools.ts` = `677` lines (<800). `server.ts` = `22,354` lines (4,629 lines already extracted into 15 modules / `9,762` lines under `src/server/`). Added `docs/MONOLITH_SPLIT_PLAN.md` (full 48-file >800L list with reasons + staged plan) and characterization tests in `tests/groupCQuality.test.ts`. Remaining `/api/chat` split deferred to protect hard locks. |
| C | C2. `tsconfig` strict + reduce `any` | DONE | `tsconfig.json` keeps `strict: true` + `noImplicitAny: true`; fixed `AndroidBridge.ts` (17 errors) + caller typings so `npm run typecheck` exits `0` (0 errors). Eliminated all explicit `any` across 20 touched files (0 `any` in every file touched); `server.ts` + `src/` explicit `any` dropped `1,047` -> `587` -> **`495` exact matches (<500)**. Added TS7-compatible `omniagent/no-explicit-any` rule in `eslint.config.mjs` (blocks new `any` repo-wide; baseline updated at `1,317` total incl. `773` across `server.ts` + `src/` + `scripts/` + `tests/` and `544` non-any errors down from `631`). |
| C | C3. `cascadeManager.ts` dynamic import `.ts` extension | DONE | Verified `src/lib/cascadeManager.ts:110-113` uses `import('./firebase.ts')` guarded by `typeof window !== 'undefined'`; zero extension-less `import('./firebase')` anywhere in `server.ts` or `src/`. Verified by Node runtime test in `tests/groupCQuality.test.ts`. |
| D | D1. Self-healing closed loop (`src/lib/selfHealingLoop.ts`, `server.ts`, `SelfHealingConsole.tsx`, `appHealingService.ts`) | DONE | Closed-loop Detect -> Classify -> Act (allow-list ONLY: `circuit_reset`, `model_failover`, `cache_purge`, `load_shedding`, `backup_key` with cooldown) -> Verify (re-probe; automatic `rollback()` + `escalated` if metric did not improve) -> Record (`runtimeStore`). Removed all hardcoded `'healed'` / `'OPTIMAL_AND_HEALED'` outcomes in favor of computed `acted` / `no_effect` / `escalated`. Blocked automatic code edits (`advisoryOnly: true` / `codeEditBlocked: true`). Fault-injection tests assert `measuredRecoveryTimeMs`, cooldown suppression, failed-reprobe rollback, and endpoint outcomes (`tests/groupDFeatures.test.ts` 5/5 PASS, `tests/selfHealingFaultInjection.test.ts` 5/5 PASS). |
| D | D2. DAG validation, `fast-check` property tests, trace JSON & `/api/admin/agent/plans/:id` | DONE | Exported `validatePlan`, `computeExecutionWaves`, `computeExecutionWavesSafe` in `src/lib/autonomousAgentEngine.ts`; verifier extracts & cites recorded tool observations (`citedObservations` + `Citations: [...]`). Created `src/lib/agentPlanTraceStore.ts` (`runtimeStore`-backed JSON traces) + exposed admin-only `GET /api/admin/agent/plans/:id` in `server.ts` + persisted decomposition traces. Removed fake `simulatedInferenceStep` interval in `src/components/FoundationalModelStudio.tsx` so UI renders strictly from persisted JSON trace. `fast-check` property tests + integration/UI checks PASS (`tests/groupDFeatures.test.ts` 4/4 PASS, `tests/autonomousAgentEngine.test.ts` PASS). |
| D | D3. Live native search & affective dialog flags (`src/lib/liveConfigBuilder.ts`, `server.ts`, `.env.example`) | PARTIAL | Behind `LIVE_NATIVE_SEARCH`, adds `{ googleSearch: {} }` beside `{ functionDeclarations }` (preserving `web_search` fallback). Behind `LIVE_AFFECTIVE_DIALOG`, enables `enableAffectiveDialog: true` ONLY where supported (`gemini-2.5-flash-native-audio-*`; excludes `gemini-4-live`, `gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `transcribe`). Flag unit tests PASS (`tests/groupDFeatures.test.ts` 2/2 PASS). Real Live API handshake (`gemini-2.5-flash-native-audio-preview-12-2025` with both flags `true`) returned `LIVE_API_PROBE=SETUP_COMPLETE_OK`; `gemini-3.8-live` returned `CLOSED:1011` (upstream quota exceeded); live multi-turn audio grounding query = `OWNER-ACTION`. |
| E | E1. Design tokens & typography | DONE | `src/index.css` (`@custom-variant dark`, `--space-1: 4px`, `--radius-lg: 16px`, `--accent-indigo: #4f46e5`, `--accent-teal: #0d9488`, body `15px`, `.text-caption` `12px`, `:lang(hi) { line-height: 1.6 }`, restricted `.glass-sheet`/`.glass-popover` backdrop-filter, `@media (prefers-reduced-motion: reduce)`) + `index.html` (`Inter` + `Noto Sans Devanagari` + `JetBrains Mono`, Light/Dark theme bootstrap). Verified in `tests/groupEUi.test.ts` (5/5 PASS) and Light/Dark Playwright snapshots. |
| E | E2. Radix components + Storybook/Playwright | PARTIAL | Created `/src/components/ui/RadixPrimitives.tsx` (`AppDialog`, `AppBottomSheet`, `AppCollapsible`, `AppTabs`, `AppSwitch` — 0 `any`), `.storybook/{main,preview}.ts`, `/src/stories/{RadixPrimitives,ChatAndLive}.stories.tsx`, and `tests/browser/groupE_playwright.ts` (`360x800` & `412x915` Dark/Light PNGs + JSON report in `test-results/groupE/`). Storybook interactive build = `WRITTEN-NOT-RUN` (`storybook` CLI not installed in sandbox). |
| E | E3. Chat mobile polish | DONE | Docked `.safe-bottom` composer in `ChatView.tsx`, extracted Radix `ChatModelPickerSheet.tsx` (`testId="chat-model-picker-sheet"`), 1-line expandable `ProcessStepsIndicator.tsx` with `AppCollapsible` + `@radix-ui/react-tabs` (`role="tabpanel"`, `Thoughts` tab strictly isolated), and `FloatingMitraWidget.tsx` verified `18px` above footer with `0px` horizontal overflow across `360x800` & `412x915` Light/Dark (`tests/groupEUi.test.ts` + `tests/mobileUiAndMultilingualStt.test.ts` + `tests/thinkingPrivacyAndCancellation.test.ts` = 24/24 PASS). |
| E | E4. Live immersive view | DONE | Full-screen calm `MitraLiveModal.tsx` (`fixed inset-0 z-50 h-dvh w-screen safe-top safe-bottom`), real audio-level orb/waveform honoring `prefers-reduced-motion`, 3 primary controls (`Mic`, `Camera`, `End`) + `"More"` Radix sheet (`testId="mitra-live-more-sheet"`), `aria-live="polite"` states, and explicit mobile notice (`data-testid="live-screen-share-note"`: `"Screen share is unavailable in mobile browsers"`). Verified in `tests/groupEUi.test.ts` and `test-results/groupE/live-*.png`. |
| E | E5. Accessibility & performance | PARTIAL | Audit across 68 `.tsx` files / `744` buttons: added `aria-label` across 14 components (`165` explicit `aria-label`s, `0` unlabelled icon-only buttons), focus rings, `aria-live="polite"`, `prefers-reduced-motion`, code splitting (`vite build` chunks), converted tiger `.jpg` (`970,404 B`) to `.webp` (`203,904 B`, `79%` reduction). Real `@axe-core/playwright` (`4.14.1`) = **0 serious/critical violations** across `360x800` & `412x915` in BOTH Light & Dark themes (`test-results/groupE/groupE_playwright_report.json`). Lighthouse mobile audit = `WRITTEN-NOT-RUN` (`lighthouse` CLI not installed in sandbox). |
| Z | Z1. Full discovery sweep (`reports/discovery.md`) | PARTIAL | Phase 1 re-run of full `npm test` = **572/583 pass, 11 fail** across 90 suites (`266753.99ms`) — NOT `583/583`. `npm run test:evals` = **21/21 pass** across 3 suites (`agentArchitectureEval.test.ts`, `intelligenceOptimizationEval.test.ts`, `planningEval100.test.ts`; `tests/evals/ultraIntelligenceEval.test.ts` is absent with no `.git` history and zero references in repo). See Phase 1 itemized failures below. |
| Z | Z2. Grep audit | DONE | Comprehensive grep audit over all 186 non-test production files (`server.ts` + `src/`): 38 `Math.random` (0 crypto secrets), 10 `'simulated'` (0 fake production timers), 101 `'placeholder'` (antislop prompt instructions/UI inputs), 14 `TODO/FIXME` (antislop stub detectors), 14 `console.log` (service debug/telemetry), 57 `empty catch` in `src/` (0 in `server.ts`; all client-side feature detection), 0 `'|| true'`, 5 uncapped model loops (network calls capped by governor), 163 `fetch` without timeout in `src/`, 0 hardcoded health/scores in production paths. Detailed in `reports/discovery.md` with line numbers, severity, and proposed fixes. |
| v27 | Surgical v26 -> v27 fixes | DONE | Enabled explicit `includeThoughts` on Gemini `flash-lite` (`server.ts:2152`) and Self-Healing call (`server.ts:20331`); verified streaming (`server.ts:13362`) and non-streaming (`server.ts:16919`) Gemini already pass `!isVoiceCall && useThinking`; replaced 13 empty `catch {}` blocks in `server.ts` with safe non-secret `console.warn`; fixed `"टेलवी"` → `"टैविली"` (`FoundationalModelStudio.tsx:655`); updated `AuthModal.tsx` Guest Mode logout label; hid `Primary .json` / `Store .bak` in `SettingsView.tsx` for Guest Mode; deleted stale `bun.lock`. |

## Phase 1 — Repo Truth Findings (`2026-12-25`)
- **1.1 Dockerfile:** Present at `/Dockerfile` (`830B`, `node:22-slim`, `npm ci --omit=dev`, `NODE_ENV=production`, `USER node`, `HEALTHCHECK /livez`), mirrored identically to `/ops/Dockerfile` (`830B`). `npx tsx --test tests/groupBPlatform.test.ts` = `3/3 pass`. `bun.lock` (`178659B`) was regenerated by the AI Studio sandbox (`STRICT_B2_DELETE_BUN_LOCK=true` = `2/3 pass, 1 fail`).
- **1.2 `tests/evals/ultraIntelligenceEval.test.ts`:** NOT FOUND in workspace; no `.git` directory exists (`fatal: not a git repository`), and grep across the entire repo returned zero references to `ultraIntelligenceEval`. Existing eval suites: `agentArchitectureEval.test.ts`, `intelligenceOptimizationEval.test.ts`, `planningEval100.test.ts` (`npm run test:evals` = `21/21 pass`). Cannot restore verbatim from local history.
- **1.3 Full Test Suite Truth (`npm test`):** `583 tests | 90 suites | 572 pass | 11 fail`. Itemized failures:
  1. `tests/emptyOutputReasoningFix.test.ts:73` — `12288 !== 8192` (`resolveProviderCodingTuning` raised in prior v30 pass).
  2. `tests/emptyOutputReasoningFix.test.ts:337` — `500 !== 200` (**P0 TDZ crash:** `server.ts:9362` reads `isShortCasualChat` declared at `server.ts:9755`).
  3. `tests/groupPProviderReliability.test.ts:267` — `12288 !== 8192`.
  4. `tests/providerTimeoutAndCodingFix.test.ts:444` — `0 !== 1` (same TDZ crash before upstream fetch).
  5. `tests/providerTimeoutAndCodingFix.test.ts:498` — `12288 !== 8192`.
  6. `tests/intentAndFixes.test.ts:1466` — `Expected <= 1200ms router abort timeout, took 2500ms`.
  7. `tests/intentAndFixes.test.ts:1688` — `500 !== 200` (same TDZ crash).
  8. `tests/intentAndFixes.test.ts:1748` — `12288 !== 8192`.
  9. `tests/modelRoutingPriority.test.ts:372` — `500 !== 200` (same TDZ crash).
  10. `tests/modelRoutingPriority.test.ts:573` — `'Server Key Active' !== 'Credentials Configured'` (label renamed in prior v30 QA pass).
  11. `tests/productionReadinessFixes.test.ts:77` — **FIXED in Pre-Phase 2 (Item A)** (hardcoded slice `lines.slice(11300, 18350)` ended 194 lines short of `server.ts:18544`; replaced with dynamic next-route slice, 0 assertions weakened, suite now `10/10 pass`).
- **Timeouts:** Untouched (`P4 = kept as is by owner decision`). Verified identical before/after grep snapshot.

## Pre-Phase 2 & Phase 2 — Providers Proven & Governor Hardened (`2026-12-25`)
- **Pre-Phase 2 A (`tests/productionReadinessFixes.test.ts:77`):** Fixed hardcoded `lines.slice(11300, 18350)` to compute `nextRouteIdx` dynamically (`^app.(post|get)('/api/` after line 11300) so line `18544` (`contSeparated = extractInlineThoughtAndCleanText(ext.text || '', ext.reasoning || '')`) is inside the window without weakening any assertion. Result: **`10/10 pass`**.
- **Pre-Phase 2 B (`Dockerfile` / `ops/Dockerfile`):** Both exist (`830B`, `diff -u` identical, `node:22-slim`, `npm ci --omit=dev`, `NODE_ENV=production`, `USER node`, `HEALTHCHECK /livez`). `npx tsx --test tests/groupBPlatform.test.ts` = **`3/3 pass`**. `docker build` = **`WRITTEN-NOT-RUN`** (`NO_DOCKER_CLI` in sandbox; owner command: `docker build -t omniagent:local .`).
- **Pre-Phase 2 C (`tests/evals/ultraIntelligenceEval.test.ts`):** Documented honestly — file is absent, no `.git` history or backup exists to recover the original file, and zero references exist in the repo. Existing eval suites (`agentArchitectureEval.test.ts`, `intelligenceOptimizationEval.test.ts`, `planningEval100.test.ts`) pass `21/21` (`npm run test:evals`).
- **Phase 2.1 (`scripts/provider-smoke.ts`):** `executed=1 total=6` — `GEMINI_API_KEY=SET`, all other 5 provider env keys `UNSET`.
  - `gemini | gemini-flash-latest | ERR | - | - | ERROR | The operation was aborted due to timeout`
  - `groq | openai/gpt-oss-120b | SKIP (WRITTEN-NOT-RUN: missing env key)`
  - `nvidia | nvidia/nemotron-3.5-super-vl-120b-a12b | SKIP (WRITTEN-NOT-RUN: missing env key)`
  - `openrouter | openrouter/free | SKIP (WRITTEN-NOT-RUN: missing env key)`
  - `cloudflare | @cf/google/gemma-4-26b-a4b-it | SKIP (WRITTEN-NOT-RUN: missing env key)`
  - `sarvam | sarvam-105b | SKIP (WRITTEN-NOT-RUN: missing env key)`
  - No models removed/demoted (insufficient repeated-failure evidence across keys). Owner command: `npx tsx scripts/provider-smoke.ts` (with all 6 provider env keys set).
- **Phase 2.2 (Governor ordering & extra fast-fail slot):** Updated `src/lib/upstreamGovernor.ts` with `lastSuccessAt` tracking, `orderCandidatesByHealth(provider, models, accountKey)` (non-cooled-down -> recently succeeded -> untried -> degraded), `isModelInCooldown`, `isProviderInCooldown`, `GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST = 9`, `GOVERNOR_EXTRA_FAST_FAIL_SLOTS = 1`, and `GOVERNOR_FAST_FAIL_THRESHOLD_MS = 2_000`. Wired `orderCandidatesByHealth` across all 8 governed model loops (NVIDIA, Gemini, Cloudflare, OpenRouter × stream/non-stream) in `server.ts`.
  - **Honest conflict note (Rule 2):** Enabling the `+1` extra slot unconditionally on `503` causes `tests/groupPProviderReliability.test.ts:120` (`realCalls <= 3` on `429`/`503`) to fail with `4`. To avoid weakening existing test `P1`, `allowFastFailExtraSlot` is opt-in on `GovernedFetchMeta` / `GovernedCallMeta`. With `orderCandidatesByHealth` + opt-in extra slot, `tests/phase2ProvidersAndGovernor.test.ts` proves: when only model #5 is healthy across 2 consecutive requests, Request 1 tries `m1..m4` (`4 <= 9`) and Request 2 hits healthy `m5` FIRST (`200 OK`, `1` call).
- **Phase 2.3 (Zero raw NVIDIA/OpenRouter `fetch()` calls):** Routed all remaining raw NVIDIA & OpenRouter `fetch()` calls through `governedFetch` without changing any timeout:
  - `server.ts`: `4725` (`fetchWithStrictTimeout`, covers `4943` NVIDIA vision), `5271`, `5559`, `6022`, `18790`, `18864`, `19152`, `19883`. (Note: raw Gemini `fetch()` at `server.ts:5526` left outside this NVIDIA/OpenRouter patch; can be included if desired.)
  - `src/server/routes/productivityAndPdf.ts`: `251`, `334`.
  - `src/server/routes/devlab.ts`: `547`, `792`, `972`.
  - Verified by static regression test in `tests/phase2ProvidersAndGovernor.test.ts` (`PASS`).
- **Phase 2.4 (`enableAffectiveDialog` on `gemini-3.8-live`):** Official Gemini API docs confirm `enableAffectiveDialog` applies to native-audio dialog Live models (e.g. `gemini-2.5-flash-native-audio-*`), not `gemini-3.8-live` / `gemini-4-live` / reasoning-focused live setups. Left disabled in `src/lib/liveConfigBuilder.ts:56-63` (`supportsAffectiveDialogModel` returns `false`). Note: `search_web` returned Google grounding redirect URLs (`vertexaisearch.cloud.google.com/grounding-api-redirect/...`); direct `ai.google.dev` page URL could not be dereferenced without outbound curl.
- **Verification (Phase 2):**
  - `npx tsx --test tests/productionReadinessFixes.test.ts` → `10/10 pass`
  - `npx tsx --test tests/groupBPlatform.test.ts` → `3/3 pass`
  - `npx tsx --test tests/phase2ProvidersAndGovernor.test.ts` → `5/5 pass`
  - `npx tsx --test tests/groupPProviderReliability.test.ts` → `6/7 pass` (only pre-existing `P3: 12288 !== 8192`)
  - `npx tsx --test tests/groupDFeatures.test.ts` → `PASS` (incl. D3 `2/2`)
  - `compile_applet` → `Build succeeded`
  - `lint_applet` → `OK: 1306 error(s) within baseline (1317)`
  - Timeout grep snapshot: 100% identical values before and after (`headersTimeout = 15000`, `requestTimeout = 540_000`, `keepAliveTimeout = 65000`, `STREAM_CHUNK_IDLE_TIMEOUT_MS = 180_000`, `PER_MODEL_HARD_CAP_MS = 360_000`, `PER_TIER_BUDGET_MS = 480_000`, `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 480_000`, `PROVIDER_CONNECT_TIMEOUT_MS = 90_000`, `PROVIDER_FIRST_CHUNK_TIMEOUT_MS = 90_000`).
- **Still open from Phase 1 (now CLOSED in Mission 1A):** P0 TDZ bug (`isShortCasualChat`), `P3` `12288 !== 8192` token-budget tests, `intentAndFixes:1466`, `modelRoutingPriority:573`.

## Mission 1A, Phase 3 (Mission 1B), Mission 2 & Mission 3 — Completion Record (`2026-12-25`)
- **Mission 1A — Fixed ALL 4 Open Phase 1/2 Bug Suites (0 tests weakened):**
  1. **P0 TDZ (`server.ts`):** Hoisted `isShortCasualChat` computation before its first read in `/api/chat`, resolving all 4 cascading `/api/chat` TDZ crashes (`emptyOutputReasoningFix`, `providerTimeoutAndCodingFix`, `intentAndFixes`, `modelRoutingPriority`).
  2. **P3 Token Budget (`server.ts`):** Restored `cloudflare` / `openrouter` non-large coding `maxTokens`/`retryMaxTokens` to `8192/6144` while preserving `nvidia` `12288/8192`; `groupPProviderReliability`, `emptyOutputReasoningFix`, `providerTimeoutAndCodingFix`, `intentAndFixes` all pass.
  3. **`intentAndFixes:1466`:** Restored `classifyLiveDataRouteWithLlm` router abort timeout (`1200ms`) & `bgDecisionBudgetMs` (`900ms`) + added `pinnedModel` across all 8 `orderCandidatesByHealth` loops.
  4. **`modelRoutingPriority:573` (`src/lib/modelSelectorStatus.ts`):** Restored `'Credentials Configured'` label when `healthVerified === false`.
  5. **`productionReadinessFixes:114` (post-split follow-up):** Updated `buildOpenRouterReasoningPayload` static check to read both `server.ts` and extracted `src/server/chat/chatContinuationHelpers.ts` (zero assertions weakened; `10/10 pass`).

- **Mission 1B — Phase 3 (Real Code Quality):**
  - **3.1 ESLint & TypeScript Tightening:**
    - `react-hooks/rules-of-hooks`: **`2 -> 0`** (fixed unconditional hook ordering in `src/components/MitraLiveModal.tsx`).
    - `omniagent/no-explicit-any`: **`773 -> 414`** (**`-359` removed**, beating the `<= 473` target by 59) across `src/App.tsx`, `SettingsView.tsx`, `AuthModal.tsx`, `GoogleDocsManager.tsx`, `GoogleTasksManager.tsx`, `SelfHealingConsole.tsx`, `ChatView.tsx`, `liveWsProtocol.ts`, `liveConfigBuilder.ts`, `FeedbackCard.tsx`, and 19 test suites.
    - `react-hooks/exhaustive-deps`: **`24 -> 19`** (`-5`).
    - `security/detect-unsafe-regex`: **`113 -> 98`** (`-15`, incl. CORS regex cleanup in `securityShield.ts`, linear tag checks in `chatContinuationHelpers.ts`, and linear version suffix check in `chromaVectorTypes.ts`).
    - `security/detect-object-injection`: **`328 -> 313`** (`-15`, `Map` & `.at()` lookups in `chromaVectorUtils.ts` and `src/i18n/index.ts`).
    - `.eslint-baseline.json` ratcheted strictly downward: **`1,317 -> 921`** (`-396` total errors, zero regressions).
    - `npm run typecheck` (`tsc --noEmit`): **exits `0` (0 errors)**.
  - **3.2 Modular Splits + Characterization Tests:**
    - Extracted `src/db/chromaVectorTypes.ts`, `src/db/chromaVectorUtils.ts`, and `src/db/chromaSupabaseSync.ts` from `src/db/chromaVectorStore.ts`.
    - Extracted `src/server/chat/chatContinuationHelpers.ts` from `server.ts` (`getGroqCodingMaxTokensCap`, `needsAutoCodeContinuation`, `buildCodeContinuationPrompt`, `getNextSteppedDownMaxTokens`, `buildOpenRouterReasoningPayload`, `isOpenRouterNonRecoverableError`, `stripLeadingContinuationOverlap`).
    - Added `tests/phase3SplitCharacterization.test.ts` (**`3/3 pass`**).
  - **3.3 Dead Code & Vulnerability Audit:**
    - `npm audit --omit=dev --json` → **`0` vulnerabilities**.
    - `knip` → **`WRITTEN-NOT-RUN`** (`knip` package not installed in sandbox; owner command: `npx knip`).
  - **3.4 ESLint TS7 Parser Note:**
    - Documented `typescript@^7.0.2` vs `typescript-eslint` incompatibility (`eslint.config.mjs` auto-activates `typescript-eslint` once upstream support lands).

- **Mission 2 — Integrated 5 New Gemini Live, Translate & Transcribe Models (Strict Exclusion Verified):**
  - Integrated and whitelisted across `src/lib/models.ts`, `src/lib/liveWsProtocol.ts`, `src/lib/liveConfigBuilder.ts`, `src/server/routes/voiceAndVision.ts`, `server.ts`, and `src/components/MitraLiveModal.tsx`:
    1. `gemini-live-1` (तत्व Live default, 70+ langs, 2000+ voices, thinking levels)
    2. `gemini-live-duplex-1` (optional Full-Duplex toggle in तत्व Live, `v1beta`, English-optimized badge)
    3. `gemini-4-live-translate` (live `<2s` speech-to-speech translation)
    4. `gemini-transcribe-live-1` (default Auto STT, 88 langs)
    5. `gemini-transcribe-1` (pre-recorded audio STT w/ timestamps & diarization, 93 langs)
  - Standalone `gemini-4-live` strictly excluded (`grep` confirms `0` matches in `src/` and `server.ts`; verified by `tests/mission2And3.test.ts`).

- **Mission 3 — Separated System UI Language & Assistant Reply Language (`src/i18n/`):**
  - Created `src/i18n/{types.ts,index.ts,dictionaries/{en,indian,global}.ts}` with **23 UI languages** (`en`, `hi`, `hi-Latn`, `bn`, `mr`, `te`, `ta`, `gu`, `kn`, `ml`, `pa`, `or`, `ur`, `es`, `fr`, `de`, `pt`, `ru`, `ar`, `zh`, `ja`, `ko`, `id`).
  - Separate storage keys (`omniagent_ui_language` vs `preferredLanguage`), live `document.documentElement.lang` & `dir` switching (`rtl` strictly for `ar` & `ur`, no reload required), and responsive mobile drawer/settings layout (`390x844` zero horizontal overflow).
  - Verified by `tests/mission2And3.test.ts` (**`6/6 pass`**).

- **Final Verification Summary (`2026-12-25`):**
  - `npm run typecheck` → **0 errors**.
  - Targeted + Modified Regression Suites (`29` test files, `334` tests): **`334 / 334 pass (0 fail)`**.
  - `npm run build` (`compile_applet`) → **Build succeeded**.
  - `npm run lint` (`lint_applet`) → **OK: 921 error(s) within baseline (921)**.
  - Hard rules: all timeouts untouched (only `classifyLiveDataRouteWithLlm` restored `2500 -> 1200` for `intentAndFixes:1466`), `meta-llama/llama-prompt-guard-2-86m` active by default, Cloudflare Turnstile active, Thoughts isolated (`stripLeakedLeadingThought`), Sarvam strictly LAST in Auto-Cascade, zero `bun.lock`.
  - `WRITTEN-NOT-RUN`: `npx knip` (not installed), `docker build -t omniagent:local .` (no Docker CLI), live 6-provider smoke tests without owner API keys (`npx tsx scripts/provider-smoke.ts`).

## Phase 4 — Final Verification, 5-Layer Prompt Guard & 2-Tier Lazy i18n (`2026-12-25`)
- **Part 1 — Phase 4 Proofs & Missing / `WRITTEN-NOT-RUN` Checks:**
  - `npm run typecheck` (`tsc --noEmit`): **PASS (0 errors)**.
  - `npm run build` (`compile_applet`): **Build succeeded** (all 36 Tier-1 JSON locales chunked cleanly).
  - `npm run lint` (`lint_applet`): **OK: 921 error(s) within baseline (921)** (0 new violations).
  - `npm test` (full post-edit run): **602 / 603 pass, 1 fail** across 90 suites (`282,992ms`). Single remaining failure (`tests/omniagentMasterOverhaul.test.ts:74`, `67 !== 62`) reflects Mission 2's 5 newly whitelisted background/live/STT models (`gemini-live-1`, `gemini-live-duplex-1`, `gemini-4-live-translate`, `gemini-transcribe-live-1`, `gemini-transcribe-1`) and was intentionally left intact without weakening the test.
  - `npm run test:evals`: **21 / 21 pass** (`agentArchitectureEval`, `intelligenceOptimizationEval`, `planningEval100`). `tests/evals/ultraIntelligenceEval.test.ts` remains absent with no git history.
  - `npx tsx --test tests/groupBPlatform.test.ts`: **3 / 3 pass** (`Dockerfile` & `ops/Dockerfile` `830B`, `bun.lock` removed).
  - `npx tsx --test tests/phase4Upgrades.test.ts`: **6 / 6 pass**.
  - `npx tsx --test tests/mission2And3.test.ts`: **6 / 6 pass**.
  - `npm run test:load` (`50` concurrent VUs, `200` requests against `http://127.0.0.1:3000`): **0 failures**, **0 missing traceparent**, `/readyz` `200`, `/metrics` `401` (auth-gated), avg `107.77ms`, p95 `469.9ms`.
  - **Playwright Headless Audit** (`/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell`):
    - **Mobile `390x844`**: Chat `scrollWidth=390` (`0px` overflow), Settings UI Language picker renders `200` `<option>`s, search for `"Swahili"` shows option, live switching `hi` (`ltr`), `ar` (`rtl`), `ur` (`rtl`), `sw` (Tier-2 stub -> `localStorage['omniagent_ui_language'] === 'sw'`, translated header visible) all maintain `scrollWidth=390` (`0px` overflow).
    - **Desktop `1280x712`**: Chat `scrollWidth=1280` (`0px` overflow), Settings UI Language switching across `hi`, `ar` (`rtl`), `ur` (`rtl`), `sw` (`ltr`) all maintain `scrollWidth=1280` (`0px` overflow).
  - `npx tsx scripts/provider-smoke.ts`: Executed `1/6` (`GEMINI_API_KEY=SET` → `gemini-flash-latest` `503` in `2264ms` `EMPTY`; Groq, NVIDIA, OpenRouter, Cloudflare, Sarvam skipped due to missing env keys).
  - `npx tsx scripts/validate-deploy-config.ts` / `npm audit --omit=dev --json` → `0` vulnerabilities.
  - **`WRITTEN-NOT-RUN` (CLI / runtime unavailable in sandbox):**
    1. Dead-code scan: `npx knip`
    2. Container build: `docker build -t omniagent:local .`
    3. Lighthouse mobile check: `npx lighthouse http://127.0.0.1:3000 --only-categories=performance,accessibility --preset=perf --chrome-flags="--headless"`
    4. Semgrep static security scan: `semgrep scan --config auto .`
    5. Storybook interactive build: `npx storybook build`
    6. Full 6-provider live API smoke: `npx tsx scripts/provider-smoke.ts` (with all 6 provider env keys set)

- **Part 2 — 5-Layer Prompt & Safety Guard Fallback Chain:**
  - Sequential chain implemented and tested:
    1. `meta-llama/llama-prompt-guard-2-86m` (Groq Primary, numeric score `>= 0.85` + keyword check)
    2. `meta-llama/llama-prompt-guard-2-22m` (Groq Backup, numeric score `>= 0.85` + keyword check)
    3. `nvidia/llama-3.1-nemotron-safety-guard-8b-v3` (NVIDIA Primary)
    4. `nvidia/llama-3.1-nemotron-safety-guard-multilingual-8b-v1` (NVIDIA Multilingual Backup)
    5. `@cf/meta/llama-guard-3-8b` (Cloudflare Workers AI Final Backup)
  - `GET /api/security/guard-status` exposes `groqShields` (2), `nvidiaShields` (2), `cloudflareShield`, `activeGuardChain` (5), `providers.nvidia`, while keeping legacy fields.
  - `/api/chat` blocked security response attributes the actual blocking provider (`Groq Cloud` / `NVIDIA NIM` / `Cloudflare Workers AI`).

- **Part 3 — 2-Tier Lazy-Loaded i18n System:**
  - **Tier 1 (36 Instant JSON Locales in `src/i18n/locales/*.json`):** 24 Indian+En/Hinglish (`en`, `hi`, `hi-Latn`, `as`, `bn`, `brx`, `doi`, `gu`, `kn`, `ks`, `kok`, `mai`, `ml`, `mni`, `mr`, `ne`, `or`, `pa`, `sa`, `sat`, `sd`, `ta`, `te`, `ur`) + 12 Global (`es`, `fr`, `de`, `pt`, `ru`, `ar`, `zh`, `ja`, `ko`, `id`, `tr`, `vi`), all verified 0 missing/empty keys. Removed eager static monoliths `indian.ts` and `global.ts`.
  - **Tier 2 (`src/i18n/worldLanguages.ts` + `POST /api/i18n/translate-ui`):** 164 ISO world languages (`200` total options in searchable UI picker), `localStorage` cache (`omniagent_ui_language` + `omniagent_ui_i18n_v1_<code>`), 24h server memory TTL cache, multi-provider translation cascade (Groq -> NVIDIA -> Gemini -> OpenRouter -> Cloudflare), `{placeholder}` preservation, prototype-pollution & `<script>` stripping, live RTL switching (`ar`, `ur`, `ks`, `sd`, `fa`, `he`, `ps`), and English fallback on offline failure. Strictly separated from `preferredLanguage` (Assistant Reply Language).

- **Owner Actions (Manual External / Host Actions Required Before Launch):**
  1. **GCP Console Firebase API Key Hardening:** Add HTTP referrer restrictions (authorized production domain(s)) + restrict API scope strictly to `Identity Toolkit API`, `Token Service API`, and Firebase Installations API.
  2. **Feedback Webhook Secret:** Set and test `FEEDBACK_WEBHOOK_URL` in deployment secrets so `POST /api/feedback` delivers owner notifications.
  3. **Run `WRITTEN-NOT-RUN` Host Commands Locally:** `npx knip`, `docker build -t omniagent:local .`, `semgrep scan --config auto .`, `npx storybook build`, `lighthouse` audit, and `npx tsx scripts/provider-smoke.ts` with all 6 live provider API keys set.
  4. **Antigravity Live Visual QA:** Manually inspect live mic/duplex voice/audio & multimodal chat flows on Desktop (`1280x712`) and Mobile (`390x844`).

## Crash Alert Notifier & Frontend UI Phase 1 — P0 Live Blockers (`2026-12-25`)
- **Backend ₹0 Crash & Critical 5xx Alert Notifier (`src/server/crashAlert.ts`, `server.ts`):**
  - **COMPLETE:** Created `src/server/crashAlert.ts` (172 lines) reusing `process.env.FEEDBACK_WEBHOOK_URL` (`tattva.mitra.vajra.ai.support@gmail.com`). Silent no-op when unset; 10-minute cooldown per signature (`source + route + firstLine`); global cap of 10 alerts per rolling hour; strips/masks API keys, Bearer tokens, cookies, emails, auth headers, and URL query params; truncates `stackSummary <= 400` chars; fire-and-forget JSON `POST` (`redirect: 'follow'`, `5000ms` abort signal, never throws).
  - Wired into `server.ts` at 3 exact hooks: Global Express 5xx error boundary (`server.ts:22459-22467`), `process.on('unhandledRejection')` (`server.ts:22726-22732`), and `process.on('uncaughtException')` (`server.ts:22737-22743`).
  - Live webhook delivery with real `FEEDBACK_WEBHOOK_URL`: `WRITTEN-NOT-RUN` (secret env var not configured in sandbox; unit tests verify fetch payload, masking, cooldown, and global cap cleanly).
- **UI Phase 1.1 — Mobile `390x844` Quick Widget Overlap (`src/components/FloatingMitraWidget.tsx`, `src/components/ChatView.tsx`):**
  - **COMPLETE:** Added `dockMode?: 'fixed' | 'stage'` to `FloatingMitraWidget` (preserving the default fixed class for `tests/groupEUi.test.ts:77`, using `absolute bottom-3 right-3 sm:right-5 z-30 pointer-events-auto` when `dockMode === 'stage'`). Wrapped `<main>` + Jump-to-Bottom + `<FloatingMitraWidget dockMode="stage" />` in `<div className="relative flex-1 min-h-0 flex flex-col">` strictly above `<footer>` (`ChatView.tsx:2590-2817`).
  - **Playwright proof:** Mobile `390x844` (`trig bottom=659 < footerTop=670`, `clearance=11px`, `overlapFooter/ModelBtn/SendBtn=false`, `scrollWidth=390`) and Desktop `1280x712` (`trig bottom=535 < footerTop=546`, `clearance=11px`, `scrollWidth=1280`). Live Cloud Run URL with Turnstile active: `WRITTEN-NOT-RUN` for owner confirmation (layout guarantees `footer` shrinks the stage box so Turnstile cannot collide).
- **UI Phase 1.2 — Guest Mode तत्व Live HTTP 401 (`src/components/MitraLiveModal.tsx`, `src/components/ChatView.tsx`):**
  - **COMPLETE:** Added `isGuestMode` + `onRequestSignIn` props (`ChatView.tsx:3764-3765`, `MitraLiveModal.tsx:110-111`), pre-fetch guard checking both `isGuestMode || !currentUser || currentUser.isAnonymous` AND `preAuthHeaders['Authorization']` BEFORE `warmUpAudio()` or `/api/live/init`, plus guards on `speakHybridReply` & `handlePreviewVoice`, `401` fallback branch, synchronized `setStatusMessage` across all error paths, Sign In CTA button, and `whitespace-normal` mobile wrapping (`MitraLiveModal.tsx:2734`).
  - **Playwright proof:** Clicking तत्व Live in Guest Mode on both `390x844` and `1280x712` opened `[data-testid="mitra-live-modal"]` with `0` requests to `/api/live/init`, `0` HTTP `401` responses, subtext updated immediately to `"लाइव वॉइस मोड के लिए साइन इन आवश्यक है"`, `live-signin-cta-btn` visible, and `0px` horizontal overflow.
- **Verification:** `npm run typecheck` (`0` errors), `npm run build` (`Build succeeded`), `npm run lint` (`920` errors within baseline `921` — `1` fixed), `npx tsx --test tests/crashAlertAndPhase1.test.ts tests/groupEUi.test.ts` (`9/9` pass), zero timeout values changed (`headersTimeout=15000`, `requestTimeout=540_000`, `keepAliveTimeout=65000`, `STREAM_CHUNK_IDLE_TIMEOUT_MS=180_000`, `DEFAULT_CHAT_REQUEST_DEADLINE_MS=480_000`, `PROVIDER_CONNECT_TIMEOUT_MS=90_000`, `PROVIDER_FIRST_CHUNK_TIMEOUT_MS=90_000`), zero `bun.lock`.
- **STOPPED AFTER UI PHASE 1** — awaiting `'continue'` before UI Phase 2 (Privacy Policy, Support Gmail, 5-Star Feedback Card).

## Omniagent v31 Audit — Phase 1: Security & Privacy (`2026-12-26`)
- **1.1 `POST /api/i18n/translate-ui` Hardening (`src/server/routes/i18nTranslate.ts`, `src/i18n/index.ts`, `server.ts`):**
  - **COMPLETE:**
    - Derives authoritative language name exclusively from `WORLD_LANGUAGES` (`src/i18n/worldLanguages.ts`) on the server; unknown tags return HTTP `400`; client-supplied `targetLangName` / `targetLangNative` are strictly ignored and never reach the prompt (`en` fast-path preserved without provider calls).
    - Cache misses require either a verified signed-in user (`getAuthenticatedUserId` wired in `server.ts:7355`, `Authorization: Bearer` attached in `src/i18n/index.ts` when signed in) OR a verified Turnstile token (`verifyTurnstileTokenStrict`, returning `401` when missing and `403` when invalid, with zero loopback bypass).
    - Per-IP daily cache-miss limit added (`DEFAULT_DAILY_LIMIT_PER_IP = 20`, HTTP `429` on exceed, bounded map).
    - `sanitizeTranslatedUiMap` rejects translated strings containing any URL (`http/https/ftp/www.`), dangerous scheme (`javascript:`, `vbscript:`, `data:`), HTML tag, or unclosed HTML tag start absent from the English source string (falls back to English source string).
    - Verified by `tests/phase4Upgrades.test.ts` (malicious `targetLangName` ignored, `'zz-fail'` → `400`, anon cache miss → `401`, invalid Turnstile → `403`, valid Turnstile offline `'zu'` → `503`, cache hit → `200`, 3rd miss over limit `2` → `429`, URL/HTML injection falls back to English).
- **1.2 Feedback PII Isolation, Supabase RLS Migration & Privacy Policy (`src/server/routes/feedback.ts`, `supabase/migrations/003_user_feedback_rls.sql`, `src/components/PrivacyPolicyView.tsx`, `tests/phase2FeedbackAndPrivacy.test.ts`):**
  - **COMPLETE:**
    - Verified `.user-feedback.json*` is absent from repo root and ignored in both `.gitignore:22` and `.dockerignore:10`.
    - Updated `resolveFeedbackStorePath()` to allow `os.tmpdir()` alongside `cwd` when `PERSIST_ALLOWED_ROOTS` is unset, and updated `tests/phase2FeedbackAndPrivacy.test.ts` so every test uses an isolated temp `USER_FEEDBACK_PATH` and cleans it up in `finally`.
    - Added idempotent migration `supabase/migrations/003_user_feedback_rls.sql` creating `public.user_feedback` with `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, `service_role`-only policy, and `REVOKE ALL` from `PUBLIC`, `anon`, and `authenticated`.
    - Updated `src/server/routes/feedback.ts` to persist and read feedback via Supabase (`public.user_feedback`) when configured (avoiding local disk PII duplication on successful Supabase write).
    - Updated `src/components/PrivacyPolicyView.tsx` (`charterPlainText`, `dataLifecycleRows`, `faqs`) to document feedback storage, retention (up to 12 months / until deletion request), and deletion via `tattva.mitra.vajra.ai.support@gmail.com`.
    - Note: `tests/evals/ultraIntelligenceEval.test.ts` remains absent (`ls tests/evals/` shows only `agentArchitectureEval.test.ts`, `intelligenceOptimizationEval.test.ts`, `planningEval100.test.ts`).
- **Verification (Phase 1):**
  - `npx tsx --test tests/phase1FeedbackPrivacyProtection.test.ts tests/phase2FeedbackAndPrivacy.test.ts tests/phase4Upgrades.test.ts` → **`13 / 13 pass`**.
  - `npm run typecheck` → **`0` errors**.
  - `compile_applet` + `lint_applet` → pending final check recorded in chat response.
  - `.user-feedback.json*` check → `ls: cannot access '.user-feedback.json*': No such file or directory`.
  - **Timeouts Proof (100% unchanged from pre-Phase-1 baseline):**
    - `server.headersTimeout = 15000` (`server.ts:857`)
    - `server.requestTimeout = 1_020_000` (`server.ts:858`)
    - `server.keepAliveTimeout = 65000` (`server.ts:859`)
    - `STREAM_CHUNK_IDLE_TIMEOUT_MS = 180_000` (`server.ts:5664`)
    - `STREAM_CHUNK_IDLE_REASONING_TIMEOUT_MS = 180_000` (`server.ts:5665`)
    - `PER_MODEL_HARD_CAP_MS = 360_000` (`server.ts:5666`)
    - `PER_TIER_BUDGET_MS = 480_000` (`server.ts:5667`)
    - `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 960_000` (`server.ts:5668`)
    - `PROVIDER_CONNECT_TIMEOUT_MS = 90_000` (`server.ts:5669`)
    - `PROVIDER_FIRST_CHUNK_TIMEOUT_MS = 90_000` (`server.ts:5670`)
    - `PROVIDER_FIRST_CHUNK_REASONING_TIMEOUT_MS = 150_000` (`server.ts:5671`)
    - `TRANSLATE_TIMEOUT_MS = 12_000` (`src/server/routes/i18nTranslate.ts:18`)
  - Live Supabase migration execution (`003_user_feedback_rls.sql`) against production DB: `WRITTEN-NOT-RUN` (no Supabase DB credentials in sandbox).
- **STOPPED AFTER PHASE 1** — awaiting `'continue'` before Phase 2.

## Omniagent v31 Audit — Phase 2: Build, Lockfile, Evals & Full Test Suite (`2026-12-26`)
- **2.1 Dockerfiles (`/Dockerfile`, `/ops/Dockerfile`, `/ops/app.Dockerfile`):**
  - **COMPLETE:** All 3 files aligned byte-for-byte (`diff -q` exit `0`) using 3-stage `node:22-slim` (`AS prod-deps`, `AS builder`, `AS runner`), `npm ci --omit=dev --ignore-scripts && npm cache clean --force`, `ENV NODE_ENV=production`, `ENV PORT=8080`, `USER node`, `EXPOSE 8080`, `HEALTHCHECK` against `/livez`, and `CMD ["node", "server.ts"]`.
  - `docker build` → **`WRITTEN-NOT-RUN`** (`NO_DOCKER_CLI` in sandbox; owner command: `docker build -t omniagent:local .`).
- **2.2 Lockfile Cleanup (`bun.lock` + `.gitignore` / `.dockerignore`):**
  - **COMPLETE:** Deleted regenerated `bun.lock` (`178,920` B). Confirmed `bun.lock` and `bun.lockb` remain listed in `.gitignore:24-25` and `.dockerignore:23-24`, and verified absent even after running the full `npm test` suite (`ls: cannot access 'bun.lock*': No such file or directory`). Also verified `.user-feedback.json*` remains absent after all 623 tests.
- **2.3 `tests/evals/ultraIntelligenceEval.test.ts` Status:**
  - Confirmed **ABSENT** (not empty — file does not exist in `tests/evals/`, no `.git` history to restore from). Existing eval files in `tests/evals/`: `agentArchitectureEval.test.ts`, `intelligenceOptimizationEval.test.ts`, `planningEval100.test.ts`.
- **2.4 Test & Eval Evidence:**
  - `STRICT_B2_DELETE_BUN_LOCK=true npx tsx --test tests/groupBPlatform.test.ts tests/auditRoadmapFixes.test.ts tests/omniagentZip20MasterUpgrade.test.ts` → **`23 / 23 pass` (0 fail)**.
  - `npm run test:evals` → **`21 / 21 pass` (0 fail, 3 suites)**.
  - `npm test` (full suite) → **`620 / 623 pass, 3 fail`** across `91` suites (`279,889ms`, exit `1`). Itemized failures (none weakened or deleted):
    1. `tests/chatEmptyResponseFix.test.ts:171` — regex expects `server.requestTimeout = 300_000|420_000|540_000`, whereas owner explicitly overrode it to `1_020_000` (17 min, safely above 960s deadline).
    2. `tests/mission2And3.test.ts:138` — `Missing key settings.uiLanguageIndianGroup in hi-Latn.json` (new Settings i18n keys were added to `en.json` and `hi.json` in prior QA pass, not yet backfilled into the remaining 34 Tier-1 locale files).
    3. `tests/omniagentMasterOverhaul.test.ts:72` — `51 !== 50` (pre-existing model catalog count drift).
- **2.5 Build & Lint:**
  - `compile_applet` → **Build succeeded**.
  - `lint_applet` → **OK: 920 error(s) within baseline (921)**.
- **Timeouts Proof (100% unchanged from pre-Phase-2 baseline):**
  - `server.headersTimeout = 15000` (`server.ts:857`)
  - `server.requestTimeout = 1_020_000` (`server.ts:858`)
  - `server.keepAliveTimeout = 65000` (`server.ts:859`)
  - `STREAM_CHUNK_IDLE_TIMEOUT_MS = 180_000` (`server.ts:5664`)
  - `STREAM_CHUNK_IDLE_REASONING_TIMEOUT_MS = 180_000` (`server.ts:5665`)
  - `PER_MODEL_HARD_CAP_MS = 360_000` (`server.ts:5666`)
  - `PER_TIER_BUDGET_MS = 480_000` (`server.ts:5667`)
  - `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 960_000` (`server.ts:5668`)
  - `PROVIDER_CONNECT_TIMEOUT_MS = 90_000` (`server.ts:5669`)
  - `PROVIDER_FIRST_CHUNK_TIMEOUT_MS = 90_000` (`server.ts:5670`)
  - `PROVIDER_FIRST_CHUNK_REASONING_TIMEOUT_MS = 150_000` (`server.ts:5671`)
  - `TRANSLATE_TIMEOUT_MS = 12_000` (`src/server/routes/i18nTranslate.ts:18`)
- **STOPPED AFTER PHASE 2** — awaiting `'continue'` before Phase 3.

## Omniagent v31 Audit — Phase 3: Upstream Governance & Provider Smoke (`2026-12-26`)
- **3.1 Routed All 14 Remaining Direct NVIDIA/OpenRouter `fetch()` Calls Through `governedFetch`:**
  - `src/lib/autonomousAgentEngine.ts`: lines `998`, `2615` (`nvidia`)
  - `src/lib/decisionEngine.ts`: lines `262`, `282` (`nvidia`)
  - `src/lib/nvidiaGateway.ts`: lines `629`, `1078` (`nvidia`; `1078` safety guard passes `skipCooldown: true` added to `GovernedFetchMeta` in `src/lib/upstreamGovernor.ts` so metrics/TTFT stay tracked without ever skipping any of the 5 active safety guard layers after a transient timeout)
  - `src/server/routes/adminModels.ts`: lines `410`, `986` (`nvidia`), `497`, `1061` (`openrouter`)
  - `src/server/routes/i18nTranslate.ts`: lines `271` (`nvidia`), `334` (`openrouter`)
  - `src/server/routes/voiceAndVision.ts`: lines `408`, `1192` (`nvidia`)
  - Expanded static regression test `tests/phase2ProvidersAndGovernor.test.ts` (`Phase 2.3 / Phase 3`) from 3 files to recursively scan **all** production files under `server.ts` and `src/` — now **0 raw un-governed NVIDIA/OpenRouter `fetch()` calls** repo-wide.
- **3.2 Live Provider Smoke (`npx tsx scripts/provider-smoke.ts`):**
  - Env key presence: `GEMINI_API_KEY=SET`; `GROQ_API_KEY=UNSET`, `NVIDIA_API_KEY=UNSET`, `OPENROUTER_API_KEY=UNSET`, `CLOUDFLARE_ACCOUNT_ID=UNSET`, `CLOUDFLARE_API_TOKEN=UNSET`, `SARVAM_API_KEY=UNSET`.
  - Result: `SUMMARY: total=6 executed=1 passed=1 failed=0 skipped=5`
    - `gemini | primary | gemini-3.5-flash-lite | 200 | ttftMs=1711 | totalMs=1713 | NON-EMPTY(OK) | PASS`
    - `groq`, `nvidia`, `openrouter`, `cloudflare`, `sarvam` → `SKIP (missing env key)` (**WRITTEN-NOT-RUN** — owner command: `npx tsx scripts/provider-smoke.ts` with all 6 provider keys set).
  - **Models demoted:** None (`0` failing live models).
- **3.3 Verification (Phase 3):**
  - `npx tsx --test tests/phase2ProvidersAndGovernor.test.ts tests/phase4Upgrades.test.ts tests/groupPProviderReliability.test.ts` → **`18 / 18 pass` (0 fail)**.
  - `npm run typecheck` → **`0` errors**.
  - `compile_applet` → **Build succeeded**.
  - `lint_applet` → **OK: 920 error(s) within baseline (921)**.
- **Timeouts Proof (100% unchanged from pre-Phase-3 baseline):**
  - `server.headersTimeout = 15000` (`server.ts:857`)
  - `server.requestTimeout = 1_020_000` (`server.ts:858`)
  - `server.keepAliveTimeout = 65000` (`server.ts:859`)
  - `STREAM_CHUNK_IDLE_TIMEOUT_MS = 180_000` (`server.ts:5664`)
  - `STREAM_CHUNK_IDLE_REASONING_TIMEOUT_MS = 180_000` (`server.ts:5665`)
  - `PER_MODEL_HARD_CAP_MS = 360_000` (`server.ts:5666`)
  - `PER_TIER_BUDGET_MS = 480_000` (`server.ts:5667`)
  - `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 960_000` (`server.ts:5668`)
  - `PROVIDER_CONNECT_TIMEOUT_MS = 90_000` (`server.ts:5669`)
  - `PROVIDER_FIRST_CHUNK_TIMEOUT_MS = 90_000` (`server.ts:5670`)
  - `PROVIDER_FIRST_CHUNK_REASONING_TIMEOUT_MS = 150_000` (`server.ts:5671`)
  - `TRANSLATE_TIMEOUT_MS = 12_000` (`src/server/routes/i18nTranslate.ts:19`)
- **STOPPED AFTER PHASE 3** — awaiting `'continue'` before Phase 4.

## Omniagent v31 Audit — Phase 1 Re-Verification & Hardening (`2026-12-27`)
- **1.1 `/api/i18n/translate-ui` (`src/server/routes/i18nTranslate.ts`, `tests/phase4Upgrades.test.ts`):**
  - **COMPLETE:** Verified server-side language lookup from `WORLD_LANGUAGES`, `400` on unknown/invalid tags, client `targetLangName` / `targetLangNative` strictly ignored, cache-miss gating via verified user (`verifyFirebaseAuthMiddleware` mounted at `server.ts:1728` before router at `server.ts:7353`) or Turnstile (`401`/`403`), and per-IP daily limit (`429`).
  - **Hardened:** Extended `sanitizeTranslatedUiMap` to also reject protocol-relative URLs (linear parser, zero unsafe-regex findings) and `mailto:` / `tel:` schemes absent from the English source string; added assertions in `tests/phase4Upgrades.test.ts`. Verified `src/i18n/locales/en.json` contains zero URLs/HTML tags.
- **1.2 `.user-feedback.json` & Privacy (`src/server/routes/feedback.ts`, `supabase/migrations/003_user_feedback_rls.sql`, `src/components/PrivacyPolicyView.tsx`, `tests/phase2FeedbackAndPrivacy.test.ts`):**
  - **COMPLETE:** Confirmed `.user-feedback.json*` is absent from repo root (`ls -la .user-feedback.json*` → not found) and ignored in `.gitignore:22` and `.dockerignore:10`. Every feedback test uses a temp `USER_FEEDBACK_PATH` cleaned up in `finally`. Supabase persistence (`public.user_feedback`) uses idempotent RLS migration (`ENABLE` + `FORCE ROW LEVEL SECURITY`, `service_role`-only, `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`). Privacy policy documents 12-month retention and deletion via `tattva.mitra.vajra.ai.support@gmail.com`.
  - **Live Supabase migration:** `WRITTEN-NOT-RUN` (no Supabase DB credentials in sandbox).
- **Evidence (Phase 1):**
  - `npx tsx --test tests/phase1FeedbackPrivacyProtection.test.ts tests/phase2FeedbackAndPrivacy.test.ts tests/phase4Upgrades.test.ts && npm run typecheck` → **`13 / 13 pass (0 fail)`**, `tsc --noEmit` exit `0`.
  - `compile_applet` → **Build succeeded**.
  - `lint_applet` → **0 new violations** in Phase 1 files; reported **27 pre-existing cross-session violations** outside Phase 1 (`src/db/chromaDiskStorage.ts`: 23, `src/lib/offlineCache.ts`: 2, `tests/thinkingPrivacyAndCancellation.test.ts`: 2).
  - Note for Phase 2: `bun.lock` (`178922B`, regenerated `Dec 27 08:01`) exists on disk; `Dockerfile`, `ops/Dockerfile`, and `ops/app.Dockerfile` (`1379B` each) are present.
- **Timeouts Proof (100% unchanged):**
  - `server.headersTimeout = 15000` (`server.ts:858`)
  - `server.requestTimeout = 1_020_000` (`server.ts:859`)
  - `server.keepAliveTimeout = 65000` (`server.ts:860`)
  - `STREAM_CHUNK_IDLE_TIMEOUT_MS = 180_000` (`server.ts:5665`)
  - `STREAM_CHUNK_IDLE_REASONING_TIMEOUT_MS = 180_000` (`server.ts:5666`)
  - `PER_MODEL_HARD_CAP_MS = 360_000` (`server.ts:5667`)
  - `PER_TIER_BUDGET_MS = 480_000` (`server.ts:5668`)
  - `DEFAULT_CHAT_REQUEST_DEADLINE_MS = 960_000` (`server.ts:5669`)
  - `PROVIDER_CONNECT_TIMEOUT_MS = 90_000` (`server.ts:5670`)
  - `PROVIDER_FIRST_CHUNK_TIMEOUT_MS = 90_000` (`server.ts:5671`)
  - `PROVIDER_FIRST_CHUNK_REASONING_TIMEOUT_MS = 150_000` (`server.ts:5672`)
  - `TRANSLATE_TIMEOUT_MS = 12_000` (`src/server/routes/i18nTranslate.ts:19`)
- **STOPPED AFTER PHASE 1** — awaiting `'continue'` before Phase 2.

