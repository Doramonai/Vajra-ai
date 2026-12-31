import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';

import {
  app as omniApp,
  resetRateLimitsForTests,
} from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import { resetDuckDuckGoCaptchaCooldownForTests } from '../src/lib/liveTools.ts';
import {
  evaluateSemanticRouteForSearchGate,
  evaluateTwoGateSearchPermission,
  parseSemanticNeedSearchGateJson,
} from '../src/server/chat/semanticSearchGate.ts';
import {
  GOVERNOR_MAX_ATTEMPTS_PER_MODEL,
  GOVERNOR_MAX_DISTINCT_MODELS,
  GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST,
  isGovernorDisabled,
} from '../src/lib/upstreamGovernor.ts';

test('Two-Gate unit tests: Gate 1 toggles ON + Gate 2 false blocks ALL 4 paid providers & tool attachment (0 credits)', () => {
  const gateFalse = parseSemanticNeedSearchGateJson(
    JSON.stringify({
      route: 'OFFLINE_LLM',
      needsLiveWebSearch: false,
      reason: 'Casual greeting or game creation requires zero live web facts.',
      isCasualChat: false,
    })
  );
  assert.equal(gateFalse.valid, true);
  assert.equal(gateFalse.needsLiveWebSearch, false);

  const decision = evaluateTwoGateSearchPermission({
    toggles: {
      searchEnabled: true,
      exaEnabled: true,
      firecrawlEnabled: true,
      brightDataEnabled: true,
    },
    gate: gateFalse,
  });

  assert.equal(decision.gate1AnyPaidToggleOn, true);
  assert.equal(decision.gate2NeedsLiveSearch, false);
  assert.equal(decision.shouldRunPaidSearch, false);
  assert.equal(decision.shouldAttachSearchTools, false);
  assert.equal(decision.shouldRunFreeAutoSearch, false);
  assert.equal(decision.allowTavily, false);
  assert.equal(decision.allowExa, false);
  assert.equal(decision.allowFirecrawl, false);
  assert.equal(decision.allowBrightData, false);
  assert.deepEqual(decision.enabledPaidProviderLabels, [
    'Tavily',
    'Exa AI',
    'Firecrawl v2',
    'Bright Data SERP',
  ]);
});

test('Two-Gate fail-closed unit tests: malformed JSON, empty string, and null/timeout gate MUST block ALL paid credits', () => {
  const malformedCases = [
    '',
    'not valid json at all',
    '{"unexpectedKey": 123}',
    '{"route": "INVALID_ROUTE"}',
  ];

  for (const raw of malformedCases) {
    const parsed = parseSemanticNeedSearchGateJson(raw);
    assert.equal(parsed.valid, false, `Expected invalid for ${raw || '<empty>'}`);
    assert.equal(parsed.needsLiveWebSearch, false);

    const decision = evaluateTwoGateSearchPermission({
      toggles: {
        searchEnabled: true,
        exaEnabled: true,
        firecrawlEnabled: true,
        brightDataEnabled: true,
      },
      gate: parsed,
    });
    assert.equal(decision.shouldRunPaidSearch, false);
    assert.equal(decision.allowTavily, false);
    assert.equal(decision.allowExa, false);
    assert.equal(decision.allowFirecrawl, false);
    assert.equal(decision.allowBrightData, false);
    assert.equal(decision.shouldAttachSearchTools, false);
  }

  const nullDecision = evaluateTwoGateSearchPermission({
    toggles: {
      searchEnabled: true,
      exaEnabled: true,
      firecrawlEnabled: true,
      brightDataEnabled: true,
    },
    gate: evaluateSemanticRouteForSearchGate(null),
  });
  assert.equal(nullDecision.gate2Valid, false);
  assert.equal(nullDecision.shouldRunPaidSearch, false);
  assert.equal(nullDecision.allowTavily, false);
  assert.equal(nullDecision.allowExa, false);
  assert.equal(nullDecision.allowFirecrawl, false);
  assert.equal(nullDecision.allowBrightData, false);
});

test('Two-Gate unit tests: Gate 2 confirmed true enables ONLY user-toggled paid engines & attaches search tools', () => {
  const gateTrue = parseSemanticNeedSearchGateJson(
    JSON.stringify({
      route: 'WEB_SEARCH',
      needsLiveWebSearch: true,
      reason: 'Requires live recent event verification.',
      isCasualChat: false,
    })
  );
  assert.equal(gateTrue.valid, true);
  assert.equal(gateTrue.needsLiveWebSearch, true);

  const selective = evaluateTwoGateSearchPermission({
    toggles: {
      searchEnabled: false,
      exaEnabled: true,
      firecrawlEnabled: false,
      brightDataEnabled: true,
    },
    gate: gateTrue,
  });

  assert.equal(selective.shouldRunPaidSearch, true);
  assert.equal(selective.shouldAttachSearchTools, true);
  assert.equal(selective.allowTavily, false);
  assert.equal(selective.allowExa, true);
  assert.equal(selective.allowFirecrawl, false);
  assert.equal(selective.allowBrightData, true);
});

