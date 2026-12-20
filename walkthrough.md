# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Instance Approval Replay | `src/lib/toolSecurity.ts` & `server.ts` | 457 / 22183 | Single-use HMAC tool confirmation tokens tracked consumed nonces only in an in-memory `Map`, allowing replay against a second server instance. | High | Fixed | Added `verifyToolConfirmationTokenDistributed` backed by atomic `runtimeStore.setIfNotExists` (Redis `SET NX` / Supabase unique PK) and wired it into `/api/agent/autonomous`. |
| Duplicate Execution Race Condition | `src/server/state/idempotency.ts` | 55 | Non-atomic `get()` followed by `set()` allowed simultaneous duplicate requests to start multiple builds or agent executions. | High | Fixed | Replaced with atomic `setIfNotExists` reservation, owner-token fencing, lease heartbeats, explicit `running`/`completed`/`failed`/`expired` states, and safe crash recovery. |
| Broken Supabase Fallback & Misleading Durability | `src/server/state/runtimeStore.ts` | 160 | Configuring `REDIS_URL` skipped initializing the Supabase fallback completely, dropping straight to volatile process memory during Redis outages. | High | Fixed | Always initialize Supabase secondary storage when configured, add throttled Redis recovery probes, and report explicit durability (`distributed_redis`, `distributed_supabase`, `ephemeral_memory`). |
| Unverified Lockfile & Rollback-Free Canary | `.github/workflows/security-ci.yml`, `.github/workflows/deploy-canary.yml`, `ops/cloudrun-deploy-canary.sh`, `Dockerfile` | 26 / 29 / 11 / 6 | CI masked lockfile failures with `npm install --legacy-peer-deps`, canary deploy ran `npm ci` without `package-lock.json`, and canary rollout lacked retries and rollback. | Medium | Fixed | Enforced strict `bun install --frozen-lockfile`, Node `>=22.18.0`, bounded health probe retries, gated promotion, and automatic revision rollback on failure. |
| Runtime Store Table Access | `supabase/migrations/001_omniagent_core_tables.sql` | 41 | Added `public.runtime_store` backing table for distributed fallback and idempotency keys. | Medium | Fixed | Enabled `FORCE ROW LEVEL SECURITY`, restricted policy to `service_role`, and revoked all access from `anon` and `authenticated`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts` | Gemini API client runs strictly server-side reading `process.env.GEMINI_API_KEY` with `'User-Agent': 'aistudio-build'`. |
| Database Isolation | `supabase/migrations/002_pgvector_hnsw_hybrid.sql` | `vector_memories` enforces `FORCE ROW LEVEL SECURITY` (`auth.uid()::text = uid`), revokes `anon` access, and defines `match_vector_memories` as `SECURITY INVOKER`. |
| Preview Sandboxing | `src/components/InChatArtifactWidget.tsx` | Sandboxed iframe uses content-aware remount keys without `allow-same-origin` so generated code stays isolated from app credentials. |
| Dependency Audit | `package.json` / `bun.lock` | Ran read-only `bun audit --audit-level=high`; 15 transitive advisories remain (`@grpc/grpc-js`, `cross-spawn`, `engine.io`, `websocket-driver`, `ws`) — flagged as follow-up to avoid unverified major version upgrades. |

## PoC Verification

### Cross-Instance Tool Confirmation Token Replay

#### Summary
| Field | Value |
|---|---|
| Issue Type | Single-use approval token replay across multiple instances |
| Impact | High |
| Affected File | `src/lib/toolSecurity.ts:457`, `server.ts:22183` |
| Test Scenario | Issue a valid `sensitive_system_action` token, redeem it on instance A, then submit the exact same token to instance B sharing the same `RuntimeStore`. |

#### How It Was Fixed
Added `verifyToolConfirmationTokenDistributed`, which validates signature, user ID, tool name, arguments hash, and expiration before atomically claiming `tool_confirm_nonce:<nonce>` in `RuntimeStore` via `setIfNotExists`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Signed approval token arrives at `/api/agent/autonomous` on instance A | Signature and claims pass |
| 2 | Reaches `verifyToolConfirmationTokenDistributed` -> `runtimeStore.setIfNotExists` | Nonce atomically inserted (`acquired: true`) |
| 3 | Same token replayed against instance B | `setIfNotExists` hits unique key / `SET NX` (`acquired: false`) |
| 4 | Function returns `{ valid: false, reason: 'Tool confirmation token has already been used (replay blocked).' }` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by automated regression test (`tests/omniagentZip20MasterUpgrade.test.ts`); identical approval tokens cannot be replayed across instances sharing Redis or Supabase.

### Final Verification Snapshot
- **Typecheck (`npm run typecheck`)**: Passed (0 errors) after fixing `/api/benchmark/summary` array lookups and `src/App.tsx` `handleSendMessage` / image-edit error return values.
- **Build & Lint (`compile_applet` / `lint_applet`)**: Production build succeeded and ESLint passed with 0 errors.
- **Canary Script Syntax (`bash -n ops/cloudrun-deploy-canary.sh`)**: Passed.
- **Backup & Restore Drill (`npm run ops:backup-drill`)**: Passed (settings & vector checksums and secret decryption verified).
- **Focused & Master Upgrade Suites**: 72/72 passed earlier plus `tests/masterRepair.test.ts` 8/8 passed with `tsx --test` and 103/104 passed across additional suites (`tests/securityShield.test.ts` had 1 env-sensitive failure expecting `X-Frame-Options: SAMEORIGIN` in a container where preview framing env stays active).
- **Not Executed Live**: Remote Supabase/pgvector migration, live Redis failover, live Gemini API calls, live Cloud Run canary deploy, and Playwright Chromium E2E (`chromium` binary not installed in this container).
- **Open Follow-Up**: 15 transitive high/critical dependency advisories reported by `bun audit --audit-level=high` (`@grpc/grpc-js`, `cross-spawn`, `engine.io`, `websocket-driver`, `ws`).
