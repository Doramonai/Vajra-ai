/**
 * Regression suite for Turn 5 Deep Autonomous Bug Hunter (OmniAgent ZIP24)
 * Covers real root-cause fixes across rateLimiter, circuitBreaker, apiHealthManager,
 * publicTools, classroom proxy, devlab idempotency, pythonBridge/liveTools guards,
 * and server.ts image idempotency owner propagation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

import {
  RateLimiterManager,
  consumeFeatureBucketAndBudget,
  resetFeatureBudgetsAndIdempotencyForTests,
} from '../src/lib/rateLimiter.ts';
import { ProviderCircuitBreaker } from '../src/lib/circuitBreaker.ts';
import { apiHealthManager } from '../src/lib/apiHealthManager.ts';
import { createPublicToolsRouter } from '../src/server/routes/publicTools.ts';
import { createClassroomRouter } from '../src/server/routes/classroom.ts';

const ROOT = process.cwd();

async function withTestApp(router: express.Router, mountPath: string, fn: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use(mountPath, router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('Bug Hunter 1: RateLimiterManager reports fallbackActive=true on invalid/placeholder REDIS_URL', async () => {
  const mgr = new RateLimiterManager({
    redisUrl: 'redis://user:pass@example.com:6379',
    namespace: 'bug-hunter-test',
  });
  try {
    const res = await mgr.consume('burst', 'rl-key-1');
    assert.equal(res.allowed, true);
    assert.equal(res.backend, 'memory');
    assert.equal(res.fallbackActive, true, 'Invalid/placeholder REDIS_URL must report fallbackActive=true');
  } finally {
    await mgr.shutdown();
  }
});

test('Bug Hunter 2: consumeFeatureBucketAndBudget evicts cleanly at cap without wiping active user rate limits', () => {
  resetFeatureBudgetsAndIdempotencyForTests();
  try {
    // Exhaust user-hot limit (customPerMinLimit=1) so a second request must stay 429
    const first = consumeFeatureBucketAndBudget({
      userId: 'user-hot',
      workspaceId: 'ws-hot',
      feature: 'chat',
      customPerMinLimit: 1,
    });
    assert.equal(first.allowed, true);

    // Flood beyond MAX_TRACKER_ENTRIES (5000) with distinct users — user-hot is oldest and may be FIFO-evicted,
    // so place a recent exhausted user near the tail and verify it is NOT wiped when the map hits capacity.
    for (let i = 0; i < 4990; i++) {
      consumeFeatureBucketAndBudget({
        userId: `flood-${i}`,
        workspaceId: 'ws-flood',
        feature: 'chat',
        customPerMinLimit: 5,
      });
    }

    const recentExhausted = consumeFeatureBucketAndBudget({
      userId: 'user-recent-capped',
      workspaceId: 'ws-recent',
      feature: 'chat',
      customPerMinLimit: 1,
    });
    assert.equal(recentExhausted.allowed, true);

    // Push past 5000 entries to trigger eviction
    for (let i = 4990; i < 5020; i++) {
      consumeFeatureBucketAndBudget({
        userId: `flood-${i}`,
        workspaceId: 'ws-flood',
        feature: 'chat',
        customPerMinLimit: 5,
      });
    }

    const stillBlocked = consumeFeatureBucketAndBudget({
      userId: 'user-recent-capped',
      workspaceId: 'ws-recent',
      feature: 'chat',
      customPerMinLimit: 1,
    });
    assert.equal(stillBlocked.allowed, false, 'Recent active user rate limit must NOT be wiped by tracker cap');
    assert.equal(stillBlocked.statusCode, 429);
  } finally {
    resetFeatureBudgetsAndIdempotencyForTests();
  }
});

test('Bug Hunter 3: ProviderCircuitBreaker enforces MAX_CIRCUIT_ENTRIES=500 and keeps OPEN breakers when CLOSED entries exist', () => {
  const cb = new ProviderCircuitBreaker({ failureThreshold: 1, cooldownMs: 60_000 });
  const now = Date.now();
  cb.recordFailure('nvidia::broken-model', 503, new Error('503 unavailable'), now);
  assert.equal(cb.getSnapshot('nvidia::broken-model', now).state, 'OPEN');

  // Create 510 healthy CLOSED entries; eviction must remove CLOSED entries and preserve the OPEN breaker
  for (let i = 0; i < 510; i++) {
    cb.canAttempt(`closed-provider::m-${i}`, now);
  }

  assert.equal(cb.getAllSnapshots(now).length <= 500, true, 'Circuit map must remain bounded at <= 500 entries');
  assert.equal(
    cb.getSnapshot('nvidia::broken-model', now).state,
    'OPEN',
    'Active OPEN breaker must not be evicted while CLOSED entries exist'
  );
  cb.reset();
});

test('Bug Hunter 4: apiHealthManager initializes keyed providers as unconfigured and keeps open_meteo connected', () => {
  const snapshot = apiHealthManager.getSnapshot();
  const byId = new Map(snapshot.providers.map((p) => [p.provider, p]));

  for (const keyed of ['gemini', 'groq', 'nvidia', 'cloudflare', 'openrouter', 'sarvam', 'tavily'] as const) {
    const p = byId.get(keyed);
    assert.ok(p, `Expected provider ${keyed} to exist`);
    if (p.authStatus === 'missing_key') {
      assert.equal(p.connectivity, 'unconfigured', `${keyed} with missing_key must be unconfigured`);
    }
  }
  const openMeteo = byId.get('open_meteo');
  assert.ok(openMeteo);
  assert.equal(openMeteo.authStatus, 'public_no_key');
  assert.equal(openMeteo.connectivity, 'connected');

  // resetProvider must NOT falsely flip a missing_key provider to connected
  const tavily = byId.get('tavily');
  if (tavily && tavily.authStatus === 'missing_key') {
    apiHealthManager.resetProvider('tavily');
    const after = apiHealthManager.getSnapshot().providers.find((p) => p.provider === 'tavily');
    assert.equal(after?.connectivity, 'unconfigured');
  }
});

test('Bug Hunter 5: /api/tools/search rejects empty or non-string ?q with HTTP 400', async () => {
  const noop: express.RequestHandler = (_req, _res, next) => next();
  const router = createPublicToolsRouter({
    burstRateLimitMiddleware: noop,
    requireAuthMiddleware: noop,
  });
  await withTestApp(router, '/', async (baseUrl) => {
    for (const qs of ['', '?q=', '?q=%20%20%20', '?q=a&q=b']) {
      const resp = await fetch(`${baseUrl}/api/tools/search${qs}`);
      assert.equal(resp.status, 400, `Expected 400 for query "${qs}", got ${resp.status}`);
      const body = (await resp.json()) as { ok?: boolean };
      assert.equal(body.ok, false);
    }
  });
});

test('Bug Hunter 6: Classroom proxy returns HTTP 502 JSON on HTML or malformed 200 upstream responses', async () => {
  const noop: express.RequestHandler = (_req, _res, next) => next();
  const origVerify = process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO;
  const origFetch = globalThis.fetch;
  process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO = 'false';

  const router = createClassroomRouter({
    burstRateLimitMiddleware: noop,
    requireAuthMiddleware: noop,
  });

  try {
    await withTestApp(router, '/api/classroom', async (baseUrl) => {
      // 1. HTML 200 response
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).startsWith('https://classroom.googleapis.com/')) {
          return new Response('<html><body>Bad Gateway</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
        return origFetch(url, init);
      }) as typeof fetch;

      const htmlResp = await origFetch(`${baseUrl}/api/classroom/courses`, {
        headers: { 'x-google-oauth-token': 'ya29.test-token-html' },
      });
      assert.equal(htmlResp.status, 502);
      const htmlJson = (await htmlResp.json()) as { ok?: boolean; errorCategory?: string };
      assert.equal(htmlJson.ok, false);
      assert.equal(htmlJson.errorCategory, 'CLASSROOM_API_ERROR');

      // 2. Malformed JSON 200 response
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).startsWith('https://classroom.googleapis.com/')) {
          return new Response('{not valid json', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return origFetch(url, init);
      }) as typeof fetch;

      const badJsonResp = await origFetch(`${baseUrl}/api/classroom/courses`, {
        headers: { 'x-google-oauth-token': 'ya29.test-token-badjson' },
      });
      assert.equal(badJsonResp.status, 502);
      const badJsonBody = (await badJsonResp.json()) as { ok?: boolean };
      assert.equal(badJsonBody.ok, false);
    });
  } finally {
    globalThis.fetch = origFetch;
    if (origVerify === undefined) delete process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO;
    else process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO = origVerify;
  }
});

test('Bug Hunter 7: devlab, server, pythonBridge, and liveTools retain critical safety & idempotency invariants', () => {
  const devlabSrc = fs.readFileSync(path.join(ROOT, 'src/server/routes/devlab.ts'), 'utf8');
  assert.equal(/if\s*\(res\.statusCode\s*>=\s*200\s*&&\s*res\.statusCode\s*<\s*300\)\s*\{\s*void\s+completeIdempotencyKey/.test(devlabSrc), true, 'devlab must only cache 2xx idempotent responses');
  assert.equal(/const keyToRelease = idemStorageKey;\s*idemStorageKey = undefined;\s*await releaseIdempotencyKey/.test(devlabSrc), true, 'devlab must clear idemStorageKey before 503 release');
  assert.equal(/const keyToFail = idemStorageKey;\s*idemStorageKey = undefined;\s*if \(keyToFail && idemFingerprint\)/.test(devlabSrc), true, 'devlab must clear idemStorageKey before 500 fail');

  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.equal(/imgIdemOwnerId\s*=\s*idem\.ownerId/.test(serverSrc), true, 'server.ts must capture imgIdemOwnerId');
  assert.equal(/completeRtIdempotencyKey\(imgIdemKey,\s*imgIdemFingerprint,\s*res\.statusCode,\s*payload,\s*undefined,\s*imgIdemOwnerId\)/.test(serverSrc), true, 'server.ts must pass imgIdemOwnerId to completeRtIdempotencyKey');
  assert.equal(/releaseRtIdempotencyKey\(imgIdemKey,\s*imgIdemOwnerId\)/.test(serverSrc), true, 'server.ts must pass imgIdemOwnerId to releaseRtIdempotencyKey');
  assert.equal(/import\s*\{[^}]*\bacquireIdempotencyKey\b[^}]*\}\s*from\s*'\.\/src\/lib\/rateLimiter\.ts'/.test(serverSrc), false, 'server.ts must not retain dead rateLimiter idempotency imports');

  const pySrc = fs.readFileSync(path.join(ROOT, 'src/lib/pythonBridge.ts'), 'utf8');
  assert.equal(/typeof spawn !== 'function'/.test(pySrc), true, 'pythonBridge must guard missing spawn');
  assert.equal(/stdin\.on\('error'/.test(pySrc), true, 'pythonBridge must guard stdin EPIPE errors');
  assert.equal(/MAX_PYTHON_BUFFER_CHARS/.test(pySrc), true, 'pythonBridge must enforce stdout/stderr buffer cap');
  assert.equal(/SIGKILL/.test(pySrc), true, 'pythonBridge must kill runaway child processes');

  const liveToolsSrc = fs.readFileSync(path.join(ROOT, 'src/lib/liveTools.ts'), 'utf8');
  assert.equal(/runPythonGroundingPayload/.test(liveToolsSrc), true, 'liveTools must delegate Python execution to shared pythonBridge helper');
  assert.equal(/function invokePythonGrounding/.test(liveToolsSrc), false, 'liveTools must not duplicate invokePythonGrounding');
});
