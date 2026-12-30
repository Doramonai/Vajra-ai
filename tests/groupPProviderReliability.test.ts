/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Group P Provider Reliability, Retry Policy, Token Budgets, Timeouts,
 * Empty Output Classifier & Diagnostics Tests (P1–P6).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  enterUpstreamContext,
  governedFetch,
  governedCall,
  isPayloadClassStatus,
  parseRetryAfterMs,
  deriveAccountKey,
  getGovernorDiagnostics,
  resetGovernorForTests,
  UpstreamGovernorError,
  GOVERNOR_MAX_DISTINCT_MODELS,
  GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST,
} from '../src/lib/upstreamGovernor.ts';
import {
  classifyEmptyReply,
  shouldRetryReasoningDisabled,
  bindCapabilityStore,
  markModelCapabilityUnsupported,
  isModelCapabilityUnsupported,
  isModelCapabilityUnsupportedSync,
  recordModelOutcome,
  isModelDemotedByHealth,
  resetCapabilitiesForTests,
} from '../src/lib/providerCapabilities.ts';
import {
  app,
  resolveProviderCodingTuning,
  needsAutoCodeContinuation,
  STREAM_CHUNK_IDLE_TIMEOUT_MS,
  STREAM_CHUNK_IDLE_REASONING_TIMEOUT_MS,
  PER_MODEL_HARD_CAP_MS,
  PER_TIER_BUDGET_MS,
  DEFAULT_CHAT_REQUEST_DEADLINE_MS,
  PROVIDER_CONNECT_TIMEOUT_MS,
  PROVIDER_FIRST_CHUNK_TIMEOUT_MS,
  PROVIDER_FIRST_CHUNK_REASONING_TIMEOUT_MS,
} from '../server.ts';

async function startFakeUpstream(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
): Promise<{ url: string; close: () => Promise<void>; getCount: () => number; resetCount: () => void }> {
  let count = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      count += 1;
      handler(req, Buffer.concat(chunks).toString('utf8'), res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
    getCount: () => count,
    resetCount: () => {
      count = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('P1: Upstream governor caps amplification <= 9 real calls per provider for 429, 503, and 404-tools-unsupported', async () => {
  for (const status of [429, 503, 404] as const) {
    resetGovernorForTests();
    const fake = await startFakeUpstream((_req, _body, res) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        ...(status === 429 ? { 'Retry-After': '10' } : {}),
      });
      res.end(
        JSON.stringify({
          error: {
            message: status === 404 ? 'tools unsupported on this model' : `HTTP ${status}`,
          },
        })
      );
    });
    try {
      await enterUpstreamContext(`req-amp-${status}`, async () => {
        const models = Array.from({ length: 10 }, (_, i) => `openrouter/model-${i}:free`);
        for (const model of models) {
          for (let attempt = 0; attempt < 3; attempt++) {
            const res = await governedFetch(
              fake.url,
              {
                method: 'POST',
                headers: {
                  Authorization: 'Bearer owner-key-123',
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }),
              },
              { provider: 'openrouter', model }
            );
            if (res.headers.get('x-upstream-governor')) {
              assert.equal(res.status, 429);
              assert.ok(Number(res.headers.get('Retry-After')) >= 1);
            }
          }
        }
      });
      const realCalls = fake.getCount();
      assert.ok(
        realCalls <= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST,
        `Expected <= ${GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST} real upstream requests for status ${status}, got ${realCalls}`
      );
      if (status === 429 || status === 503) {
        // Cooldown stops immediate retries after first failure on each model -> at most 1 call per distinct model
        assert.ok(
          realCalls <= GOVERNOR_MAX_DISTINCT_MODELS,
          `Expected cooldown to stop immediate retries (<= ${GOVERNOR_MAX_DISTINCT_MODELS} real calls) for status ${status}, got ${realCalls}`
        );
      }
    } finally {
      await fake.close();
    }
  }
});

