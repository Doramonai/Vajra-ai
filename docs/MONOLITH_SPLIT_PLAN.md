# Monolith Split Plan (GROUP C1)

This document records the measured line counts across `server.ts` and `src/` against the **800-line target** from GROUP C1, the extractions already completed, concrete reasons why the remaining files exceed 800 lines today, and a safe incremental split sequence guarded by characterization tests.

## 1. Original C1 Target Files (Measured)

| File | PDF Baseline | Current Lines | Status vs 800L |
|---|---:|---:|---|
| `src/db/store.ts` | 4,167 | **86** | **DONE** (< 800 lines; modularized into `src/db/*`) |
| `src/lib/liveTools.ts` | 4,541 | **677** | **DONE** (< 800 lines; tool modules under `src/lib/tools/*`) |
| `server.ts` | 26,983 | **22,354** | **PARTIAL** (4,629 lines extracted so far into `src/server/*`) |

## 2. Already-Extracted Server Modules (`src/server/`, 15 files / 9,762 lines)

| Module | Lines | Responsibility |
|---|---:|---|
| `src/server/routes/adminModels.ts` | 1,170 | Admin model registry & catalog endpoints |
| `src/server/routes/adminSecurity.ts` | 112 | Security event & audit admin routes |
| `src/server/routes/chromaAdmin.ts` | 206 | Vector store admin routes |
| `src/server/routes/classroom.ts` | 314 | Google Classroom OAuth-bound proxy |
| `src/server/routes/devlab.ts` | 1,025 | Development Lab project routes |
| `src/server/routes/diagnostics.ts` | 41 | Provider diagnostics route |
| `src/server/routes/memory.ts` | 216 | User memory CRUD routes |
| `src/server/routes/productivityAndPdf.ts` | 1,016 | Productivity & PDF extraction routes |
| `src/server/routes/providerPing.ts` | 1,410 | Per-provider health & ping routes |
| `src/server/routes/publicTools.ts` | 134 | Public tool endpoints |
| `src/server/routes/voiceAndVision.ts` | 1,982 | Voice, STT/TTS, and Vision endpoints |
| `src/server/services/googleCloudStt.ts` | 539 | Google Cloud STT integration service |
| `src/server/state/idempotency.ts` | 391 | Distributed idempotency state |
| `src/server/state/providerHealth.ts` | 75 | Shared provider health helpers |
| `src/server/state/runtimeStore.ts` | 1,131 | Redis / Supabase / in-memory state store |

## 3. Why `server.ts` Remains > 800 Lines (Deferred for Safety)

`server.ts` currently holds the coupled `/api/chat` streaming/non-streaming orchestration pipeline (~5,400 lines), per-provider fallback/continuation handlers (Groq, Gemini, NVIDIA NIM, OpenRouter, Cloudflare Workers AI, Sarvam), the `/live-ws` and `/transcribe-ws` WebSocket handlers, inline auth/body-gate/rate-limit middleware wiring, and startup configuration locks.

Splitting `/api/chat` blindly in one turn risks breaking:
- Universal `Thoughts` tab separation (all 6 providers, zero leaked reasoning).
- Restored v25 timeouts (`480_000` deadline, `540_000` server, `180_000` idle, per-provider connect/first-chunk/total).
- Auto-Cascade ordering (`Sarvam` strictly last, no Gemini fast-skip, NVIDIA healthy-first).
- GROUP A security ordering (header-only auth + rate limit + Arcjet strictly before body parsers).
- Cloudflare Turnstile verification and `ALLOWED_ORIGINS` production boot checks.

### Safe Incremental Split Sequence for `server.ts`
1. **Expand characterization suite** (`tests/groupCQuality.test.ts`, `tests/groupPProviderReliability.test.ts`, `tests/groupASecurityLeftovers.test.ts`, `tests/v25MasterFix.test.ts`).
2. **Extract `src/server/middleware/requestGates.ts`** (header-only Firebase auth, dynamic body limits, CORS/Turnstile wrappers).
3. **Extract `src/server/services/providerAdapters/{gemini,groq,nvidia,openrouter,cloudflare,sarvam}.ts`** one provider at a time, keeping `upstreamGovernor.ts` and `providerCapabilities.ts` invariants green after each step.
4. **Extract `src/server/routes/chat.ts`** once provider adapters are isolated.
5. **Extract `src/server/ws/{liveWs,transcribeWs}.ts`** (Live Voice + Auto-Vision).

## 4. Complete Measured List of Files > 800 Lines (48 Files)

