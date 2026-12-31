import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';

import { createProviderPingRouter } from '../src/server/routes/providerPing.ts';
import {
  buildSearchOperationTelemetry,
  getLocalizedErrorSourceLabel,
  normalizeErrorSourceBadge,
  resolveSearchEngineBillingMeta,
  sanitizePublicErrorMessage,
} from '../src/utils/diagnosticsMeta.ts';
import { validateEntityLockedQueryAngles } from '../src/lib/tools/webMarketSearchTools.ts';
import {
  getFirecrawlTelemetry,
  resetFirecrawlTelemetryForTests,
  scrapeUrlWithFirecrawl,
  searchWithFirecrawl,
} from '../src/server/searchProviders.ts';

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

test('1. Provider ping exposes exaKeySource and marks xai unintegrated without leaking secrets or xaiConfigured', async () => {
  const prevExaNew = process.env.EXA_API_KEY_NEW;
  const prevExa = process.env.EXA_API_KEY;
  const prevXai = process.env.XAI_API_KEY;
  process.env.EXA_API_KEY_NEW = 'exa-new-test-secret-123456';
  process.env.EXA_API_KEY = 'exa-old-test-secret-123456';
  process.env.XAI_API_KEY = 'xai-unused-secret-999999';

  const passThrough: express.RequestHandler = (_req, _res, next) => next();
  const router = createProviderPingRouter({
    burstRateLimitMiddleware: passThrough,
    requireAuthMiddleware: passThrough,
    requireAdminMiddleware: passThrough,
    getAuthenticatedUserId: () => 'trial-user',
    resolveRequestScopedCredentialsAsync: async () => ({}),
    syncServerHealthManagerAuth: () => undefined,
    isPlaceholderOrEmptyCredential: () => false,
    resolveGeminiApiKey: () => '',
    resolveGroqApiKey: () => '',
    resolveOpenRouterApiKey: () => '',
    getAiClient: () => {
      throw new Error('not needed');
    },
    buildGeminiThinkingConfig: () => undefined,
    buildModelExhaustionScopeKey: () => 'scope-trial',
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
    const raw = await res.text();
    const body = JSON.parse(raw) as Record<string, any>;

    assert.equal('xaiConfigured' in body, false);
    assert.equal(body.exaConfigured, true);
    assert.equal(body.exaKeySource, 'EXA_API_KEY_NEW');
    assert.equal(body.unintegratedProviders?.xai?.integrated, false);
    assert.equal(raw.includes('exa-new-test-secret-123456'), false);
    assert.equal(raw.includes('xai-unused-secret-999999'), false);
  } finally {
    server.close();
    if (prevExaNew === undefined) delete process.env.EXA_API_KEY_NEW;
    else process.env.EXA_API_KEY_NEW = prevExaNew;
    if (prevExa === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = prevExa;
    if (prevXai === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = prevXai;
  }
});

test('2. errorSource tags normalize cleanly across locales and sanitizePublicErrorMessage strips secrets & stack traces', () => {
  assert.deepEqual(normalizeErrorSourceBadge('UPSTREAM_GOVERNOR', 'en'), {
    code: 'governor',
    label: 'governor',
  });
  assert.deepEqual(normalizeErrorSourceBadge('PROVIDER', 'en'), {
    code: 'provider',
    label: 'provider',
  });
  assert.deepEqual(normalizeErrorSourceBadge('search', 'hi'), {
    code: 'search',
    label: 'खोज',
  });
  assert.deepEqual(normalizeErrorSourceBadge('scrape', 'hi'), {
    code: 'scrape',
    label: 'स्क्रैप',
  });
  assert.deepEqual(normalizeErrorSourceBadge('safety', 'hi'), {
    code: 'safety',
    label: 'सुरक्षा',
  });
  assert.equal(getLocalizedErrorSourceLabel('network', 'en'), 'network');
  assert.equal(getLocalizedErrorSourceLabel('client', 'hi'), 'क्लाइंट');
  assert.equal(normalizeErrorSourceBadge('unknown_code'), null);

  const sanitized = sanitizePublicErrorMessage(
    'Error: Upstream rejected Bearer eyJhbGciOiJIUzI1NiJ9.secret and gsk_live_secret123456\n    at callModel (/app/server.ts:123:45)\n    at processTicks (node:internal:95:5)'
  );
  assert.equal(sanitized.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(sanitized.includes('gsk_live_secret123456'), false);
  assert.equal(sanitized.includes('at callModel'), false);
  assert.ok(sanitized.includes('Bearer [REDACTED]'));
  assert.ok(sanitized.includes('[REDACTED]'));
});

test('3. validateEntityLockedQueryAngles drops empty/duplicate/drifted angles and preserves original + Latin entity', () => {
  const drifted = validateEntityLockedQueryAngles({
    originalQuery: 'रामेश वर्मा नोएडा खबर',
    primaryEntity: 'रामेश वर्मा',
    primaryEntityLatin: 'Ramesh Verma',
    candidateAngles: [
      '',
      '   ',
      'रामेश वर्मा नोएडा खबर', // duplicate of angle 1
      'नोएडा आज की ताजा खबर', // dropped target entity!
      123, // malformed non-string
    ],
  });
  assert.equal(drifted.usedFallback, true);
  assert.equal(drifted.droppedCount, 5);
  assert.ok(drifted.queries.includes('रामेश वर्मा नोएडा खबर'));
  assert.ok(drifted.queries.some((q) => q.includes('Ramesh Verma')));
  assert.equal(drifted.queries.some((q) => q === 'नोएडा आज की ताजा खबर'), false);

  const valid = validateEntityLockedQueryAngles({
    originalQuery: 'रामेश वर्मा नोएडा खबर',
    primaryEntity: 'रामेश वर्मा',
    primaryEntityLatin: 'Ramesh Verma',
    candidateAngles: [
      'रामेश वर्मा ताजा अपडेट',
      'Ramesh Verma Noida news',
      'Ramesh Verma Noida news', // duplicate should be dropped
    ],
  });
  assert.equal(valid.usedFallback, false);
  assert.deepEqual(valid.queries, [
    'रामेश वर्मा नोएडा खबर',
    'रामेश वर्मा ताजा अपडेट',
    'Ramesh Verma Noida news',
  ]);
});

test('4. Search vs scrape telemetry distinguishes operation types, engines, and free vs opt-in billing tiers', async () => {
  assert.deepEqual(resolveSearchEngineBillingMeta('google_news_rss'), {
    engine: 'Google News RSS',
    billingTier: 'free',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('bing_news_rss'), {
    engine: 'Bing News RSS',
    billingTier: 'free',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('exa'), {
    engine: 'Exa AI',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('firecrawl'), {
    engine: 'Firecrawl v2',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('tavily'), {
    engine: 'Tavily',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('brightdata'), {
    engine: 'Bright Data SERP',
    billingTier: 'opt-in',
  });

  const searchRec = buildSearchOperationTelemetry({
    operation: 'search',
    engineName: 'google_news_rss',
    status: 'done',
    resultCount: 5,
    latencyMs: 210,
  });
  const scrapeRec = buildSearchOperationTelemetry({
    operation: 'scrape',
    engineName: 'firecrawl',
    status: 'error',
    latencyMs: 440,
    errorSource: 'scrape',
  });
  assert.equal(searchRec.operation, 'search');
  assert.equal(searchRec.billingTier, 'free');
  assert.equal(scrapeRec.operation, 'scrape');
  assert.equal(scrapeRec.billingTier, 'opt-in');
  assert.equal(scrapeRec.errorSource, 'scrape');

  // Verify live Firecrawl telemetry keeps search and scrape separate and tags unconfigured/blocked scrape
  const prevKey = process.env.FIRECRAWL_API_KEY;
  const prevFetch = globalThis.fetch;
  resetFirecrawlTelemetryForTests();
  try {
    delete process.env.FIRECRAWL_API_KEY;
    const unconf = await scrapeUrlWithFirecrawl('https://example.com');
    assert.equal(unconf.operation, 'scrape');
    assert.equal(unconf.billingTier, 'opt-in');
    assert.equal(unconf.errorSource, 'scrape');

    process.env.FIRECRAWL_API_KEY = 'fc-test-key-999999';
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: true, data: { web: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const searchOut = await searchWithFirecrawl({ query: 'India science', timeRange: '24h' });
    assert.equal(searchOut.operation, 'search');
    const snap = getFirecrawlTelemetry();
    assert.equal(snap.search.attempts, 1);
    assert.equal(snap.scrape.attempts, 0);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = prevKey;
    resetFirecrawlTelemetryForTests();
  }

  // UI indicator renders both errorSource and operation · billingTier badges
  const uiSrc = fs.readFileSync(path.resolve('src/components/ProcessStepsIndicator.tsx'), 'utf8');
  assert.ok(uiSrc.includes('data-error-source'));
  assert.ok(uiSrc.includes('data-operation'));
  assert.ok(uiSrc.includes('data-billing-tier'));
  assert.ok(uiSrc.includes('normalizeErrorSourceBadge'));
});