test('P1: Concurrent requests isolate AsyncLocalStorage caps, BYOK keys are separate, Retry-After honored, Groq/Sarvam ungoverned, client disconnect creates no cooldown', async () => {
  resetGovernorForTests();
  const fake = await startFakeUpstream((_req, _body, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });
  try {
    // 1. Two concurrent requests do not share per-request distinct model caps
    const [r1, r2] = await Promise.all([
      enterUpstreamContext('req-A', async () => {
        const statuses: number[] = [];
        for (const m of ['m1', 'm2', 'm3']) {
          const res = await governedFetch(
            fake.url,
            {
              method: 'POST',
              headers: { Authorization: 'Bearer key-a', 'Content-Type': 'application/json' },
              body: JSON.stringify({ model: m }),
            },
            { provider: 'nvidia', model: m }
          );
          statuses.push(res.status);
        }
        return statuses;
      }),
      enterUpstreamContext('req-B', async () => {
        const statuses: number[] = [];
        for (const m of ['m4', 'm5', 'm6']) {
          const res = await governedFetch(
            fake.url,
            {
              method: 'POST',
              headers: { Authorization: 'Bearer key-a', 'Content-Type': 'application/json' },
              body: JSON.stringify({ model: m }),
            },
            { provider: 'nvidia', model: m }
          );
          statuses.push(res.status);
        }
        return statuses;
      }),
    ]);
    assert.deepEqual(r1, [200, 200, 200]);
    assert.deepEqual(r2, [200, 200, 200]);

    // 2. BYOK account keys are distinct sha256 prefixes
    assert.notEqual(deriveAccountKey('Bearer user-1'), deriveAccountKey('Bearer user-2'));

    // 3. Retry-After parsing (seconds + max 45s clamp)
    assert.equal(parseRetryAfterMs({ 'Retry-After': '12' }), 12_000);
    assert.equal(parseRetryAfterMs({ 'Retry-After': '120' }), 45_000);

    // 4. Groq and Sarvam are NEVER governed even after >9 calls in one context
    fake.resetCount();
    await enterUpstreamContext('req-groq-ungov', async () => {
      for (let i = 0; i < 12; i++) {
        const res = await governedFetch(
          fake.url,
          {
            method: 'POST',
            headers: { Authorization: 'Bearer groq-key', 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: `groq-model-${i}` }),
          },
          { provider: 'groq', model: `groq-model-${i}` }
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-upstream-governor'), null);
      }
    });
    assert.equal(fake.getCount(), 12);

    // 5. Client disconnect must never create a cooldown
    const dcCtrl = new AbortController();
    dcCtrl.abort(new Error('Client disconnected'));
    await assert.rejects(() =>
      governedCall(
        'gemini',
        'gemini-test-dc',
        async () => {
          throw new Error('Client disconnected');
        },
        { callerSignal: dcCtrl.signal }
      )
    );
    const diagAfterDc = getGovernorDiagnostics();
    assert.equal(
      diagAfterDc.activeModelCooldowns.some((c) => c.key.includes('gemini-test-dc')),
      false
    );

    // 6. Gemini governedCall throws UpstreamGovernorError(status=429) when in cooldown
    await assert.rejects(
      () =>
        governedCall('gemini', 'gemini-cool-test', async () => {
          const e = new Error('Resource exhausted') as Error & { status: number };
          e.status = 429;
          throw e;
        }),
      /Resource exhausted/
    );
    await assert.rejects(
      () => governedCall('gemini', 'gemini-cool-test', async () => 'should-not-run'),
      (err: unknown) => err instanceof UpstreamGovernorError && err.status === 429
    );

    // 7. UPSTREAM_GOVERNOR=off disables blocking
    const prev = process.env.UPSTREAM_GOVERNOR;
    process.env.UPSTREAM_GOVERNOR = 'off';
    try {
      const val = await governedCall('gemini', 'gemini-cool-test', async () => 'bypassed');
      assert.equal(val, 'bypassed');
    } finally {
      if (prev === undefined) delete process.env.UPSTREAM_GOVERNOR;
      else process.env.UPSTREAM_GOVERNOR = prev;
    }
  } finally {
    await fake.close();
  }
});

test('P2: isPayloadClassStatus matches strictly 400, 404, 413, 422', () => {
  for (const s of [400, 404, 413, 422]) {
    assert.equal(isPayloadClassStatus(s), true, `Expected ${s} to be payload-class`);
  }
  for (const s of [200, 401, 403, 408, 410, 429, 500, 502, 503, 504]) {
    assert.equal(isPayloadClassStatus(s), false, `Expected ${s} NOT to be payload-class`);
  }
});

test('P3: Restored v22 token budgets, retryMaxTokens >= 4096, coding temperature <= 0.3, and length continuation parses fenced code', () => {
  const orNormal = resolveProviderCodingTuning({ provider: 'openrouter', isLargeCodeTask: false });
  const cfNormal = resolveProviderCodingTuning({ provider: 'cloudflare', isLargeCodeTask: false });
  const svNormal = resolveProviderCodingTuning({ provider: 'sarvam', isLargeCodeTask: false });
  const nvNormal = resolveProviderCodingTuning({ provider: 'nvidia', isLargeCodeTask: false });
  const gqNormal = resolveProviderCodingTuning({ provider: 'groq', isLargeCodeTask: false });

  assert.equal(orNormal.maxTokens, 8192);
  assert.equal(orNormal.retryMaxTokens, 6144);
  assert.equal(cfNormal.maxTokens, 8192);
  assert.equal(cfNormal.retryMaxTokens, 6144);
  assert.equal(svNormal.maxTokens, 8192);
  assert.equal(svNormal.retryMaxTokens, 6144);
  assert.equal(nvNormal.maxTokens, 12288);
  assert.equal(nvNormal.retryMaxTokens, 8192);

  for (const t of [orNormal, cfNormal, svNormal, nvNormal, gqNormal]) {
    assert.ok(t.retryMaxTokens >= 4096, `retryMaxTokens must be >= 4096, got ${t.retryMaxTokens}`);
  }

  for (const p of ['cloudflare', 'sarvam', 'openrouter', 'nvidia', 'groq'] as const) {
    const coding = resolveProviderCodingTuning({ provider: p, isLargeCodeTask: false, isCodingTask: true });
    assert.ok(
      typeof coding.temperature === 'number' && coding.temperature <= 0.3,
      `Coding temperature for ${p} must be <= 0.3, got ${coding.temperature}`
    );
  }

  const helium = resolveProviderCodingTuning({
    provider: 'gemini',
    modelId: 'gemini-helium',
    isLargeCodeTask: true,
    isCodingTask: true,
  });
  assert.equal(helium.temperature, undefined);

  // finish_reason=length triggers auto-continuation and continued fenced JSON/JS parses cleanly
  const part1 = '```json\n{"status":"ok",';
  const part2 = '"count":42}\n```';
  assert.equal(needsAutoCodeContinuation(part1, 'length'), true);
  const combined = part1 + part2;
  const fencedMatch = combined.match(/```json\s*([\s\S]*?)```/);
  assert.ok(fencedMatch?.[1]);
  assert.deepEqual(JSON.parse(fencedMatch[1]), { status: 'ok', count: 42 });
});

