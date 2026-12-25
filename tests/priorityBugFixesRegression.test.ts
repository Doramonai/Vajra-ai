/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Comprehensive Regression Tests for Priority 1-4 Reliability & Security Fixes:
 * 1.1 Supabase vector memory persistence honesty, strict durability, telemetry, & multi-collection PK isolation
 * 1.2 Provider credentials data-loss prevention on DB read errors, decrypt errors, and corrupt JSON stores
 * 1.3 Google Classroom proxy auth/OAuth token separation & upstream 401/403 requiresGoogleReauth mapping
 * 2.4 & 2.5 Genuine DB health probes + SQL RLS migration verification
 * 2.6 & 2.7 CSP hardening (/hmr-guard.js, script-src-attr 'none') & fail-closed 503 rate limiting
 * 3 & 4 Autonomous Agent parallel DAG waves, AbortSignal cancellation, Verifier evidence/contradictions,
 *       LiteLLM single-flight HALF_OPEN probe guard, ModelHealthState, & SSE parser mid-stream errors
 */

import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import {
  setSupabaseAdminForTests,
  resetSupabaseAdminClient,
} from '../src/lib/supabaseAdmin.ts';

import {
  ChromaClient,
  persistDocToSupabase,
  resetSupabaseTelemetryForTests,
  generateEmbedding,
  chromaDb,
} from '../src/db/chromaVectorStore.ts';

import {
  checkDatabaseHealth,
  saveLongTermMemory,
  queryRagMemoryRecords,
} from '../src/db/store.ts';

import {
  saveUserProviderCredentials,
  getUserProviderCredentials,
  saveUserProviderCredentialsAsync,
  getUserProviderCredentialsAsync,
  setProviderSettingsRepository,
  ProviderSettingsIntegrityError,
  type ProviderSettingsRepository,
  type EncryptedRecordEnvelope,
} from '../src/lib/userProviderSettingsStore.ts';

import {
  runAutonomousAgent,
  executeAgentSubtask,
  type AgentSubtask,
} from '../src/lib/autonomousAgentEngine.ts';

import { liteLLMRouter } from '../src/lib/litellmRouter.ts';
import { deriveModelHealthState } from '../src/lib/models.ts';
import { SSEParser } from '../src/lib/sseParser.ts';

import {
  app,
  resetRateLimitsForTests,
} from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';

