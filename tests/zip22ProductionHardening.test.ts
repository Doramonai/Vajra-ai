/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Production Hardening Master Upgrade Regression Suite
 * Verifies:
 * 1. HybridRuntimeStore L1 consistency on failed external writes & contention-safe increment
 * 2. Idempotency owner-fencing (no resurrection of deleted keys; preserves attempt/createdAt)
 * 3. DevLab oversized file validation & owner-fenced lock release wiring
 * 4. Classroom OAuth fail-closed behavior, expires_in=0 handling, and mandatory Classroom scope
 * 5. Public tools strict input bounds & burst rate limiting preservation
 * 6. Memory CRUD path/null-byte ID rejection
 * 7. Observability secret redaction, cardinality capping, and runtime/circuit Prometheus gauges
 * 8. User provider settings AES-256-GCM IV/tag length validation & 0o600 backup permissions
 * 9. SQL migration trigger/search_path/CHECK & Cloud Run deploy/rollback/CI gate checks
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';

import { HybridRuntimeStore } from '../src/server/state/runtimeStore.ts';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
} from '../src/server/state/idempotency.ts';
import { devlabBuildSchema } from '../src/server/routes/devlab.ts';
import { createClassroomRouter } from '../src/server/routes/classroom.ts';
import { createPublicToolsRouter } from '../src/server/routes/publicTools.ts';
import { createMemoryCrudRouter } from '../src/server/routes/memory.ts';
import {
  captureErrorTelemetry,
  redactSensitiveTelemetryText,
  renderPrometheusMetrics,
  resetObservabilityMetricsForTests,
} from '../src/lib/observability.ts';
import {
  getUserProviderCredentials,
  rotateUserProviderEncryptionKey,
  saveUserProviderCredentials,
  setProviderSettingsRepository,
} from '../src/lib/userProviderSettingsStore.ts';

function withEphemeralServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', async () => {
      try {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          throw new Error('Failed to bind ephemeral test server');
        }
        await fn(`http://127.0.0.1:${addr.port}`);
        resolve();
      } catch (err) {
        reject(err);
      } finally {
        server.close();
      }
    });
  });
}

