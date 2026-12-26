# Changelog

All notable changes to this project are documented here.
Versions follow Semantic Versioning with explicit release-candidate designations until live production infrastructure verification is complete.

## [1.0.0-rc.1] — 2026-12-22

### Production Reliability & Durability Hardening
- **RuntimeStore split-brain fix (`src/server/state/runtimeStore.ts`)**:
  - `deleteIfMatch` now inspects both read and delete errors from Supabase, updates `supabaseChecked` / `supabaseHealthy`, and returns `false` instead of silently deleting local L1 cache when the remote durable backend fails or throws.
  - `compareAndSwap` now consistently sets `supabaseChecked = true` on Supabase writes and lookup failures.
  - `getStats()` no longer reports `supabaseHealthy: true` optimistically before any health probe or successful Supabase operation.
- **Database privilege hardening (`supabase/migrations/002_pgvector_hnsw_hybrid.sql`)**:
  - Revoked default `PUBLIC` (in addition to `anon`) `EXECUTE` privileges on `public.match_vector_memories(...)` and `public.vector_memories_sync_derived()`.
- **Test-override guard parity (`src/lib/supabaseAdmin.ts`)**:
  - Added `isTestEnvironment()` enforcement to `setSupabaseAdminForTests`, `isSupabaseConfigured`, and `getSupabaseAdmin` matching `src/lib/firebase-admin.ts`.
- **Workspace RBAC bounds & persistence transparency (`src/lib/workspaceRbac.ts`)**:
  - Added `MAX_WORKSPACES` capacity bound (1,000), `getPersistenceInfo()` reporting `{ backend: 'memory', durable: false, distributed: false }`, and `exportSnapshot()` / `importSnapshot()` helpers.
- **Cloud Run multi-instance deploy safety (`ops/cloudrun-deploy-canary.sh`)**:
  - Enforces `DISTRIBUTED_DEPLOYMENT=true` when `MAX_INSTANCES > 1`, validates numeric instance bounds, and refuses to deploy multi-instance revisions without `REDIS_URL` or paired `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` secrets.
- **Observability alerts (`ops/prometheus-alerts.yml`)**:
  - Added `OmniAgentSupabaseUnhealthy`, `OmniAgentCircuitBreakersOpen`, and `OmniAgentAgentRunsFailing` rules aligned with emitted metrics in `src/lib/observability.ts`.
- **TypeScript & CI gates (`tsconfig.json`, `package.json`, `.github/workflows/security-ci.yml`, `scripts/validate-deploy-config.ts`)**:
  - Enabled `"noImplicitAny": true` across the main application config.
  - Added zero-secret deployment config validator (`npm run validate:deploy`) and strict script typecheck (`npm run typecheck:strict-scripts`).
  - Added newer regression/eval suites (`thinkingPrivacyAndCancellation`, `v25MasterFix`, `agentArchitectureEval`, `zip24ProductionReliability`) to Security CI.

### Lockfile Authority
- `package-lock.json` + `npm ci` is the single authoritative lockfile and install command across `Dockerfile`, `ops/Dockerfile`, and `.github/workflows/*`; `bun.lock` is retired and excluded via `.gitignore` and `.dockerignore`.

### Not Verified Against Live Production Infrastructure
- Live PostgreSQL/pgvector migration execution, HNSW index latency benchmarks, and RLS isolation queries.
- Live Redis failover, Cloud Run canary rollout/rollback, and external Prometheus alert firing.