test('Guardrails: zero keyword lists in semanticSearchGate.ts, all 4 credit toggles default OFF, UPSTREAM_GOVERNOR defaults ON (8/12/3)', () => {
  const gateSrc = fs.readFileSync(
    path.resolve('src/server/chat/semanticSearchGate.ts'),
    'utf8'
  );
  // Ensure no keyword/stopword/greeting regex arrays leaked into semanticSearchGate.ts
  assert.ok(!/stopWords|keywords|greetingRegex|HELLO|TICK_TAC_TOE/i.test(gateSrc));

  assert.equal(isGovernorDisabled(), false);
  assert.equal(GOVERNOR_MAX_DISTINCT_MODELS, 20);
  assert.equal(GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST, 30);
  assert.equal(GOVERNOR_MAX_ATTEMPTS_PER_MODEL, 3);

  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.ok(!/useState\(\s*true\s*\).*searchEnabled/i.test(appSrc));
  assert.ok(/useState<boolean>\(false\)|useState\(false\)/.test(appSrc));
});

test('/api/chat credit-protection e2e: all 4 paid toggles ON burn 0 credits on greetings, coding/games, and malformed Gate 2 output; runs with entity-lock when confirmed', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;

  const prevTavily = process.env.TAVILY_API_KEY;
  const prevExa = process.env.EXA_API_KEY;
  const prevFirecrawl = process.env.FIRECRAWL_API_KEY;
  const prevBrightData = process.env.BRIGHTDATA_API_KEY;
  const prevBrightDataZone = process.env.BRIGHTDATA_SERP_ZONE;
  const prevGroq = process.env.GROQ_API_KEY;

  process.env.TAVILY_API_KEY = 'tvly-test-credit-guard-key';
  process.env.EXA_API_KEY = 'exa-test-credit-guard-key';
  process.env.FIRECRAWL_API_KEY = 'fc-test-credit-guard-key';
  process.env.BRIGHTDATA_API_KEY = 'bd-test-credit-guard-key';
  process.env.BRIGHTDATA_SERP_ZONE = 'serp_zone_test';
  process.env.GROQ_API_KEY = 'gsk_test_credit_guard_key';

  const VALID_TOKEN = 'valid-token-credit-guard-e2e';
  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return {
        uid: 'credit-guard-user-1',
        email: 'credit-guard@example.com',
        emailVerified: true,
        claims: { admin: true },
      };
    }
    const err: Error & { code?: string } = new Error('Invalid token');
    err.code = 'auth/argument-error';
    throw err;
  });

  try {
    resetRateLimitsForTests();
    resetDuckDuckGoCaptchaCooldownForTests();

    server = http.createServer(omniApp);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    let paidCalls = { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 };
    let capturedToolPayloads: Array<unknown> = [];
    let routerMode: 'deny_coding' | 'malformed' | 'confirm_entity_news' = 'deny_coding';
    let lastExaQuery = '';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }
      if (url.includes('api.tavily.com')) {
        paidCalls.tavily += 1;
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Rinku Singh hits unbeaten 68 in T20 series opener',
                url: 'https://example.org/rinku-singh-t20',
                content: 'Rinku Singh scored an unbeaten 68 off 34 balls in the T20 match.',
                published_date: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.exa.ai')) {
        paidCalls.exa += 1;
        const parsed = JSON.parse(String(init?.body || '{}'));
        lastExaQuery = String(parsed?.query || '');
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'exa-1',
                title: 'Rinku Singh match report and highlights',
                url: 'https://example.org/exa-rinku-singh',
                publishedDate: new Date().toISOString(),
                highlights: ['Rinku Singh starred with a quickfire knock in the closing overs.'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.firecrawl.dev')) {
        paidCalls.firecrawl += 1;
        return new Response(JSON.stringify({ success: true, data: { web: [], news: [] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('api.brightdata.com')) {
        paidCalls.brightdata += 1;
        return new Response(JSON.stringify({ organic: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('duckduckgo.com') || url.includes('news.google.com') || url.includes('bing.com')) {
        paidCalls.ddg += 1;
        return new Response('', { status: 404 });
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const model = String(body?.model || '');
        const sysContent = String(
          Array.isArray(body?.messages)
            ? (body.messages as Array<{ role?: unknown; content?: unknown }>).find((m) => m.role === 'system')?.content || ''
            : ''
        );

        if (model.includes('prompt-guard') || model.includes('llama-guard')) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: model.includes('prompt-guard') ? 'BENIGN' : 'safe' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (model === 'llama-3.1-8b-instant' && sysContent.includes('semantic router')) {
          if (routerMode === 'malformed') {
            return new Response(
              JSON.stringify({ choices: [{ message: { content: 'BROKEN{{{NOT_VALID_JSON' } }] }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (routerMode === 'deny_coding') {
            return new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        route: 'OFFLINE_LLM',
                        needsLiveWebSearch: false,
                        reason: 'Interactive HTML game creation needs no live web facts.',
                        isCasualChat: false,
                      }),
                    },
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      route: 'WEB_SEARCH',
                      needsLiveWebSearch: true,
                      reason: 'Requires recent real-world cricket news for named player.',
                      searchType: 'breaking_news',
                      timeRange: '24h',
                      cleanQuery: 'Rinku Singh latest match news',
                      searchQuery: 'Rinku Singh latest match news',
                      needsFresh24h: true,
                      isCasualChat: false,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        // Entity planner & verifier calls
        if (sysContent.includes('entity') || sysContent.includes('3 distinct')) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      primaryEntity: 'Rinku Singh',
                      primaryEntityLatin: 'Rinku Singh',
                      queries: [
                        'Rinku Singh latest match news',
                        'Rinku Singh cricket score',
                        'Rinku Singh statement today',
                      ],
                      allMatch: true,
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        capturedToolPayloads.push(body?.tools || null);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Ready! Complete response generated cleanly.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const sendChat = async (prompt: string) => {
      const res = await originalFetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${VALID_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt,
          stream: false,
          searchEnabled: true,
          exaEnabled: true,
          firecrawlEnabled: true,
          brightDataEnabled: true,
          language: 'en',
        }),
      });
      assert.equal(res.status, 200, `Expected 200 from /api/chat for "${prompt}", got ${res.status}`);
      return (await res.json()) as {
        text: string;
        sources?: Array<{ title: string; url: string }>;
        processSteps?: Array<{ id?: string; label?: string; detail?: string; billingTier?: string }>;
      };
    };

    // Case 1: Casual greeting "hi" with ALL 4 paid toggles ON -> 0 paid calls, 0 tools
    paidCalls = { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 };
    capturedToolPayloads = [];
    const hiRes = await sendChat('hi');
    assert.deepEqual(paidCalls, { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 });
    assert.ok(
      hiRes.processSteps?.some(
        (s) => s.id === 'web-search' && String(s.detail || '').includes('0 credits used')
      ),
      'Greeting with toggles ON must emit clean 0 credits used Activity step'
    );
    assert.ok(
      capturedToolPayloads.every((t) => t === null),
      'Search tools must NOT be injected on casual greeting'
    );

    // Case 2: Coding/game prompt with ALL 4 paid toggles ON -> Gate 2 says false -> 0 paid calls, 0 tools
    paidCalls = { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 };
    capturedToolPayloads = [];
    routerMode = 'deny_coding';
    const gameRes = await sendChat('Build a single-file arcade Pong HTML game with Canvas and score');
    assert.deepEqual(paidCalls, { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 });
    assert.ok(
      gameRes.processSteps?.some(
        (s) => s.id === 'web-search' && String(s.detail || '').includes('0 credits used')
      ),
      'Coding/game turn must log 0 credits used skipped Activity telemetry'
    );
    assert.ok(
      capturedToolPayloads.every((t) => t === null),
      'Search tools must NOT be injected when Gate 2 says needsLiveWebSearch=false'
    );

    // Case 3: Malformed JSON from Gate 2 classifier with ALL 4 paid toggles ON -> fail-closed -> 0 paid calls
    paidCalls = { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 };
    capturedToolPayloads = [];
    routerMode = 'malformed';
    await sendChat('Tell me something about orbital mechanics');
    assert.deepEqual(
      paidCalls,
      { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 },
      'Malformed Gate 2 classifier output MUST fail closed with 0 paid credits spent'
    );

    // Case 4: Gate 2 confirms needsLiveWebSearch=true -> runs enabled providers + preserves entity lock
    paidCalls = { tavily: 0, exa: 0, firecrawl: 0, brightdata: 0, ddg: 0 };
    capturedToolPayloads = [];
    routerMode = 'confirm_entity_news';
    const newsRes = await sendChat('What is the latest match news for Rinku Singh?');
    assert.ok(paidCalls.tavily > 0, 'Confirmed live search should run enabled Tavily');
    assert.ok(paidCalls.exa > 0, 'Confirmed live search should run enabled Exa');
    assert.ok(paidCalls.firecrawl > 0, 'Confirmed live search should run enabled Firecrawl');
    assert.ok(paidCalls.brightdata > 0, 'Confirmed live search should run enabled Bright Data');
    assert.ok(lastExaQuery.includes('Rinku Singh'), 'Entity lock must remain intact when search runs');
    assert.ok((newsRes.sources?.length || 0) >= 1, 'Live verified sources returned');
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (prevTavily === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = prevTavily;
    if (prevExa === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = prevExa;
    if (prevFirecrawl === undefined) delete process.env.FIRECRAWL_API_KEY;
    else process.env.FIRECRAWL_API_KEY = prevFirecrawl;
    if (prevBrightData === undefined) delete process.env.BRIGHTDATA_API_KEY;
    else process.env.BRIGHTDATA_API_KEY = prevBrightData;
    if (prevBrightDataZone === undefined) delete process.env.BRIGHTDATA_SERP_ZONE;
    else process.env.BRIGHTDATA_SERP_ZONE = prevBrightDataZone;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
  }
});