describe('ZIP22 Production Hardening Regression Suite', () => {
  const origFetch = globalThis.fetch;
  const origSettingsPath = process.env.USER_PROVIDER_SETTINGS_PATH;
  const origEncSecret = process.env.SETTINGS_ENCRYPTION_SECRET;

  afterEach(() => {
    globalThis.fetch = origFetch;
    resetObservabilityMetricsForTests();
    setProviderSettingsRepository(null);
    if (origSettingsPath === undefined) delete process.env.USER_PROVIDER_SETTINGS_PATH;
    else process.env.USER_PROVIDER_SETTINGS_PATH = origSettingsPath;
    if (origEncSecret === undefined) delete process.env.SETTINGS_ENCRYPTION_SECRET;
    else process.env.SETTINGS_ENCRYPTION_SECRET = origEncSecret;
  });

  it('idempotency preserves attempt/createdAt on completion and blocks owner-fenced resurrection', async () => {
    const store = new HybridRuntimeStore({ disableExternal: true });
    const acq = await acquireIdempotencyKey(
      '/api/devlab/build',
      'user-hardening-1',
      'idem-key-0001',
      { prompt: 'hello' },
      60,
      { store }
    );
    assert.equal(acq.action, 'proceed');
    const storageKey = acq.storageKey!;
    const fingerprint = acq.fingerprint!;
    const ownerId = acq.ownerId!;

    const beforeComplete = await store.get<any>(storageKey);
    assert.ok(beforeComplete);
    const createdAt = beforeComplete.createdAt;
    const attempt = beforeComplete.attempt;

    const okComplete = await completeIdempotencyKey(
      storageKey,
      fingerprint,
      200,
      { ok: true },
      60,
      ownerId,
      store
    );
    assert.equal(okComplete, true);

    const afterComplete = await store.get<any>(storageKey);
    assert.equal(afterComplete.status, 'completed');
    assert.equal(afterComplete.createdAt, createdAt);
    assert.equal(afterComplete.attempt, attempt);
    assert.equal(afterComplete.ownerId, ownerId);

    // Deleting the key must prevent an owner-fenced worker from resurrecting it
    await store.delete(storageKey);
    const resurrectedComplete = await completeIdempotencyKey(
      storageKey,
      fingerprint,
      200,
      { ok: true },
      60,
      ownerId,
      store
    );
    assert.equal(resurrectedComplete, false);
    assert.equal(await store.get(storageKey), null);

    const resurrectedFail = await failIdempotencyKey(
      storageKey,
      fingerprint,
      'stale failure',
      60,
      ownerId,
      store
    );
    assert.equal(resurrectedFail, false);
    assert.equal(await store.get(storageKey), null);
  });

  it('runtimeStore reports degraded ephemeral_memory on Supabase write failure and preserves increment counts', async () => {
    const store = new HybridRuntimeStore({ disableExternal: true });
    // Force an active failing Supabase mock on the store to confirm write never claims distributed durability
    const storeRec = store as unknown as Record<string, unknown>;
    storeRec.disableExternal = false;
    storeRec.supabaseClient = {
      from: () => ({
        upsert: async () => ({ error: { message: 'simulated supabase write outage' } }),
      }),
    };
    storeRec.supabaseTable = 'runtime_store';

    const result = await store.setWithStatus('critical-key', { state: 'new' }, 60);
    assert.equal(result.backend, 'memory');
    assert.equal(result.durable, false);
    assert.equal(result.distributed, false);
    assert.equal(result.durability, 'ephemeral_memory');

    // Concurrent increments in pure memory mode must never lose updates
    const memStore = new HybridRuntimeStore({ disableExternal: true });
    const results = await Promise.all(
      Array.from({ length: 10 }, () => memStore.increment('counter:zip22', 60, 1))
    );
    assert.equal(Math.max(...results), 10);
    assert.equal(await memStore.get<number>('counter:zip22'), 10);
  });

  it('devlabBuildSchema rejects oversized existingFiles content and path fields', () => {
    const okParsed = devlabBuildSchema.safeParse({
      prompt: 'Build a counter',
      existingFiles: [{ path: 'src/App.tsx', content: 'export default function App() {}' }],
    });
    assert.equal(okParsed.success, true);

    const oversizedContent = devlabBuildSchema.safeParse({
      prompt: 'Build a counter',
      existingFiles: [{ path: 'src/huge.ts', content: 'x'.repeat(200_001) }],
    });
    assert.equal(oversizedContent.success, false);

    const oversizedPath = devlabBuildSchema.safeParse({
      prompt: 'Build a counter',
      existingFiles: [{ path: 'a'.repeat(301), content: 'ok' }],
    });
    assert.equal(oversizedPath.success, false);

    const devlabSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/routes/devlab.ts'), 'utf8');
    assert.match(devlabSrc, /releaseIdempotencyKey\(\s*(?:keyToRelease|idemStorageKey)\s*,\s*idemOwnerId\s*\)/);
  });

  it('classroom router fails closed (503) on tokeninfo outage and rejects empty scopes or expires_in=0', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/classroom',
      createClassroomRouter({
        burstRateLimitMiddleware: (_req, _res, next) => next(),
        requireAuthMiddleware: (req, _res, next) => {
          (req as unknown as Record<string, unknown>).user = { uid: 'uid-cls-1', email: 'student@example.com' };
          next();
        },
      })
    );

    const mockTokenInfo = (handler: () => Promise<Response>) => {
      globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('oauth2.googleapis.com/tokeninfo')) {
          return handler();
        }
        return origFetch(input, init);
      };
    };

    const prevVerifyFlag = process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO;
    process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO = 'true';
    try {
      await withEphemeralServer(app, async (baseUrl) => {
        // 1. Outage -> 503 fail-closed
        mockTokenInfo(async () => {
          throw new Error('tokeninfo unreachable');
        });
        const rOutage = await origFetch(`${baseUrl}/api/classroom/courses`, {
          headers: { 'x-google-oauth-token': 'tok-outage-11111111' },
        });
        assert.equal(rOutage.status, 503);

        // 2. expires_in: 0 -> rejected (401)
        mockTokenInfo(
          async () =>
            new Response(
              JSON.stringify({
                email: 'student@example.com',
                scope: 'https://www.googleapis.com/auth/classroom.courses.readonly',
                expires_in: '0',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );
        const rExpired = await origFetch(`${baseUrl}/api/classroom/courses`, {
          headers: { 'x-google-oauth-token': 'tok-expired-22222222' },
        });
        assert.equal(rExpired.status, 401);

        // 3. Empty scope -> rejected (403)
        mockTokenInfo(
          async () =>
            new Response(
              JSON.stringify({
                email: 'student@example.com',
                scope: '',
                expires_in: '3600',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );
        const rNoScope = await origFetch(`${baseUrl}/api/classroom/courses`, {
          headers: { 'x-google-oauth-token': 'tok-noscope-33333333' },
        });
        assert.equal(rNoScope.status, 403);
      });
    } finally {
      if (prevVerifyFlag === undefined) delete process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO;
      else process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO = prevVerifyFlag;
    }
  });

  it('publicTools router enforces strict parameter bounds', async () => {
    const app = express();
    app.use(
      createPublicToolsRouter({
        burstRateLimitMiddleware: (_req, _res, next) => next(),
        requireAuthMiddleware: (_req, _res, next) => next(),
      })
    );

    await withEphemeralServer(app, async (baseUrl) => {
      const badLat = await fetch(`${baseUrl}/api/weather?lat=999&lon=10`);
      assert.equal(badLat.status, 400);

      const badLon = await fetch(`${baseUrl}/api/weather/reverse?lat=12&lon=-200`);
      assert.equal(badLon.status, 400);

      const badAmt = await fetch(`${baseUrl}/api/tools/currency?amount=-5&from=USD&to=INR`);
      assert.equal(badAmt.status, 400);

      const badCur = await fetch(`${baseUrl}/api/tools/currency?amount=10&from=USD1&to=INR`);
      assert.equal(badCur.status, 400);
    });
  });

  it('memory router rejects backslash and null-byte IDs on PATCH and DELETE', async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/memory',
      createMemoryCrudRouter({
        burstRateLimitMiddleware: (_req, _res, next) => next(),
        requireAuthMiddleware: (req, _res, next) => {
          (req as unknown as Record<string, unknown>).user = { uid: 'uid-mem-1' };
          next();
        },
        getAuthenticatedUserId: () => 'uid-mem-1',
      })
    );

    await withEphemeralServer(app, async (baseUrl) => {
      const rBackslashPatch = await fetch(`${baseUrl}/api/memory/${encodeURIComponent('foo\\bar')}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'updated' }),
      });
      assert.equal(rBackslashPatch.status, 400);

      const rNullDel = await fetch(`${baseUrl}/api/memory/${encodeURIComponent('foo\0bar')}`, {
        method: 'DELETE',
      });
      assert.equal(rNullDel.status, 400);
    });
  });

  it('observability redacts secrets, caps provider error cardinality, and emits runtime gauges', () => {
    const dirty =
      'Failed Bearer eyJhbGciOiJIUzI1NiJ9.secret with gsk_1234567890abcdef1234 and redis://admin:superpass@cache.internal:6379?token=xyz123';
    const clean = redactSensitiveTelemetryText(dirty);
    assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiJ9.secret'));
    assert.ok(!clean.includes('gsk_1234567890abcdef1234'));
    assert.ok(!clean.includes('superpass'));
    assert.ok(!clean.includes('xyz123'));

    for (let i = 0; i < 80; i++) {
      captureErrorTelemetry(`dynamic-source-${i}`, new Error('boom'));
    }

    const metrics = renderPrometheusMetrics({
      runtime: {
        backend: 'redis',
        durability: 'distributed_redis',
        degraded: false,
        redisConnected: true,
        supabaseHealthy: true,
        openCircuitBreakers: 2,
        eventLoopLagSec: 0.012,
      },
    });
    assert.ok(metrics.includes('omniagent_runtime_store_degraded 0'));
    assert.ok(metrics.includes('omniagent_runtime_store_redis_connected 1'));
    assert.ok(metrics.includes('omniagent_circuit_breakers_open 2'));
    assert.ok(metrics.includes('omniagent_runtime_durability_info{backend="redis",durability="distributed_redis"} 1'));
    assert.ok(metrics.includes('omniagent_event_loop_lag_seconds 0.012'));
    assert.ok(metrics.includes('omniagent_provider_errors_total{source="other"} 16'));
  });

  it('userProviderSettingsStore rejects malformed IV/tag lengths and sets 0o600 on rotation backups', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniagent-zip22-'));
    const settingsPath = path.join(tmpDir, 'settings.json');
    const oldSecret = crypto.randomBytes(24).toString('base64url');
    const newSecret = crypto.randomBytes(24).toString('base64url');

    try {
      process.env.USER_PROVIDER_SETTINGS_PATH = settingsPath;
      process.env.SETTINGS_ENCRYPTION_SECRET = oldSecret;

      saveUserProviderCredentials('uid-sec-test-1', { groqApiKey: 'gsk_valid_test_key_123456' });
      const loaded = getUserProviderCredentials('uid-sec-test-1');
      assert.equal(loaded.groqApiKey, 'gsk_valid_test_key_123456');

      const rotated = rotateUserProviderEncryptionKey({ oldSecret, newSecret });
      assert.equal(rotated.recordsRotated, 1);
      assert.ok(fs.existsSync(rotated.backupPath));
      if (process.platform !== 'win32') {
        const mode = fs.statSync(rotated.backupPath).mode & 0o777;
        assert.equal(mode, 0o600);
      }

      // Corrupt IV length and verify decryption rejects safely (returns empty creds instead of throwing/leaking)
      process.env.SETTINGS_ENCRYPTION_SECRET = newSecret;
      setProviderSettingsRepository(null);
      const rawFile = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      rawFile.records['uid-sec-test-1'].iv = Buffer.from('short').toString('base64');
      fs.writeFileSync(settingsPath, JSON.stringify(rawFile, null, 2), { mode: 0o600 });
      assert.deepEqual(getUserProviderCredentials('uid-sec-test-1'), {});
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('SQL migration, Cloud Run deploy script, and CI workflow enforce hardening invariants', () => {
    const sql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/002_pgvector_hnsw_hybrid.sql'),
      'utf8'
    );
    assert.match(sql, /SET search_path = public, pg_temp/);
    assert.match(sql, /chk_vector_memories_uid_non_empty/);
    assert.match(sql, /embedding_changed\s*:=\s*\(TG_OP = 'INSERT'\)\s*OR\s*\(NEW\.embedding IS DISTINCT FROM OLD\.embedding\)/);
    assert.match(sql, /NEW\.embedding_vec := NULL;/);
    assert.match(sql, /jsonb_array_length\(embedding\)/);
    assert.match(sql, /jsonb_array_length\(NEW\.embedding\)/);
    assert.match(sql, /jsonb_typeof\(NEW\.embedding\) = 'array'/);
    assert.match(sql, /\(NEW\.embedding::text\)::vector\(1024\)/);
    assert.match(sql, /array_length\(NEW\.embedding, 1\)/);

    const deployScript = fs.readFileSync(
      path.resolve(process.cwd(), 'ops/cloudrun-deploy-canary.sh'),
      'utf8'
    );
    assert.ok(deployScript.includes('--update-env-vars='));
    assert.ok(deployScript.includes('--update-secrets='));
    assert.ok(!deployScript.includes('--set-secrets='));
    assert.ok(!deployScript.includes('--set-env-vars='));
    assert.ok(deployScript.includes('--timeout=${CLOUD_RUN_TIMEOUT_SEC}'));
    assert.ok(deployScript.includes('CLOUDFLARE_API_TOKEN'));
    assert.ok(deployScript.includes('OPENROUTER_API_KEY'));
    assert.ok(deployScript.includes('SARVAM_API_KEY'));
    assert.ok(!deployScript.includes('--to-revisions="${PREV_REVISION}=100" || true'));

    const workflow = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/deploy-canary.yml'),
      'utf8'
    );
    assert.ok(workflow.includes('npm run lint'));
    assert.ok(workflow.includes('tests/redTeamSecurity.test.ts'));
    assert.ok(workflow.includes('tests/zip22ProductionHardening.test.ts'));

    const verifyPg = fs.readFileSync(
      path.resolve(process.cwd(), 'scripts/verify-live-pgvector.ts'),
      'utf8'
    );
    assert.ok(verifyPg.includes("match_vector_memories('${vec1024}'::vector, '${userA}'"));
  });
});