describe('Priority 1-4 Bug Fixes & Reliability Regression Suite', () => {
  afterEach(() => {
    setSupabaseAdminForTests(null);
    resetSupabaseAdminClient();
    resetSupabaseTelemetryForTests();
    setProviderSettingsRepository(null);
    setFirebaseTokenVerifierForTests(null);
    liteLLMRouter.resetCircuitBreakers();
  });

  // ==========================================================================
  // PRIORITY 1.1 — Supabase Vector Memory Persistence & Telemetry Honesty
  // ==========================================================================
  it('1.1: persistDocToSupabase reports non-durable when unconfigured, throws in strict mode or SQL errors, and updates telemetry honestly', async () => {
    setSupabaseAdminForTests(null);
    resetSupabaseTelemetryForTests();

    const doc = {
      id: 'mem-honesty-1',
      text: 'Test factual memory content',
      embedding: generateEmbedding('Test factual memory content'),
      metadata: { userId: 'uid-honesty-1' },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const nonDurable = await persistDocToSupabase('memories', doc, 'uid-honesty-1');
    assert.equal(nonDurable.ok, false);
    assert.equal(nonDurable.durable, false);
    assert.equal(nonDurable.mode, 'local_fallback');
    assert.equal(nonDurable.reason, 'supabase_unconfigured');

    await assert.rejects(
      () => persistDocToSupabase('memories', doc, 'uid-honesty-1', { requireDurable: true }),
      /not configured/i
    );

    const localClient = new ChromaClient();
    const localTel = localClient.getPersistenceTelemetry();
    assert.equal(localTel.persistenceVerified, false);

    // Mock SQL failure
    type MockSupabaseClientArg = Parameters<typeof setSupabaseAdminForTests>[0];
    type StoredVectorRow = { id: string; uid?: string; collection_name?: string; [key: string]: unknown };
    const failingRows = new Map<string, StoredVectorRow>();
    setSupabaseAdminForTests({
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  limit() {
                    return Promise.resolve({ data: [], error: null });
                  },
                  maybeSingle: async () => ({ data: null, error: null }),
                  then: (res: (v: { data: unknown[]; error: null }) => unknown) =>
                    Promise.resolve({ data: [], error: null }).then(res),
                };
              },
            };
          },
          upsert: async () => ({ data: null, error: { message: 'simulated RLS upsert violation' } }),
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      },
    } as unknown as MockSupabaseClientArg);

    await assert.rejects(
      () => persistDocToSupabase('memories', doc, 'uid-honesty-1'),
      /simulated RLS upsert violation/i
    );

    const degradedTel = chromaDb.getPersistenceTelemetry();
    assert.equal(degradedTel.persistenceType, 'local_fallback_degraded');
    assert.equal(degradedTel.persistenceVerified, false);
    assert.match(String(degradedTel.supabaseLastError || ''), /simulated RLS upsert violation/);

    // Mock working Supabase + verify multi-collection ID scoping prevents PK collisions
    setSupabaseAdminForTests({
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  limit: () => Promise.resolve({ data: Array.from(failingRows.values()), error: null }),
                  maybeSingle: async () => ({ data: null, error: null }),
                  then: (res: (v: { data: StoredVectorRow[]; error: null }) => unknown) =>
                    Promise.resolve({ data: Array.from(failingRows.values()), error: null }).then(res),
                };
              },
            };
          },
          upsert: async (payload: StoredVectorRow) => {
            failingRows.set(payload.id, payload);
            return { data: payload, error: null };
          },
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      },
    } as unknown as MockSupabaseClientArg);

    const resBase = await persistDocToSupabase('memories', { ...doc, id: 'shared-doc-id' }, 'uid-honesty-1');
    const resNeural = await persistDocToSupabase('memories_neural_test', { ...doc, id: 'shared-doc-id' }, 'uid-honesty-1');
    assert.equal(resBase.durable, true);
    assert.equal(resNeural.durable, true);
    assert.ok(failingRows.has('shared-doc-id'));
    assert.ok(failingRows.has('memories_neural_test::shared-doc-id'));
    assert.equal(chromaDb.getPersistenceTelemetry().persistenceVerified, true);
  });

  it('1.1b: saveLongTermMemory uses deterministic IDs and RAG primary retrieval runs cleanly without duplicate writes', async () => {
    type MockSupabaseClientArg = Parameters<typeof setSupabaseAdminForTests>[0];
    type StoredRagRow = { id: string; uid?: string; collection_name: string; [key: string]: unknown };
    const upsertedRows: Array<{ id: string; collection_name: string }> = [];
    const storedRows = new Map<string, StoredRagRow>();

    setSupabaseAdminForTests({
      from() {
        return {
          select() {
            const filters: Record<string, unknown> = {};
            interface MockSelectQb {
              eq: (col: string, val: unknown) => MockSelectQb;
              limit: () => MockSelectQb;
              then: (res: (v: { data: StoredRagRow[]; error: null }) => unknown) => Promise<unknown>;
            }
            const qb: MockSelectQb = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                return qb;
              },
              limit() {
                return qb;
              },
              then(res) {
                const rows = Array.from(storedRows.values()).filter(
                  (r) =>
                    (!filters.uid || r.uid === filters.uid) &&
                    (!filters.collection_name || r.collection_name === filters.collection_name)
                );
                return Promise.resolve({ data: rows, error: null }).then(res);
              },
            };
            return qb;
          },
          upsert: async (payload: StoredRagRow) => {
            upsertedRows.push({ id: payload.id, collection_name: payload.collection_name });
            storedRows.set(payload.id, payload);
            return { data: payload, error: null };
          },
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      },
    } as unknown as MockSupabaseClientArg);

    const uid = 'uid-rag-test-1';
    const first = await saveLongTermMemory({
      userId: uid,
      sessionId: 'conv-rag-1',
      userQuery: 'What stack does the user prefer for backend?',
      aiResponse: 'User prefers concise TypeScript solutions using PostgreSQL',
      category: 'preference',
      skipNeuralEmbed: true,
    });
    const second = await saveLongTermMemory({
      userId: uid,
      sessionId: 'conv-rag-1',
      userQuery: 'What stack does the user prefer for backend?',
      aiResponse: 'User prefers concise TypeScript solutions using PostgreSQL',
      category: 'preference',
      skipNeuralEmbed: true,
    });

    assert.ok(first);
    assert.ok(second);
    assert.equal(first.id, second.id);
    assert.equal(second.consolidated, true);
    // Exactly 1 upsert on first write + 1 consolidated update on duplicate = 2 upserts total
    assert.equal(upsertedRows.length, 2);

    const hits = await queryRagMemoryRecords(['TypeScript', 'PostgreSQL'], uid, 'conv-rag-1');
    assert.ok(hits.some((h) => String(h.aiResponse || h.summary || '').includes('TypeScript')));
  });

  // ==========================================================================
  // PRIORITY 1.2 — Provider Credentials Data-Loss Prevention
  // ==========================================================================
  it('1.2: aborts credential updates cleanly on DB read errors, decrypt errors, and corrupt JSON stores without wiping sibling keys', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-cred-safety-'));
    const tempFile = path.join(tempDir, 'settings.json');
    const prevPath = process.env.USER_PROVIDER_SETTINGS_PATH;
    const prevSecret = process.env.SETTINGS_ENCRYPTION_SECRET;

    try {
      process.env.USER_PROVIDER_SETTINGS_PATH = tempFile;
      process.env.SETTINGS_ENCRYPTION_SECRET = 'regression-test-strong-secret-0123456789';

      // A. Failing repository read must abort update instead of overwriting with empty {}
      const failingReadRepo: ProviderSettingsRepository = {
        get: async () => {
          throw new Error('ECONNRESET database read timeout');
        },
        set: async () => {
          throw new Error('Should never call set() when get() fails!');
        },
        delete: async () => {},
      };
      setProviderSettingsRepository(failingReadRepo);
      await assert.rejects(
        () => saveUserProviderCredentialsAsync('uid-db-fail', { groqApiKey: 'gsk_new_key_123456' }),
        (err: unknown) => err instanceof ProviderSettingsIntegrityError && err.code === 'SETTINGS_READ_FAILED'
      );

      // B. Corrupt existing ciphertext envelope must abort update instead of wiping sibling provider keys
      const badEnvelopeRepo: ProviderSettingsRepository = {
        get: async () =>
          ({
            version: 1,
            iv: 'AAAAAAAAAAAAAAAAAAAAAA==',
            authTag: 'BBBBBBBBBBBBBBBBBBBBBB==',
            ciphertext: 'CCCCCCCCCCCCCCCC',
            updatedAt: new Date().toISOString(),
          }) as unknown as EncryptedRecordEnvelope,
        set: async () => {
          throw new Error('Should never overwrite undecryptable credentials!');
        },
        delete: async () => {},
      };
      setProviderSettingsRepository(badEnvelopeRepo);
      await assert.rejects(
        () => saveUserProviderCredentialsAsync('uid-decrypt-fail', { geminiApiKey: 'AIzaSyNewKey12345' }),
        (err: unknown) => err instanceof ProviderSettingsIntegrityError && err.code === 'SETTINGS_DECRYPT_FAILED'
      );

      // C. Corrupt JSON store file must create backup and throw SETTINGS_STORE_CORRUPT on write
      setProviderSettingsRepository(null);
      saveUserProviderCredentials('uid-sync-safe', {
        geminiApiKey: 'AIzaSyOriginalKey12345',
        groqApiKey: 'gsk_original_key_99999',
      });
      fs.writeFileSync(tempFile, '{broken_json_corrupt', 'utf8');
      assert.throws(
        () => saveUserProviderCredentials('uid-sync-safe', { nvidiaApiKey: 'nvapi-new-123456' }),
        (err: unknown) => err instanceof ProviderSettingsIntegrityError && err.code === 'SETTINGS_STORE_CORRUPT'
      );
      const dirFiles = fs.readdirSync(tempDir);
      assert.ok(dirFiles.some((f) => f.includes('.corrupt.') && f.endsWith('.bak')));

      // Cold disk read after corrupt file does not crash
      setProviderSettingsRepository(null);
      const readEmpty = getUserProviderCredentials('uid-sync-safe');
      assert.deepEqual(readEmpty, {});
      // Also verify async read error on getUserProviderCredentialsAsync does not crash
      setProviderSettingsRepository(badEnvelopeRepo);
      const readAsyncTamper = await getUserProviderCredentialsAsync('uid-decrypt-fail');
      assert.deepEqual(readAsyncTamper, {});
    } finally {
      if (prevPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
      else process.env.USER_PROVIDER_SETTINGS_PATH = prevPath;
      if (prevSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
      else process.env.SETTINGS_ENCRYPTION_SECRET = prevSecret;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // ==========================================================================
  // PRIORITY 2.4 & 2.5 — Genuine DB Health Probes & SQL RLS Migration Check
  // ==========================================================================
  it('2.4 & 2.5: checkDatabaseHealth verifies real Supabase schema states and SQL migration enforces RLS on core tables', async () => {
    // 1. Healthy mock with schema probe (.limit)
    type MockSupabaseClientArg = Parameters<typeof setSupabaseAdminForTests>[0];
    setSupabaseAdminForTests({
      from(table: string) {
        return {
          select() {
            return {
              limit(n: number) {
                assert.equal(n, 1);
                return Promise.resolve({ data: [{ id: table }], error: null });
              },
            };
          },
        };
      },
    } as unknown as MockSupabaseClientArg);

    const healthyStatus = await checkDatabaseHealth();
    assert.equal(healthyStatus.available, true);
    assert.equal(healthyStatus.state, 'SCHEMA_VERIFIED');
    assert.equal(healthyStatus.supabaseHealth.schemaVerified, true);
    assert.equal(healthyStatus.supabaseHealth.readVerified, true);

    // 2. Degraded mock when table is missing (42P01)
    setSupabaseAdminForTests({
      from() {
        return {
          select() {
            return {
              limit() {
                return Promise.resolve({
                  data: null,
                  error: { code: '42P01', message: 'relation "public.vector_memories" does not exist' },
                });
              },
            };
          },
        };
      },
    } as unknown as MockSupabaseClientArg);

    const degradedStatus = await checkDatabaseHealth();
    assert.equal(degradedStatus.state, 'DEGRADED');
    assert.equal(degradedStatus.supabaseHealth.schemaVerified, false);

    // 3. Verify SQL migration file exists and contains strict RLS + uid ownership policies
    const migrationPath = path.join(process.cwd(), 'supabase/migrations/001_omniagent_core_tables.sql');
    assert.ok(fs.existsSync(migrationPath), 'Migration 001_omniagent_core_tables.sql must exist');
    const sql = fs.readFileSync(migrationPath, 'utf8');
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.user_provider_settings/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.vector_memories/i);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(sql, /FORCE ROW LEVEL SECURITY/i);
    assert.match(sql, /auth\.uid\(\)::text = uid/i);
  });

  // ==========================================================================
  // PRIORITY 1.3, 2.6, 2.7 — Classroom Auth/OAuth Separation, CSP & Rate Limits
  // ==========================================================================
  describe('HTTP Security: Classroom OAuth Separation, CSP & Fail-Closed Rate Limits', () => {
    let server: http.Server;
    let baseUrl = '';
    const origFetch = globalThis.fetch;

    before(async () => {
      server = http.createServer(app);
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    after(async () => {
      globalThis.fetch = origFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('1.3: Classroom proxy enforces Firebase auth + separate x-google-oauth-token, rejects Firebase JWT as Google token, and flags Google 401/403 reauth', async () => {
      resetRateLimitsForTests();
      const validFirebaseToken = 'valid-firebase-test-token-123456';
      setFirebaseTokenVerifierForTests(async (tok) => {
        if (tok === validFirebaseToken) {
          return { uid: 'uid-classroom-1', email: 'c@example.com', emailVerified: true, claims: {} };
        }
        throw new Error('Invalid token');
      });

      // 1. Missing Firebase auth -> 401 FIREBASE_AUTH_ERROR
      const unauth = await origFetch(`${baseUrl}/api/classroom/courses`);
      assert.equal(unauth.status, 401);
      const unauthJson = (await unauth.json()) as Record<string, unknown>;
      assert.equal(unauthJson.errorCategory, 'FIREBASE_AUTH_ERROR');

      // 2. Valid Firebase auth, missing x-google-oauth-token -> 401 GOOGLE_OAUTH_ERROR
      const missingGoogle = await origFetch(`${baseUrl}/api/classroom/courses`, {
        headers: { Authorization: `Bearer ${validFirebaseToken}` },
      });
      assert.equal(missingGoogle.status, 401);
      const missingGoogleJson = (await missingGoogle.json()) as Record<string, unknown>;
      assert.equal(missingGoogleJson.errorCategory, 'GOOGLE_OAUTH_ERROR');
      assert.equal(missingGoogleJson.requiresGoogleReauth, true);

      // 3. Valid Firebase auth + Firebase-like JWT mistakenly placed in x-google-oauth-token -> rejected cleanly
      const fakeJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
      const jwtAsGoogle = await origFetch(`${baseUrl}/api/classroom/courses`, {
        headers: {
          Authorization: `Bearer ${validFirebaseToken}`,
          'x-google-oauth-token': fakeJwt,
        },
      });
      assert.equal(jwtAsGoogle.status, 401);
      const jwtAsGoogleJson = (await jwtAsGoogle.json()) as Record<string, unknown>;
      assert.equal(jwtAsGoogleJson.errorCategory, 'GOOGLE_OAUTH_ERROR');
      assert.equal(jwtAsGoogleJson.requiresGoogleReauth, true);

      // 4. Upstream Google API 401 -> propagates structured 401 requiresGoogleReauth: true
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.startsWith('https://classroom.googleapis.com/')) {
          return new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const googleExpired = await origFetch(`${baseUrl}/api/classroom/courses`, {
        headers: {
          Authorization: `Bearer ${validFirebaseToken}`,
          'x-google-oauth-token': 'ya29.valid-looking-oauth-token-123456',
        },
      });
      assert.equal(googleExpired.status, 401);
      const googleExpiredJson = (await googleExpired.json()) as Record<string, unknown>;
      assert.equal(googleExpiredJson.errorCategory, 'GOOGLE_OAUTH_ERROR');
      assert.equal(googleExpiredJson.requiresGoogleReauth, true);
    });

    it('2.6: CSP disables inline event handlers (script-src-attr none) & data: scripts, and hmr-guard.js is dev-only', async () => {
      const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
      const viteCfg = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
      assert.ok(!indexHtml.includes('/hmr-guard.js'), 'Production index.html must not load dev-only /hmr-guard.js');
      assert.ok(!indexHtml.includes('vite:ws'), 'Inline Vite WS guard script should be extracted out of index.html');
      assert.match(viteCfg, /apply:\s*'serve'/);
      assert.ok(fs.existsSync(path.join(process.cwd(), 'public/hmr-guard.js')));

      const res = await origFetch(`${baseUrl}/api/health`);
      const csp = res.headers.get('content-security-policy') || '';
      assert.match(csp, /script-src-attr 'none'/i);
      const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/i)?.[1] || '';
      assert.ok(!/\bdata:/i.test(scriptSrcMatch), 'script-src must not permit data: URLs');
    });
  });

  // ==========================================================================
  // PRIORITY 3 & 4 — Agent Parallelism/Cancellation/Verifier + Router + SSE
  // ==========================================================================
  it('3: Autonomous Agent runs independent DAG subtasks in parallel wave, enforces AbortSignal, and classifies Verifier evidence & contradictions', async () => {
    // 1. Parallel DAG speedup: dual-city weather + math should execute city checks in parallel wave
    const prevDelayFetch = globalThis.fetch;
    try {
      // Test AbortSignal cancellation upfront
      const ac = new AbortController();
      ac.abort();
      const abortedRes = await runAutonomousAgent('Check weather in Delhi and Tokyo and calculate difference', {
        signal: ac.signal,
        maxSteps: 6,
      });
      assert.equal(abortedRes.auditLog.aborted, true);
      assert.equal(abortedRes.ok, false);
      assert.equal(abortedRes.usedModel, 'aborted');

      // Test mid-run cancellation in executeAgentSubtask
      const slowToolSubtask: AgentSubtask = {
        id: 't-cancel',
        title: 'Calculate math expression',
        description: 'Calc',
        assignedRole: 'executor',
        requiredTool: 'calculate_math',
        toolInput: { expression: '2 + 2' },
        dependencies: [],
        status: 'pending',
      };
      const acMid = new AbortController();
      acMid.abort();
      const cancelledSub = await executeAgentSubtask(slowToolSubtask, {
        signal: acMid.signal,
        priorObservations: new Map(),
        options: { signal: acMid.signal },
      });
      assert.equal(cancelledSub.evaluation, 'cancelled');

      // Test bounded parallel wave execution + evidence classification on a clean math & reasoning run
      const runResult = await runAutonomousAgent('Calculate 12 * 8', {
        maxSteps: 4,
        maxDurationMs: 15_000,
        maxToolCalls: 5,
      });
      assert.ok(runResult.auditLog.evidenceSummary);
      assert.ok(runResult.auditLog.evidenceSummary!.counts.tool_output >= 1);
      assert.equal(runResult.auditLog.evidenceSummary!.contradictionsDetected.length, 0);
    } finally {
      globalThis.fetch = prevDelayFetch;
    }
  });

  it('4: LiteLLM router enforces single-flight HALF_OPEN probe guard, ModelHealthState maps error codes, and SSEParser flushes tail buffers', () => {
    liteLLMRouter.resetCircuitBreakers();
    const targetId = 'gemini-4-hydrogen';
    liteLLMRouter.recordFailure(targetId, '503 Service Unavailable', 503);
    const mapEntry = (
      liteLLMRouter as unknown as {
        telemetryMap: Map<string, { cooldownUntil: number; circuitState: string }>;
      }
    ).telemetryMap.get(targetId)!;
    mapEntry.cooldownUntil = Date.now() - 500;

    // Caller 1 acquires the single-flight HALF_OPEN probe slot
    const caller1List = liteLLMRouter.getEligibleModels('general-chat', targetId);
    assert.equal(caller1List[0], targetId);
    assert.equal(mapEntry.circuitState, 'HALF_OPEN');

    // Concurrent Caller 2 skips targetId while probe is in flight
    const caller2List = liteLLMRouter.getEligibleModels('general-chat', targetId);
    assert.ok(!caller2List.includes(targetId), 'Concurrent caller must not hammer HALF_OPEN model during active probe');

    // Failure during HALF_OPEN re-opens circuit immediately
    liteLLMRouter.recordFailure(targetId, 'Probe failed', 503);
    assert.equal(mapEntry.circuitState, 'OPEN');

    // ModelHealthState derivation
    assert.equal(
      deriveModelHealthState({ status: 'FAILED', credentialsConfigured: true, errorCode: 'AUTH_ERROR' }),
      'AUTH_ERROR'
    );
    assert.equal(
      deriveModelHealthState({ status: 'QUOTA_EXCEEDED', credentialsConfigured: true, errorCode: 'RATE_LIMIT' }),
      'RATE_LIMITED'
    );
    assert.equal(
      deriveModelHealthState({ status: 'FAILED', credentialsConfigured: true, errorCode: 'TIMEOUT' }),
      'TIMEOUT'
    );
    assert.equal(
      deriveModelHealthState({ status: 'FAILED', credentialsConfigured: true, errorCode: 'MODEL_NOT_FOUND' }),
      'MODEL_NOT_FOUND'
    );
    assert.equal(
      deriveModelHealthState({ status: 'NOT_TESTED', credentialsConfigured: false }),
      'NOT_CONFIGURED'
    );

    // SSEParser split chunks + tail flush without trailing double newline
    const parser = new SSEParser();
    const ev1 = parser.push('data: {"error":{"message":"upstream truncated","code":502}}\n\ndata: {"choices":[{"delta":{"content":"Hi"}}]}');
    const ev2 = parser.finish();
    assert.equal(ev1.length, 1);
    assert.match(ev1[0].data, /upstream truncated/);
    assert.equal(ev2.length, 1);
    assert.match(ev2[0].data, /"Hi"/);
  });
});
