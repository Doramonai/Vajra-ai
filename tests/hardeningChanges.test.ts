import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import { createProviderPingRouter } from '../src/server/routes/providerPing.ts';
import {
  buildSynthetic429Response,
  classifyErrorProvenance,
  UpstreamGovernorError,
} from '../src/lib/upstreamGovernor.ts';
import { callCloudflareChatModel } from '../src/lib/cloudflareGateway.ts';
import {
  getFirecrawlTelemetry,
  resetFirecrawlTelemetryForTests,
  scrapeUrlWithFirecrawl,
  searchWithFirecrawl,
} from '../src/server/searchProviders.ts';
import { generate3AngleSearchQueries } from '../server.ts';

function startTempApp(router: express.Router): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use(express.json());
  app.use(router);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test('Change 1: /api/status/keys omits xaiConfigured and keeps exaConfigured/groqConfigured distinct', async () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'src/server/routes/providerPing.ts'), 'utf8');
  assert.ok(!source.includes('xaiConfigured:'), 'providerPing.ts must not expose active xaiConfigured flag');

  const prevExa = process.env.EXA_API_KEY;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevXai = process.env.XAI_API_KEY;
  process.env.EXA_API_KEY = 'exa-test-only-123456';
  process.env.GROQ_API_KEY = 'gsk_test_only_123456789';
  process.env.XAI_API_KEY = 'xai-unused-secret-999';

  const passThrough: express.RequestHandler = (_req, _res, next) => next();
  const router = createProviderPingRouter({
    burstRateLimitMiddleware: passThrough,
    requireAuthMiddleware: passThrough,
    requireAdminMiddleware: passThrough,
    getAuthenticatedUserId: () => 'test-user',
    resolveRequestScopedCredentialsAsync: async () => ({}),
    syncServerHealthManagerAuth: () => undefined,
    isPlaceholderOrEmptyCredential: () => false,
    resolveGeminiApiKey: () => '',
    resolveGroqApiKey: () => process.env.GROQ_API_KEY || '',
    resolveOpenRouterApiKey: () => '',
    getAiClient: () => {
      throw new Error('not needed');
    },
    buildGeminiThinkingConfig: () => undefined,
    buildModelExhaustionScopeKey: () => 'scope-test',
    markModelExhausted: () => undefined,
    clearProviderExhaustionForModels: () => 0,
    calculateCooldown: () => 1000,
    isExhaustedOrUnavailable: () => false,
    extractProviderErrorCode: () => 500,
    raceWithTimeout: async (p) => p,
    sanitizeHeaders: () => ({}),
    addProxyLog: (entry) => ({ id: 'log-1', timestamp: new Date().toISOString(), ...entry }),
    proxyLogBuffer: [],
  });

  const { server, baseUrl } = await startTempApp(router);
  try {
    const res = await fetch(`${baseUrl}/api/status/keys`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.exaConfigured, true);
    assert.equal(body.groqConfigured, true);
    assert.equal('xaiConfigured' in body, false);
  } finally {
    server.close();
    if (prevExa === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = prevExa;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
    if (prevXai === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = prevXai;
  }
});

test('Change 2: Error provenance strictly separates UPSTREAM_GOVERNOR from real PROVIDER HTTP 429', async () => {
  const synthRes = buildSynthetic429Response('model_cooldown', 4200, 'Cooldown active', {
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
  });
  assert.equal(synthRes.headers.get('x-upstream-governor'), 'model_cooldown');
  const synthProv = classifyErrorProvenance({
    response: synthRes,
    httpStatus: 429,
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    retryAfterMs: 4200,
  });
  assert.equal(synthProv.errorSource, 'UPSTREAM_GOVERNOR');
  assert.equal(synthProv.httpStatus, 429);
  assert.equal(synthProv.governorReason, 'model_cooldown');
  assert.equal(synthProv.retryAfterMs, 5000);

  const govErr = new UpstreamGovernorError('rpm_budget', 3000, 'RPM cap reached', {
    provider: 'gemini',
    model: 'gemini-3-flash',
  });
  const errProv = classifyErrorProvenance({
    err: govErr,
    httpStatus: 429,
    provider: 'gemini',
    model: 'gemini-3-flash',
  });
  assert.equal(errProv.errorSource, 'UPSTREAM_GOVERNOR');
  assert.equal(errProv.governorReason, 'rpm_budget');
  assert.equal(errProv.retryAfterMs, 3000);

  const real429Res = new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
  });
  const realProv = classifyErrorProvenance({
    response: real429Res,
    err: 'Rate limit exceeded',
    httpStatus: 429,
    provider: 'openrouter',
    model: 'qwen/qwen3-coder:free',
    retryAfterMs: 12000,
  });
  assert.equal(realProv.errorSource, 'PROVIDER');
  assert.equal(realProv.httpStatus, 429);
  assert.equal(realProv.governorReason, undefined);
  assert.equal(realProv.retryAfterMs, 12000);
});

