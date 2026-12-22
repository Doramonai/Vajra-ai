# OmniAgent / Tattva AI — Production Runbook & Threat Model

This runbook documents the actual deployed architecture, probes, alert playbooks, rollback procedures, and security boundaries verified in this repository.

## 1. Service Health & Telemetry Endpoints

| Endpoint | Purpose | Auth |
| --- | --- | --- |
| `GET /livez` | Process liveness probe (used by Docker `HEALTHCHECK` & Cloud Run) | Public |
| `GET /healthz` | Runtime health summary | Public |
| `GET /readyz` | Readiness gate (backing store & startup checks) | Public |
| `GET /metrics` | Prometheus metrics (`omniagent_http_requests_total`, `omniagent_circuit_breakers_open`, `omniagent_runtime_store_*`, `omniagent_event_loop_lag_seconds`) | Admin-protected unless `METRICS_PUBLIC=true` |

All HTTP responses include W3C `traceparent` and `x-trace-id` headers for log correlation.

## 2. Incident Playbooks (Mapped to `ops/prometheus-alerts.yml`)

### 2.1 AI Provider Outage (`OmniAgentCircuitBreakersOpen`)
1. Check `GET /api/admin/health` (or provider health dashboard) to separate `missing_key` (`unconfigured`), auth failures (`401`/`403`), quota exhaustion (`429`), and transient `5xx` outages.
2. Verify active circuit breakers (`omniagent_circuit_breakers_open`). Auto-cascade automatically routes around `OPEN` providers; never disable circuit breakers globally.
3. Confirm at least one healthy fallback provider key is bound in Secret Manager (`GEMINI_API_KEY`, `GROQ_API_KEY`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `SARVAM_API_KEY`).

### 2.2 Database / Supabase Outage (`OmniAgentSupabaseUnhealthy`, `OmniAgentRuntimeStoreDegraded`)
1. Inspect `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, network egress, and table availability (`runtime_store` and `supabase/migrations/001_omniagent_core_tables.sql`, `002_pgvector_hnsw_hybrid.sql`).
2. Confirm `/readyz` status and whether multi-instance state fell back to Redis or degraded mode. Do **not** run destructive SQL migrations during an active outage.
3. Verify schema integrity once restored with `npm run verify:live-pgvector -- --require-live` in staging.

### 2.3 Redis Outage (`OmniAgentRedisDisconnected`)
1. Check Redis instance reachability, TLS config, memory eviction, and `REDIS_URL` secret binding.
2. Confirm `RateLimiterManager` reports `fallbackActive: true` (never silent). In `DISTRIBUTED_DEPLOYMENT=true` strict fail-closed mode, expect HTTP 503 until Redis recovers.
3. After recovery, confirm `omniagent_runtime_store_redis_connected == 1` and verify multi-instance failover in staging with `npm run verify:live-redis -- --require-live`.

### 2.4 High Latency (`OmniAgentChatHighP95Latency`, `OmniAgentEventLoopLagHigh`)
1. Compare `/healthz` + `/livez` latency (`npm run test:load`) against `/api/chat` p95 latency to isolate upstream AI stalls from event-loop saturation.
2. Check `omniagent_process_resident_memory_bytes` and active WebSocket/SSE connections for slow consumers or large JSON/upload payloads.
3. Cloud Run timeout defaults to `CLOUD_RUN_TIMEOUT_SEC=540` matching `server.requestTimeout = 540_000`.

### 2.5 Increased Error Rate (`OmniAgentHigh5xxRate`, `OmniAgentHighUnhandledErrorRate`)
1. Correlate failing requests by `traceparent` / `x-trace-id` and `omniagent_provider_errors_total`.
2. If triggered right after a release, execute rollback immediately (Section 3).

### 2.6 Failed Deployment & Canary Rollback
`ops/cloudrun-deploy-canary.sh` deploys with `--tag=canary --no-traffic`, probes `/livez`, `/healthz`, and `/readyz`, shifts `CANARY_PERCENT` (default `10%`), and runs post-traffic probes before exiting or promoting.
Manual immediate rollback to a previous stable revision:
```bash
gcloud run services update-traffic "${CLOUD_RUN_SERVICE:-omniagent}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION:-asia-south1}" \
  --to-revisions="<PREV_STABLE_REVISION>=100"
```

### 2.7 Failed Migration
1. Migrations in `supabase/migrations/` are ordered and non-destructive: `001_omniagent_core_tables.sql`, then `002_pgvector_hnsw_hybrid.sql`.
2. Halt rollout before promoting canary traffic. Fix forward with a new additive migration whenever possible; restore from verified backup only if data integrity is impacted.

### 2.8 Backup & Restore Verification
Run `npm run ops:backup-drill` to validate AES-256-GCM settings decryption + SHA-256 checksum parity + `ChromaClient` snapshot restoration inside an isolated temp directory. Always verify backups against a clean target directory before rotating encryption keys (`SETTINGS_ENCRYPTION_SECRET_PREVIOUS`).

### 2.9 Security Incident
1. Rotate affected secrets using zero-downtime previous-key support (`SETTINGS_ENCRYPTION_SECRET_PREVIOUS`, `ADMIN_API_SECRET_PREVIOUS`) via `npm run ops:rotate-secrets`.
2. Revoke compromised user sessions via Firebase Auth (production enforces `checkRevoked = true`).
3. Review signed SIEM webhook events (`GET /api/admin/siem/events`) and preserve logs without printing raw secrets or PII.

## 3. Threat Model Summary (Implemented Boundaries)

- **Trust Boundaries**: Untrusted browser/mobile clients, external AI providers, MCP tool servers, Google Classroom API, and user-uploaded files cross explicit server validation gates.
- **Identity & Access**: Firebase ID tokens (`checkRevoked = true` in production) for user routes; Socket.IO `io.use` rejects reserved/guest UIDs for privileged namespaces; `ADMIN_API_SECRET` gates admin/SIEM/metrics endpoints; Workspace RBAC checks permissions (`workspace:invite`, `workspace:manage_roles`, `audit:view`, `chat:create`).
- **Known Durability Gap**: `WorkspaceRbacManager` (`src/lib/workspaceRbac.ts`) currently operates in process memory (`durable: false`, `distributed: false`). Wire `exportSnapshot()`/`importSnapshot()` to Postgres/Firestore before enabling multi-instance shared workspaces.
- **Injection & Network Hardening**: Zod input validation, DOMPurify HTML sanitization, magic-byte file verification, strict `http:`/`https:` public-IP SSRF guards (`assertSafePublicUrl`, `safeFetchPublicUrl`), HITL confirmation tokens for high-risk tools, secret redaction in logs/SIEM, and hardened `pythonBridge.ts` subprocess limits (`stdin` EPIPE guard, 512 KB cap, `SIGKILL`).
- **Supply Chain**: `bun.lock` is the authoritative lockfile used by both CI and `Dockerfile` (`bun install --frozen-lockfile`), with `bun audit --audit-level=high` clean across 1,032 packages (0 high/critical).