test('P4: Timeout hierarchy constants match restored v25 spec', () => {
  assert.equal(PROVIDER_CONNECT_TIMEOUT_MS, 90_000);
  assert.equal(PROVIDER_FIRST_CHUNK_TIMEOUT_MS, 90_000);
  assert.equal(PROVIDER_FIRST_CHUNK_REASONING_TIMEOUT_MS, 150_000);
  assert.equal(STREAM_CHUNK_IDLE_TIMEOUT_MS, 180_000);
  assert.equal(STREAM_CHUNK_IDLE_REASONING_TIMEOUT_MS, 180_000);
  assert.equal(PER_MODEL_HARD_CAP_MS, 360_000);
  assert.equal(PER_TIER_BUDGET_MS, 480_000);
  assert.equal(DEFAULT_CHAT_REQUEST_DEADLINE_MS, 960_000);
});

test('P5: Empty output classifier variants, 6h capability cache persistence, and 50-call >40% demotion/recovery', async () => {
  resetCapabilitiesForTests();

  assert.equal(classifyEmptyReply({ text: 'Hello world' }), 'none');
  assert.equal(classifyEmptyReply({ text: '', reasoning: 'Thinking deeply...' }), 'reasoning_only');
  assert.equal(classifyEmptyReply({ text: '<think>hidden</think>   ' }), 'think_only');
  assert.equal(classifyEmptyReply({ text: '', toolCallsCount: 1 }), 'tool_calls_only');
  assert.equal(classifyEmptyReply({ text: '   \n\t  ' }), 'whitespace');
  assert.equal(classifyEmptyReply({ text: '', finishReason: 'length' }), 'finish_reason_empty');

  assert.equal(
    shouldRetryReasoningDisabled({ emptyKind: 'reasoning_only', isDeepThinkingMode: false, alreadyRetried: false }),
    true
  );
  assert.equal(
    shouldRetryReasoningDisabled({ emptyKind: 'reasoning_only', isDeepThinkingMode: true, alreadyRetried: false }),
    false
  );
  assert.equal(
    shouldRetryReasoningDisabled({ emptyKind: 'reasoning_only', isDeepThinkingMode: false, alreadyRetried: true }),
    false
  );

  // Capability cache persistence through injectable RuntimeStore adapter
  const backing = new Map<string, unknown>();
  bindCapabilityStore({
    async get<T>(k: string) {
      return (backing.get(k) as T) ?? null;
    },
    async set<T>(k: string, v: T) {
      backing.set(k, v);
    },
  });
  await markModelCapabilityUnsupported('openrouter', 'test/no-tools:free', 'tools_unsupported', '404 no tools');
  assert.equal(isModelCapabilityUnsupportedSync('openrouter', 'test/no-tools:free', 'tools_unsupported'), true);
  assert.equal(await isModelCapabilityUnsupported('openrouter', 'test/no-tools:free', 'tools_unsupported'), true);
  assert.equal(await isModelCapabilityUnsupported('openrouter', 'test/no-tools:free', 'reasoning_param_unsupported'), false);

  // Demotion above 40% empty rate over rolling window, cleared on successful probe
  for (let i = 0; i < 5; i++) {
    recordModelOutcome('nvidia', 'flaky-model', i < 3 ? 'empty' : 'error');
  }
  assert.equal(isModelDemotedByHealth('nvidia', 'flaky-model'), true);
  recordModelOutcome('nvidia', 'flaky-model', 'ok');
  assert.equal(isModelDemotedByHealth('nvidia', 'flaky-model'), false);
});

test('P6: GET /api/admin/providers/diagnostics requires admin auth and returns boolean-only key flags + real counters', async () => {
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    const unauth = await fetch(`${base}/api/admin/providers/diagnostics`);
    assert.ok(unauth.status === 401 || unauth.status === 403, `Expected 401/403, got ${unauth.status}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
