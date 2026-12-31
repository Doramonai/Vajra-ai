import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isExaConfigured,
  isFirecrawlConfigured,
  isBrightDataConfigured,
  searchWithExa,
  enrichExaLiveContents,
  searchWithFirecrawl,
  scrapeUrlWithFirecrawl,
  searchWithBrightDataSerp,
} from '../src/server/searchProviders.ts';
import { redactSecretPatterns } from '../src/lib/securityShield.ts';
import {
  buildEntityVerificationDirective,
  type NewsArticleRecord,
} from '../src/lib/tools/webMarketSearchTools.ts';
import {
  planEntityLockedSearchQueries,
  verifyArticlesAgainstTargetEntity,
} from '../server.ts';

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(() => fn())
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

test('Env helpers return unconfigured and make 0 fetch calls when keys are absent', async () => {
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount++;
    throw new Error('fetch must not be called when keys are missing');
  }) as typeof fetch;

  try {
    await withEnv(
      {
        EXA_API_KEY: undefined,
        FIRECRAWL_API_KEY: undefined,
        BRIGHTDATA_API_KEY: undefined,
        BRIGHTDATA_SERP_ZONE: undefined,
      },
      async () => {
        assert.equal(isExaConfigured(), false);
        assert.equal(isFirecrawlConfigured(), false);
        assert.equal(isBrightDataConfigured(), false);

        const exaOut = await searchWithExa({ query: 'India news' });
        const fcOut = await searchWithFirecrawl({ query: 'India news' });
        const bdOut = await searchWithBrightDataSerp({ query: 'India news' });
        const scrapeOut = await scrapeUrlWithFirecrawl('https://example.com');

        assert.equal(exaOut.status, 'unconfigured');
        assert.equal(fcOut.status, 'unconfigured');
        assert.equal(bdOut.status, 'unconfigured');
        assert.equal(scrapeOut.status, 'unconfigured');
        assert.equal(fetchCount, 0);
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Exa AI sends compliant request payload, preserves Devanagari query, parses highlights, and blocks unsafe URLs', async () => {
  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: Record<string, unknown> = {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers || {}) as Record<string, string>;
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(
      JSON.stringify({
        results: [
          {
            title: 'भारत में आज की प्रमुख खबरें',
            url: 'https://www.thehindu.com/news/national/test-story.ece',
            publishedDate: '2026-12-29T05:00:00Z',
            highlights: ['मुख्य हाइलाइट पंक्ति 1', 'मुख्य हाइलाइट पंक्ति 2'],
          },
          {
            title: 'Unsafe Javascript Link',
            url: 'javascript:alert(1)',
            highlights: ['Should be dropped'],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv({ EXA_API_KEY: 'exa_sk_unit_test_placeholder_0001' }, async () => {
      assert.equal(isExaConfigured(), true);
      const out = await searchWithExa({
        query: 'भारत में आज की ताज़ा खबर',
        isNews: true,
        strictLive60s: true,
      });

      assert.equal(capturedUrl, 'https://api.exa.ai/search');
      assert.equal(capturedHeaders['x-api-key'], 'exa_sk_unit_test_placeholder_0001');
      assert.equal(capturedBody.type, 'auto');
      assert.equal(capturedBody.numResults, 5);
      assert.equal(capturedBody.userLocation, 'IN');
      assert.equal(capturedBody.query, 'भारत में आज की ताज़ा खबर');
      assert.deepEqual(capturedBody.contents, { highlights: true });
      assert.equal('livecrawl' in capturedBody, false);

      assert.equal(out.status, 'success');
      assert.equal(out.results.length, 1);
      assert.equal(out.results[0].engine, 'exa');
      assert.match(out.results[0].snippet, /मुख्य हाइलाइट पंक्ति 1/);
      assert.equal(out.results[0].pubDate, '2026-12-29T05:00:00Z');
      assert.equal(out.results[0].source, 'thehindu.com');
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Firecrawl v2 parses both object {web, news} and array data, omits scrapeOptions, and maps 402 cleanly', async () => {
  const origFetch = globalThis.fetch;
  let capturedBody: Record<string, unknown> = {};
  let mode: 'nested' | '402' = 'nested';

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}'));
    if (mode === '402') {
      return new Response('{"error":"Payment Required: fc-secret-leak-guard"}', { status: 402 });
    }
    return new Response(
      JSON.stringify({
        data: {
          news: [
            {
              title: 'Breaking RBI Update',
              url: 'https://livemint.com/news/rbi-update',
              description: 'Policy update snippet',
              publishedTime: '2026-12-29T04:00:00Z',
            },
          ],
          web: [
            {
              title: 'Official Portal',
              url: 'https://rbi.org.in/press',
              markdown: 'Official markdown content',
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv({ FIRECRAWL_API_KEY: 'fc-0123456789abcdef0123456789abcdef' }, async () => {
      assert.equal(isFirecrawlConfigured(), true);
      const okOut = await searchWithFirecrawl({ query: 'RBI announcement today', isNews: true });
      assert.deepEqual(capturedBody.sources, ['web', 'news']);
      assert.equal(capturedBody.limit, 5);
      assert.equal(capturedBody.country, 'IN');
      assert.equal(capturedBody.location, 'India');
      assert.equal('scrapeOptions' in capturedBody, false);
      assert.equal(okOut.status, 'success');
      assert.equal(okOut.results.length, 2);
      assert.equal(okOut.results[0].engine, 'firecrawl');

      mode = '402';
      const errOut = await searchWithFirecrawl({ query: 'test', isNews: false });
      assert.deepEqual(capturedBody.sources, ['web']);
      assert.equal(errOut.status, 'error');
      assert.equal(errOut.httpStatus, 402);
      assert.match(errOut.error || '', /monthly free credits exhausted/i);
      assert.doesNotMatch(errOut.error || '', /fc-012345/);
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Firecrawl scrapeUrlWithFirecrawl enforces bounded concurrency <= 2 and blocks private/internal URLs', async () => {
  const origFetch = globalThis.fetch;
  let active = 0;
  let peakActive = 0;

  globalThis.fetch = (async () => {
    active += 1;
    if (active > peakActive) peakActive = active;
    await new Promise((r) => setTimeout(r, 30));
    active -= 1;
    return new Response(
      JSON.stringify({ data: { markdown: '# Heading\nContent', metadata: { title: 'Doc Title' } } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv({ FIRECRAWL_API_KEY: 'fc-0123456789abcdef0123456789abcdef' }, async () => {
      const blocked = await scrapeUrlWithFirecrawl('http://127.0.0.1:8080/admin');
      assert.equal(blocked.status, 'blocked');

      const results = await Promise.all([
        scrapeUrlWithFirecrawl('https://example.com/1'),
        scrapeUrlWithFirecrawl('https://example.com/2'),
        scrapeUrlWithFirecrawl('https://example.com/3'),
        scrapeUrlWithFirecrawl('https://example.com/4'),
      ]);
      assert.ok(peakActive <= 2, `Expected peak concurrent Firecrawl scrapes <= 2, got ${peakActive}`);
      assert.equal(results.every((r) => r.status === 'success'), true);
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Bright Data SERP encodes Google Search URL cleanly, honors x-brd-error, and parses news & organic results', async () => {
  const origFetch = globalThis.fetch;
  let capturedBody: Record<string, unknown> = {};
  let sendBrdHeader = false;

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}'));
    if (sendBrdHeader) {
      return new Response('{}', {
        status: 200,
        headers: { 'x-brd-error': 'Zone limit reached' },
      });
    }
    return new Response(
      JSON.stringify({
        news_results: [
          {
            title: 'ISRO Mission Update',
            link: 'https://indianexpress.com/article/technology/science/isro-test/',
            description: 'Mission launched successfully.',
            source: 'The Indian Express',
            date: '2 hours ago',
          },
        ],
        organic: [
          {
            title: 'ISRO Official',
            link: 'https://www.isro.gov.in/',
            snippet: 'Official space agency page',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv(
      { BRIGHTDATA_API_KEY: '00000000-0000-0000-0000-000000000001', BRIGHTDATA_SERP_ZONE: 'serp_zone_test' },
      async () => {
        assert.equal(isBrightDataConfigured(), true);
        const out = await searchWithBrightDataSerp({
          query: 'इसरो मिशन अपडेट',
          isNews: true,
        });
        assert.equal(capturedBody.zone, 'serp_zone_test');
        assert.equal(capturedBody.format, 'raw');
        assert.equal('data_format' in capturedBody, false);
        const target = new URL(String(capturedBody.url));
        assert.equal(target.searchParams.get('gl'), 'in');
        assert.equal(target.searchParams.get('hl'), 'hi');
        assert.equal(target.searchParams.get('tbm'), 'nws');
        assert.equal(target.searchParams.get('brd_json'), '1');

        assert.equal(out.status, 'success');
        assert.equal(out.results.length, 2);
        assert.equal(out.results[0].engine, 'brightdata');
        assert.equal(out.results[0].source, 'The Indian Express');

        sendBrdHeader = true;
        const brdErrOut = await searchWithBrightDataSerp({ query: 'ISRO', isNews: false });
        assert.equal(brdErrOut.status, 'error');
        assert.match(brdErrOut.error || '', /Zone limit reached/);
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('.env.example uses blank placeholders only and securityShield redacts Exa & Firecrawl key shapes', () => {
  const envExample = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExample, /^EXA_API_KEY=$/m);
  assert.match(envExample, /^FIRECRAWL_API_KEY=$/m);
  assert.match(envExample, /^BRIGHTDATA_API_KEY=$/m);
  assert.match(envExample, /^BRIGHTDATA_SERP_ZONE=$/m);

  const syntheticExa = ['exa_sk_', 'testValue1234567890'].join('');
  const syntheticFc = ['fc-', '0123456789abcdef01234567'].join('');
  const redacted = redactSecretPatterns(`key1=${syntheticExa} key2=${syntheticFc}`);
  assert.doesNotMatch(redacted, /testValue1234567890/);
  assert.doesNotMatch(redacted, /0123456789abcdef01234567/);
  assert.match(redacted, /\[REDACTED_EXA_KEY\]/);
  assert.match(redacted, /\[REDACTED_FIRECRAWL_KEY\]/);
});

test('Exa startPublishedDate, Firecrawl date window (no tbs), missing-date preservation, and Exa /contents live status trust work cleanly', async () => {
  const origFetch = globalThis.fetch;
  const captured: Array<{ url: string; body: Record<string, unknown> }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body || '{}'));
    captured.push({ url, body });

    if (url === 'https://api.exa.ai/contents') {
      return new Response(
        JSON.stringify({
          statuses: [
            { id: 'https://example.com/live', status: 'crawled' },
            { id: 'https://example.com/stale', status: 'error' },
          ],
          results: [
            {
              url: 'https://example.com/live',
              highlights: ['Freshly crawled Exa live highlight'],
              publishedDate: '2026-12-29T04:10:00Z',
            },
            {
              url: 'https://example.com/stale',
              highlights: ['Untrusted errored entry should be skipped'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === 'https://api.exa.ai/search') {
      return new Response(
        JSON.stringify({
          results: [{ title: 'Undated Exa Doc', url: 'https://example.com/undated', highlights: ['Body text'] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        data: [{ title: 'Firecrawl Window Item', url: 'https://example.com/fc', description: 'Windowed' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv(
      {
        EXA_API_KEY: 'exa_sk_unit_test_placeholder_0001',
        FIRECRAWL_API_KEY: 'fc-0123456789abcdef0123456789abcdef',
      },
      async () => {
        const exaOut = await searchWithExa({
          query: 'AI policy update',
          timeRange: '7d',
          userLocation: 'en-US',
        });
        assert.equal(typeof captured[0].body.startPublishedDate, 'string');
        assert.equal(captured[0].body.userLocation, 'US');
        assert.equal(exaOut.results[0].pubDate, '');

        const fcOut = await searchWithFirecrawl({
          query: 'AI policy update',
          timeRange: '24h',
        });
        assert.equal(typeof (captured[1].body.date as { from?: string })?.from, 'string');
        assert.equal('tbs' in captured[1].body, false);
        assert.equal(fcOut.results[0].pubDate, '');

        const liveMap = await enrichExaLiveContents([
          'https://example.com/live',
          'https://example.com/stale',
        ]);
        assert.equal(captured[2].url, 'https://api.exa.ai/contents');
        assert.equal(captured[2].body.maxAgeHours, 0);
        assert.equal(captured[2].body.livecrawlTimeout, 5000);
        assert.equal(liveMap.has('https://example.com/live'), true);
        assert.equal(liveMap.has('https://example.com/stale'), false);
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Exa retries once with minimal body on HTTP 400 and surfaces sanitized error details without leaking keys', async () => {
  const origFetch = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  let mode: 'retry-ok' | 'retry-fail' = 'retry-ok';

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body || '{}')));
    if (bodies.length === 1) {
      return new Response(
        JSON.stringify({ error: 'Invalid field userLocation with key exa_sk_supersecret12345' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (mode === 'retry-fail') {
      return new Response(
        JSON.stringify({ message: 'Bad query parameter with exa_sk_supersecret12345' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        results: [{ title: 'Recovered Exa Result', url: 'https://example.com/ok', highlights: ['Clean snippet'] }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv({ EXA_API_KEY: 'exa_sk_supersecret12345' }, async () => {
      const okOut = await searchWithExa({
        query: 'India tech news',
        timeRange: '7d',
        userLocation: 'en-US',
      });
      assert.equal(bodies.length, 2);
      assert.equal('userLocation' in bodies[0], true);
      assert.equal('startPublishedDate' in bodies[0], true);
      assert.deepEqual(bodies[1], {
        query: 'India tech news',
        type: 'auto',
        numResults: 5,
        contents: { highlights: true },
      });
      assert.equal(okOut.status, 'success');
      assert.equal(okOut.results.length, 1);

      bodies.length = 0;
      mode = 'retry-fail';
      const errOut = await searchWithExa({ query: 'India tech news', timeRange: '24h' });
      assert.equal(errOut.status, 'error');
      assert.equal(errOut.httpStatus, 400);
      assert.match(errOut.error || '', /Bad query parameter/);
      assert.doesNotMatch(errOut.error || '', /supersecret12345/);
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Bright Data distinguishes zone errors from auth failures and Firecrawl filters empty-title results & redacts fc keys', async () => {
  const origFetch = globalThis.fetch;
  let scenario: 'bd-zone' | 'fc-filter' | 'fc-400' = 'bd-zone';

  globalThis.fetch = (async () => {
    if (scenario === 'bd-zone') {
      return new Response(
        JSON.stringify({ error: 'Invalid zone name serp_missing_zone' }),
        { status: 403, headers: { 'Content-Type': 'application/json', 'x-brd-error': 'zone not found' } }
      );
    }
    if (scenario === 'fc-400') {
      return new Response(
        JSON.stringify({ error: 'Invalid location parameter fc-0123456789abcdef0123456789abcdef' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        data: {
          web: [
            { title: '', url: 'https://example.com/no-title', description: 'Should be skipped' },
            { title: 'Valid Firecrawl Title', url: 'https://example.com/valid', description: 'Strong snippet' },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv(
      {
        BRIGHTDATA_API_KEY: '00000000-0000-0000-0000-000000000001',
        BRIGHTDATA_SERP_ZONE: 'serp_missing_zone',
        FIRECRAWL_API_KEY: 'fc-0123456789abcdef0123456789abcdef',
      },
      async () => {
        const bdOut = await searchWithBrightDataSerp({ query: 'India news' });
        assert.equal(bdOut.status, 'error');
        assert.equal(bdOut.httpStatus, 403);
        assert.match(bdOut.error || '', /zone/i);
        assert.doesNotMatch(bdOut.error || '', /00000000-0000/);

        scenario = 'fc-filter';
        const fcOk = await searchWithFirecrawl({ query: 'India news' });
        assert.equal(fcOk.status, 'success');
        assert.equal(fcOk.results.length, 1);
        assert.equal(fcOk.results[0].title, 'Valid Firecrawl Title');

        scenario = 'fc-400';
        const fcErr = await searchWithFirecrawl({ query: 'India news' });
        assert.equal(fcErr.status, 'error');
        assert.equal(fcErr.httpStatus, 400);
        assert.match(fcErr.error || '', /Invalid location parameter/);
        assert.doesNotMatch(fcErr.error || '', /0123456789abcdef/);
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Exa surfaces clean non-sensitive EXA_API_KEY rejection message on HTTP 401/403 and scrubs echoed headers', async () => {
  const origFetch = globalThis.fetch;
  let statusCode = 401;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: 'Unauthorized x-api-key: raw_header_secret_999 Authorization: Bearer fake_jwt_token_888',
      }),
      { status: statusCode, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  try {
    await withEnv({ EXA_API_KEY: 'exa_sk_unit_test_placeholder_0001' }, async () => {
      statusCode = 401;
      const out401 = await searchWithExa({ query: 'India news' });
      assert.equal(out401.status, 'error');
      assert.equal(out401.httpStatus, 401);
      assert.match(out401.error || '', /EXA_API_KEY secret was rejected/i);
      assert.doesNotMatch(out401.error || '', /raw_header_secret_999/);
      assert.doesNotMatch(out401.error || '', /fake_jwt_token_888/);
      assert.doesNotMatch(out401.error || '', /placeholder_0001/);

      statusCode = 403;
      const out403 = await searchWithExa({ query: 'India news' });
      assert.equal(out403.status, 'error');
      assert.equal(out403.httpStatus, 403);
      assert.match(out403.error || '', /EXA_API_KEY secret was rejected/i);
      assert.doesNotMatch(out403.error || '', /raw_header_secret_999/);
      assert.doesNotMatch(out403.error || '', /placeholder_0001/);
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Bright Data SERP validates userLocation against ISO country codes so language codes fall back to gl=in', async () => {
  const origFetch = globalThis.fetch;
  const capturedGls: string[] = [];

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { url?: string };
    const target = new URL(String(body.url || ''));
    capturedGls.push(target.searchParams.get('gl') || '');
    return new Response(JSON.stringify({ organic: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withEnv(
      { BRIGHTDATA_API_KEY: '00000000-0000-0000-0000-000000000001', BRIGHTDATA_SERP_ZONE: 'serp_zone_test' },
      async () => {
        await searchWithBrightDataSerp({ query: 'India news', userLocation: 'hi' });
        await searchWithBrightDataSerp({ query: 'India news', userLocation: 'en' });
        await searchWithBrightDataSerp({ query: 'US news', userLocation: 'en-US' });
        await searchWithBrightDataSerp({ query: 'US news', userLocation: 'US' });
        assert.deepEqual(capturedGls, ['in', 'in', 'us', 'us']);
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Entity lock preserves exact named entity across Devanagari/Latin angles, Exa phrasing with 400 fallback, and excludes unrelated same-area results', async () => {
  const origFetch = globalThis.fetch;

  try {
    // 1. Query planner drops drifted city-only angle and preserves exact Devanagari + Latin entity angles
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  primaryEntity: 'राजेश शर्मा',
                  primaryEntityLatin: 'Rajesh Sharma',
                  queries: [
                    'नोएडा सेक्टर 76 ताजा खबर', // drifted: dropped राजेश शर्मा -> must be rejected
                    'राजेश शर्मा नोएडा सेक्टर 76 केस', // keeps Devanagari entity -> keep
                    'Rajesh Sharma Noida Sector 76 case', // keeps Latin entity -> keep
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const plan = await planEntityLockedSearchQueries('नोएडा सेक्टर 76 में राजेश शर्मा केस की ताज़ा खबर', {
      groqKey: 'gsk_test_fake_123456',
    });
    assert.equal(plan.primaryEntity, 'राजेश शर्मा');
    assert.equal(plan.primaryEntityLatin, 'Rajesh Sharma');
    assert.ok(plan.queries.length === 3);
    assert.ok(plan.queries[0].includes('राजेश शर्मा'));
    assert.ok(plan.queries[1].includes('राजेश शर्मा'));
    assert.ok(plan.queries[2].includes('Rajesh Sharma'));
    assert.equal(plan.queries.includes('नोएडा सेक्टर 76 ताजा खबर'), false);

    // 2. Exa search sends exact-entity phrasing + includeText and drops includeText cleanly on HTTP 400 while keeping exact entity
    const exaBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      exaBodies.push(JSON.parse(String(init?.body || '{}')));
      if (exaBodies.length === 1) {
        return new Response(JSON.stringify({ error: 'includeText is deprecated' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Noida Sector 76 different person incident',
              url: 'https://example.com/other-person',
              highlights: ['Another unrelated story from Sector 76 Noida involving Amit Verma'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await withEnv({ EXA_API_KEY_NEW: 'exa_sk_unit_test_placeholder_0002' }, async () => {
      const exaOut = await searchWithExa({
        query: 'नोएडा सेक्टर 76 में राजेश शर्मा केस',
        targetEntity: 'राजेश शर्मा',
        targetEntityLatin: 'Rajesh Sharma',
      });
      assert.equal(exaOut.status, 'success');
      assert.equal(exaBodies.length, 2);
      assert.match(String(exaBodies[0].query), /"राजेश शर्मा"/);
      assert.match(String(exaBodies[0].query), /Rajesh Sharma/);
      assert.deepEqual(exaBodies[0].includeText, ['राजेश शर्मा']);
      assert.equal('includeText' in exaBodies[1], false);
      assert.match(String(exaBodies[1].query), /"राजेश शर्मा"/);
    });

    // 3. Semantic entity post-check rejects unrelated same-area story and emits explicit not-found directive
    const candidateArticles: NewsArticleRecord[] = [
      {
        title: 'Noida Sector 76: Amit Verma incident update',
        snippet: 'Police reported a different incident involving Amit Verma in Sector 76 Noida.',
        url: 'https://example.com/other-person',
        link: 'https://example.com/other-person',
        source: 'example.com',
        date: '2026-12-31',
        pubDate: '2026-12-31',
        engine: 'exa',
      },
    ];
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ matches: [] }) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const evalRes = await verifyArticlesAgainstTargetEntity({
      query: 'नोएडा सेक्टर 76 में राजेश शर्मा केस',
      primaryEntity: 'राजेश शर्मा',
      primaryEntityLatin: 'Rajesh Sharma',
      articles: candidateArticles,
      credentials: { groqKey: 'gsk_test_fake_123456' },
    });
    assert.equal(evalRes.hasExactEntityMatch, false);
    assert.equal(evalRes.matchedArticles.length, 0);
    assert.equal(evalRes.unrelatedArticles.length, 1);
    assert.equal(evalRes.usedSemanticAiCheck, true);

    const directive = buildEntityVerificationDirective(evalRes);
    assert.match(directive, /ENTITY NOT FOUND IN VERIFIED SOURCES/i);
    assert.match(directive, /राजेश शर्मा/);
    assert.match(directive, /NEVER substitute/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});