test('Change 2: callCloudflareChatModel does not retry unchanged 400 payloads or 401/403 errors', async () => {
  const prevFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ errors: [{ code: 401, message: 'Unauthorized' }] }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const authRes = await callCloudflareChatModel(
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      [{ role: 'user', content: 'hi' }],
      { accountId: 'acc_123456', apiToken: 'tok_123456' },
      { pureMinimal: true }
    );
    assert.equal(authRes.status, 401);
    assert.equal(calls, 1, 'HTTP 401 must never retry');

    calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ errors: [{ code: 400, message: 'Bad request' }] }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const badRes = await callCloudflareChatModel(
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      [{ role: 'user', content: 'hi' }],
      { accountId: 'acc_123456', apiToken: 'tok_123456' },
      { pureMinimal: true }
    );
    assert.equal(badRes.status, 400);
    assert.equal(calls, 1, 'Unchanged pureMinimal HTTP 400 must not re-send identical payload');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Change 3: generate3AngleSearchQueries preserves exact Angle 1 and discards invalid/leaked/unrelated angles', async () => {
  const prevFetch = globalThis.fetch;
  const originalQuery = 'नोएडा सेक्टर 76 में सड़क हादसा';

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                queries: [
                  'नोएडा सेक्टर 18 में हादसा', // wrong hallucinated sector number -> discard
                  'Analyze this user query JSON', // leaked prompt instruction -> discard
                  'Москва सड़क दुर्घटना', // unexpected foreign Cyrillic script -> discard
                  'नोएडा सेक्टर 76 हादसा', // valid Hindi core (number 76 matches) -> keep
                  'Noida sector 76 accident', // valid English headline (number 76 matches) -> keep
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  try {
    const validated = await generate3AngleSearchQueries(originalQuery, { groqKey: 'gsk_test_fake_123456' });
    assert.equal(validated[0], originalQuery);
    assert.deepEqual(validated, [
      originalQuery,
      'नोएडा सेक्टर 76 हादसा',
      'Noida sector 76 accident',
    ]);

    // When all generated angles are invalid/duplicates/leaked, cleanly fall back to [exactOriginalQuery]
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  queries: [
                    originalQuery,
                    '{"queries":["broken"]}',
                    '2022 weather forecast completely unrelated',
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const fallbackOnly = await generate3AngleSearchQueries(originalQuery, { groqKey: 'gsk_test_fake_123456' });
    assert.deepEqual(fallbackOnly, [originalQuery]);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Change 4: Firecrawl search and scrape telemetry are tracked separately and concurrency slots always release in finally', async () => {
  const prevFetch = globalThis.fetch;
  const prevFirecrawlKey = process.env.FIRECRAWL_API_KEY;
  process.env.FIRECRAWL_API_KEY = 'fc-test-key-1234567';
  resetFirecrawlTelemetryForTests();

  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            web: [{ title: 'Live Update', url: 'https://example.com/news', description: 'Live snippet' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const searchOut = await searchWithFirecrawl({ query: 'India cricket', timeRange: '24h' });
    assert.equal(searchOut.operation, 'search');
    assert.equal(searchOut.provider, 'firecrawl');

    let snap = getFirecrawlTelemetry();
    assert.equal(snap.search.attempts, 1);
    assert.equal(snap.search.successes, 1);
    assert.equal(snap.scrape.attempts, 0, 'Firecrawl search must never increment scrape telemetry');

    // Now test scrape error / abort path releasing concurrency slot via finally
    globalThis.fetch = (async () => new Response('Upstream error', { status: 500 })) as typeof fetch;
    const errScrape = await scrapeUrlWithFirecrawl('https://example.com/page-a');
    assert.equal(errScrape.operation, 'scrape');
    assert.equal(errScrape.status, 'error');

    // Mid-flight caller abort while holding slot must also release slot cleanly in finally
    const abortCtrl = new AbortController();
    globalThis.fetch = ((_url, init) => {
      abortCtrl.abort(new Error('Caller cancelled'));
      return Promise.reject(init?.signal?.reason || new Error('Aborted'));
    }) as typeof fetch;
    const abortedScrape = await scrapeUrlWithFirecrawl('https://example.com/page-b', {
      signal: abortCtrl.signal,
    });
    assert.equal(abortedScrape.operation, 'scrape');
    assert.equal(abortedScrape.status, 'error');

    snap = getFirecrawlTelemetry();
    assert.equal(snap.search.attempts, 1);
    assert.equal(snap.scrape.attempts, 2);
    assert.equal(snap.scrape.errors, 2);
    assert.equal(snap.scrape.activeSlots, 0, 'Firecrawl concurrency slots must always return to 0');
    assert.equal(snap.scrape.queuedWaiters, 0);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevFirecrawlKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = prevFirecrawlKey;
    resetFirecrawlTelemetryForTests();
  }
});