Every file below exceeded 800 lines on the current measurement (`find server.ts src -type f \( -name '*.ts' -o -name '*.tsx' \)`). Each is kept intact intentionally during GROUP C to avoid uncharacterized behavior changes:

### Backend & Server Modules (7 files)
- `server.ts` (22,354) — main Express/WebSocket entrypoint & `/api/chat` orchestrator (see Section 3).
- `src/server/routes/voiceAndVision.ts` (1,982) — split into `stt.ts`, `tts.ts`, `vision.ts` once audio tests expand.
- `src/server/routes/providerPing.ts` (1,410) — split per-provider ping probes into `src/server/services/pings/`.
- `src/server/routes/adminModels.ts` (1,170) — split registry CRUD from diagnostics/ranking handlers.
- `src/server/state/runtimeStore.ts` (1,131) — split Redis, Supabase, and memory adapters into separate files.
- `src/server/routes/devlab.ts` (1,025) — split prompt builders from HTTP route handlers.
- `src/server/routes/productivityAndPdf.ts` (1,016) — split PDF/export workers from route layer.

### Core Libraries & Data Stores (17 files)
- `src/lib/autonomousAgentEngine.ts` (3,311) — target of GROUP D2 DAG extraction.
- `src/db/chromaVectorStore.ts` (3,150) — split indexing, query, and persistence layers.
- `src/lib/litellmRouter.ts` (2,033) — split circuit/scoring logic from routing tables.
- `src/lib/tools/webMarketSearchTools.ts` (1,518) — split web search from market quotes.
- `src/lib/securityShield.ts` (1,433) — split URL/SSRF, CORS, and redaction helpers.
- `src/utils/widgetRuntime.ts` (1,432) — split sandbox HTML template from runtime bridge.
- `src/db/memoryStore.ts` (1,409) — split schema/serialization from retrieval scoring.
- `src/lib/cloudflareGateway.ts` (1,364) — split payload shaping from retry/streaming client.
- `src/lib/models.ts` (1,363) — split static catalog data from selector/alias helpers.
- `src/lib/userProviderSettingsStore.ts` (1,337) — split storage backend from validation/encryption.
- `src/utils/VoiceStreamManager.ts` (1,289) — split audio worklet buffering from WS lifecycle.
- `src/lib/nvidiaGateway.ts` (1,101) — split healthy-first selector from streaming adapter.
- `src/utils/voiceEngine.ts` (1,054) — split TTS queueing from STT recognition.
- `src/lib/tools/geoWeatherTools.ts` (1,028) — split geocoding from weather forecast formatters.
- `src/lib/rateLimiter.ts` (959) — split Redis Lua limiter from in-memory fallback.
- `src/lib/tools/youtubeTools.ts` (930) — split transcript fetcher from search parser.
- `src/db/documentStore.ts` (886) — split chunking from storage queries.
- `src/db/migrationAndHealth.ts` (855) — split health probe from migration steps.
- `src/lib/agentEvaluationFramework.ts` (838) — split rubric scoring from report formatting.
- `src/lib/modelResponseValidator.ts` (807) — split thought-stripper from JSON/code repair helpers.

### UI Components & Context (21 files — scheduled alongside GROUP E)
- `src/components/ChatView.tsx` (3,704)
- `src/components/MitraLiveModal.tsx` (3,250)
- `src/components/SettingsView.tsx` (2,857)
- `src/App.tsx` (2,743)
- `src/components/InChatArtifactWidget.tsx` (2,439)
- `src/components/DevelopmentLab.tsx` (1,932)
- `src/components/ModelBenchmarkDashboard.tsx` (1,641)
- `src/components/SidebarDrawer.tsx` (1,495)
- `src/components/LiveVision.tsx` (1,467)
- `src/components/GoogleTasksManager.tsx` (1,412)
- `src/components/GoogleCalendarManager.tsx` (1,408)
- `src/components/GoogleDocsManager.tsx` (1,287)
- `src/components/GoogleFormsManager.tsx` (1,123)
- `src/components/FoundationalModelStudio.tsx` (1,026)
- `src/components/YouTubeLabModal.tsx` (978)
- `src/components/GoogleGmailManager.tsx` (945)
- `src/context/AuthContext.tsx` (919)
- `src/components/PrivacyPolicyView.tsx` (837)
- `src/components/AuthModal.tsx` (823)
- `src/components/SelfHealingConsole.tsx` (819)
- `src/components/PhoneNotificationDeviceControl.tsx` (819)
