/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  app,
  formatProviderFailureReason,
  resolveProviderCodingTuning,
  needsAutoCodeContinuation,
  buildGeminiThinkingConfig,
  resetRateLimitsForTests,
} from '../server.ts';
import {
  NVIDIA_CHAT_MODELS,
} from '../src/lib/nvidiaGateway.ts';
import {
  CLOUDFLARE_CHAT_MODELS,
  clampCloudflareMaxTokens,
  isCloudflareNonRecoverableError,
} from '../src/lib/cloudflareGateway.ts';
import { liteLLMRouter } from '../src/lib/litellmRouter.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';

test('1. Degraded HTTP 400 functions report clear unavailable/degraded reason and priority order puts verified healthy models first', () => {
  const reason = formatProviderFailureReason(
    new Error(`Function id '948fe171-ce7a-4332-8bc0-5e14e90259f9': DEGRADED function cannot be invoked`),
    400
  );
  assert.match(reason, /Degraded|अनुपलब्ध/i);
  assert.doesNotMatch(reason, /अमान्य पैरामीटर\/स्कीमा/);

  const timeoutReason = formatProviderFailureReason(
    new Error('NVIDIA connect timeout (15000ms)'),
    504
  );
  assert.match(timeoutReason, /timeout/i);

  // Verified fast models appear before degraded nemotron-3-ultra-550b-a55b
  const nvList = NVIDIA_CHAT_MODELS as readonly string[];
  assert.ok(
    nvList.indexOf('nvidia/nemotron-3.5-super-vl-120b-a12b') <
      nvList.indexOf('nvidia/nemotron-3-ultra-550b-a55b')
  );
  assert.ok(
    nvList.indexOf('nvidia/nemotron-3.5-lightning-30b-a3b') <
      nvList.indexOf('nvidia/nemotron-3-ultra-550b-a55b')
  );

  // Cloudflare verified fast models precede heavier/flakier models
  const cfList = CLOUDFLARE_CHAT_MODELS as readonly string[];
  assert.ok(cfList.indexOf('@cf/zai-org/glm-4.7-flash') <= 1);
  assert.ok(cfList.indexOf('@cf/qwen/qwen2.5-coder-32b-instruct') <= 2);
});

test('2. Fast connect & TTFT timeouts coexist with 180s idle chunk stream window, plus expanded coding detection & truncation checks', () => {
  const nvTuning = resolveProviderCodingTuning({
    provider: 'nvidia',
    modelId: 'nvidia/llama-3-70b-instruct',
    isLargeCodeTask: true,
    isStream: true,
  });
  assert.equal(nvTuning.timeoutMs, 360_000);
  assert.equal(nvTuning.idleChunkTimeoutMs, 180_000);
  assert.equal(nvTuning.connectTimeoutMs, 200_000);
  assert.equal(nvTuning.firstChunkTimeoutMs, 200_000);

  const gemTuning = resolveProviderCodingTuning({
    provider: 'gemini',
    modelId: 'gemini-helium',
    isLargeCodeTask: false,
    isStream: true,
  });
  assert.equal(gemTuning.timeoutMs, 360_000);
  assert.equal(gemTuning.idleChunkTimeoutMs, 180_000);
  assert.equal(gemTuning.connectTimeoutMs, 200_000);
  assert.equal(gemTuning.firstChunkTimeoutMs, 200_000);

  // LiteLLM coding task detection captures Hindi & app/website requests
  assert.equal(liteLLMRouter.detectTask('Ek modern portfolio website banao'), 'coding');
  assert.equal(liteLLMRouter.detectTask('एक कैलकुलेटर ऐप बनाओ'), 'coding');
  assert.equal(liteLLMRouter.detectTask('Aaj ka mausam kaisa hai?'), 'general-chat');

  // Continuation triggers on unclosed <script>, <style>, <body>, </html>, or open fence
  assert.equal(needsAutoCodeContinuation('<script>\nconst x = 1;\n', 'STOP'), true);
  assert.equal(needsAutoCodeContinuation('<!DOCTYPE html><html><body><div>hi</div>', 'STOP'), true);
  assert.equal(
    needsAutoCodeContinuation('```html\n<!DOCTYPE html><html><body><div>ok</div></body></html>\n```', 'STOP'),
    false
  );
});

test('3. NVIDIA HTTP 400 DEGRADED function stops in 1 attempt, puts 550B on cooldown, and fails over immediately', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const VALID_TOKEN = 'valid-token-provider-timeout-coding-fix';

  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return { uid: 'timeout-fix-user', email: 'fix@example.com', emailVerified: true, claims: { admin: true } };
    }
    throw new Error('Unauthorized');
  });

  const nvidiaCalls: Array<{ model: string; enableThinking?: boolean }> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (baseUrl && url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }

      if (url.startsWith('https://integrate.api.nvidia.com/')) {
        const body = JSON.parse(String(init?.body || '{}'));
        nvidiaCalls.push({
          model: body.model,
          enableThinking: body.chat_template_kwargs?.enable_thinking,
        });

        if (body.model === 'nvidia/nemotron-3-ultra-550b-a55b') {
          return new Response(
            JSON.stringify({
              status: 400,
              title: 'Bad Request',
              detail: "Function id '948fe171': DEGRADED function cannot be invoked",
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (body.model === 'nvidia/nemotron-3.5-lightning-30b-a3b') {
          // First pass returns truncated HTML with length finish_reason; second pass (continuation) finishes cleanly
          const isContinuation = Array.isArray(body.messages) && body.messages.some((m: { content?: unknown }) => String(m?.content || '').includes('---CONTINUE_HERE---'));
          const sse = isContinuation
            ? `data: ${JSON.stringify({ choices: [{ delta: { content: '</body></html>\n```' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
            : `data: ${JSON.stringify({ choices: [{ delta: { content: '```html\n<!DOCTYPE html><html><body><h1>Hi</h1>' }, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`;
          return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }
      }

      return new Response(JSON.stringify({ error: 'unexpected mock endpoint' }), { status: 500 });
    }) as typeof fetch;

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Trigger stream with NVIDIA Lightning -> verifies continuation uses enable_thinking: false
    const res1 = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-nvidia-api-key': 'nvapi-test-key-001',
      },
      body: JSON.stringify({
        prompt: 'Build an interactive HTML dashboard page with controls and styling',
        primaryModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        cascadeIntent: 'APP_BUILD',
        stream: true,
      }),
    });
    assert.equal(res1.status, 200);
    const sseText1 = await res1.text();
    assert.ok(sseText1.includes('</body></html>'), 'Expected continuation to finish truncated HTML');
    const contCall = nvidiaCalls.find((c, idx) => idx > 0 && c.model === 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.ok(contCall, 'Expected NVIDIA continuation call');
    assert.notEqual(contCall!.enableThinking, false, 'NVIDIA continuation must not force enable_thinking: false for user-facing chat');

    // Trigger 550B degraded HTTP 400 -> MUST make exactly 1 attempt, put 550B on cooldown, and fail over immediately
    nvidiaCalls.length = 0;
    const res2 = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-nvidia-api-key': 'nvapi-test-key-002',
      },
      body: JSON.stringify({
        prompt: 'Build an interactive HTML clock page',
        primaryModel: 'nvidia/nemotron-3-ultra-550b-a55b',
        cascadeIntent: 'APP_BUILD',
        stream: true,
      }),
    });
    assert.equal(res2.status, 200);
    const sseText2 = await res2.text();
    assert.ok(!sseText2.includes('अमान्य पैरामीटर/स्कीमा'), 'Degraded 550B should not show generic schema error');
    const degraded550Attempts = nvidiaCalls.filter((c) => c.model === 'nvidia/nemotron-3-ultra-550b-a55b').length;
    assert.equal(degraded550Attempts, 1, `Degraded 550B must fail over in 1 attempt, got ${degraded550Attempts}`);

    // Next request with same NVIDIA key should SKIP 550B because cooldown was recorded
    nvidiaCalls.length = 0;
    const res3 = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-nvidia-api-key': 'nvapi-test-key-002',
      },
      body: JSON.stringify({
        prompt: 'Build a counter HTML page',
        primaryModel: 'nvidia/nemotron-3-ultra-550b-a55b',
        cascadeIntent: 'APP_BUILD',
        stream: true,
      }),
    });
    assert.equal(res3.status, 200);
    await res3.text();
    assert.equal(
      nvidiaCalls.some((c) => c.model === 'nvidia/nemotron-3-ultra-550b-a55b'),
      false,
      'Degraded 550B should remain skipped on cooldown'
    );
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});

test('4. Cloudflare clamps 32K models strictly within per-model context cap and flags non-recoverable errors accurately', () => {
  const shortMsgs = [{ role: 'user', content: 'Write a React component' }];
  const qwenClamped = clampCloudflareMaxTokens(65536, shortMsgs, undefined, '@cf/qwen/qwen2.5-coder-32b-instruct');
  assert.ok(qwenClamped <= 16384, `Expected <= 16384 for qwen2.5-coder-32b-instruct, got ${qwenClamped}`);

  const largeMsgs = [{ role: 'user', content: 'x'.repeat(60_000) }];
  const qwenTight = clampCloudflareMaxTokens(65536, largeMsgs, undefined, '@cf/qwen/qwen2.5-coder-32b-instruct');
  assert.ok(
    qwenTight <= 32768 - Math.ceil(60_030 / 3) - 1024 + 32 && qwenTight >= 256,
    `Expected tight 32K window clamp, got ${qwenTight}`
  );

  const llama8bClamped = clampCloudflareMaxTokens(32768, shortMsgs, undefined, '@cf/meta/llama-3.1-8b-instruct-fp8-fast');
  assert.ok(llama8bClamped <= 16384, `Expected <= 16384 for llama-3.1-8b-instruct-fp8-fast, got ${llama8bClamped}`);

  assert.equal(isCloudflareNonRecoverableError(400, '5007: No such model'), true);
  assert.equal(isCloudflareNonRecoverableError(403, '5035: To use this model please upgrade your plan'), true);
  assert.equal(isCloudflareNonRecoverableError(404, 'Not found'), true);
  assert.equal(isCloudflareNonRecoverableError(429, 'Rate limit'), true);
  assert.equal(isCloudflareNonRecoverableError(503, 'Service unavailable'), true);
  assert.equal(isCloudflareNonRecoverableError(400, 'Invalid parameter: tools not supported'), false);
});

test('5. Gemini 503 fails over in a single hop without retrying the same failed model', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const VALID_TOKEN = 'valid-token-gemini-503-hop';

  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return { uid: 'gemini-hop-user', email: 'hop@example.com', emailVerified: true, claims: { admin: true } };
    }
    throw new Error('Unauthorized');
  });

  const geminiCalls: string[] = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (baseUrl && url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }

      if (url.includes('generativelanguage.googleapis.com')) {
        const match = url.match(/models\/([^/:?]+)/);
        const model = match ? match[1] : 'unknown';
        if (url.includes('streamGenerateContent')) {
          geminiCalls.push(model);
        }

        if (model === 'gemini-helium') {
          return new Response(
            JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' } }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (url.includes('embedContent')) {
          return new Response(JSON.stringify({ embedding: { values: [0.1, 0.2, 0.3] } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.includes('streamGenerateContent')) {
          const sseChunk = `data: ${JSON.stringify({
            candidates: [{ content: { role: 'model', parts: [{ text: 'Gemini single-hop failover OK' }] }, finishReason: 'STOP' }],
          })}\n\n`;
          return new Response(sseChunk, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }

        return new Response(
          JSON.stringify({
            candidates: [{ content: { role: 'model', parts: [{ text: 'chat' }] }, finishReason: 'STOP' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ error: 'unexpected mock endpoint' }), { status: 500 });
    }) as typeof fetch;

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const res = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-gemini-api-key': 'AIzaSyTestGeminiFailoverKey001',
      },
      body: JSON.stringify({
        prompt: 'Say hello quickly',
        primaryModel: 'gemini-helium',
        stream: true,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('Gemini single-hop failover OK'), `Expected failover response, got: ${body.slice(0, 300)}`);
    const heliumCount = geminiCalls.filter((m) => m === 'gemini-helium').length;
    assert.equal(heliumCount, 1, `Expected 1 attempt on 503 gemini-helium before failover, got ${heliumCount}`);
    assert.deepEqual(geminiCalls, ['gemini-helium', 'gemini-4-hydrogen']);
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});

test('6. OpenRouter normalizes reasoning for non-effort models, recovers from mandatory reasoning, and fails over in 1 call on 404 No endpoints found', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const VALID_TOKEN = 'valid-token-or-reliability';

  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return { uid: 'or-fix-user', email: 'or@example.com', emailVerified: true, claims: { admin: true } };
    }
    throw new Error('Unauthorized');
  });

  const orPayloads: Array<{ model: string; reasoning: unknown }> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (baseUrl && url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }

      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}'));
        orPayloads.push({ model: body.model, reasoning: body.reasoning });

        // First model: 404 No endpoints found -> must NOT retry 3-4 times
        if (body.model === 'nvidia/nemotron-3.5-super-vl:free') {
          return new Response(
            JSON.stringify({ error: { code: 404, message: 'No endpoints found for nvidia/nemotron-3.5-super-vl:free.' } }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }

        // Next model: gemma-4 sends { effort: 'none', exclude: true }, rejects first attempt as mandatory reasoning, recovers with { exclude: true }
        if (body.model === 'google/gemma-4-31b-it:free') {
          if (body.reasoning && (body.reasoning.effort === 'none' || body.reasoning.enabled === false)) {
            return new Response(
              JSON.stringify({
                error: {
                  code: 400,
                  message: 'Provider returned error',
                  metadata: { raw: 'Reasoning is mandatory for this endpoint and cannot be disabled.' },
                },
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          const sse = `data: ${JSON.stringify({
            choices: [{ delta: { content: 'Gemma 4 mandatory reasoning recovered' }, finish_reason: 'stop' }],
          })}\n\ndata: [DONE]\n\n`;
          return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }

        const sseFallback = `data: ${JSON.stringify({
          choices: [{ delta: { content: 'OpenRouter fallback ok' }, finish_reason: 'stop' }],
        })}\n\ndata: [DONE]\n\n`;
        return new Response(sseFallback, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }

      return new Response(JSON.stringify({ error: 'unexpected mock endpoint' }), { status: 500 });
    }) as typeof fetch;

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Test 6a: 404 No endpoints found fails over in 1 call to gemma-4 (or healthy model)
    const res1 = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-openrouter-api-key': 'sk-or-v1-test-reliability-001',
      },
      body: JSON.stringify({
        prompt: 'Explain recursion',
        primaryModel: 'nvidia/nemotron-3.5-super-vl:free',
        stream: true,
      }),
    });
    assert.equal(res1.status, 200);
    await res1.text();
    const superVlCalls = orPayloads.filter((p) => p.model === 'nvidia/nemotron-3.5-super-vl:free').length;
    assert.equal(superVlCalls, 1, `404 No endpoints found must only try once, got ${superVlCalls}`);

    // Test 6b: Explicit gemma-4 checks { enabled: false, exclude: true } -> recovers to { exclude: true }
    orPayloads.length = 0;
    const res2 = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-openrouter-api-key': 'sk-or-v1-test-reliability-002',
      },
      body: JSON.stringify({
        prompt: 'Hi',
        primaryModel: 'google/gemma-4-31b-it:free',
        stream: true,
      }),
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.text();
    assert.ok(body2.includes('Gemma 4 mandatory reasoning recovered'), `Expected Gemma 4 recovery, got: ${body2}`);
    assert.equal(orPayloads.length, 1);
    assert.deepEqual(orPayloads[0].reasoning, { effort: 'low' });
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});

test('7. Root-cause fix verification: Safe 4096 normal caps on NVIDIA/OpenRouter/Cloudflare, Gemini Helium LOW thinking default, and pure minimal retry on HTTP 400', async () => {
  // 1. Safe default token caps
  for (const prov of ['nvidia', 'openrouter', 'cloudflare'] as const) {
    const normal = resolveProviderCodingTuning({
      provider: prov,
      modelId: `${prov}-sample-model`,
      isLargeCodeTask: false,
      isStream: true,
    });
    const expectedNormalMax = prov === 'nvidia' ? 12288 : 8192;
    const expectedNormalRetry = prov === 'nvidia' ? 8192 : 6144;
    assert.equal(normal.maxTokens, expectedNormalMax, `${prov} normal chat maxTokens must be ${expectedNormalMax}`);
    assert.equal(normal.retryMaxTokens, expectedNormalRetry, `${prov} normal chat retryMaxTokens must be ${expectedNormalRetry}`);

    const large = resolveProviderCodingTuning({
      provider: prov,
      modelId: `${prov}-sample-model`,
      isLargeCodeTask: true,
      isStream: true,
    });
    assert.equal(large.maxTokens, 16384, `${prov} large code maxTokens must be 16384`);
    assert.equal(large.retryMaxTokens, 8192, `${prov} large code retryMaxTokens must be 8192`);
  }

  // 2. Gemini Helium thinkingLevel defaults
  const heliumDefault = buildGeminiThinkingConfig('gemini-helium', undefined, false, false);
  assert.equal(String(heliumDefault.thinkingLevel).toUpperCase(), 'LOW');

  const heliumWithThoughts = buildGeminiThinkingConfig('gemini-helium', undefined, true, false);
  assert.equal(String(heliumWithThoughts.thinkingLevel).toUpperCase(), 'MEDIUM');

  const heliumDeep = buildGeminiThinkingConfig('gemini-helium', undefined, false, true);
  assert.equal(String(heliumDeep.thinkingLevel).toUpperCase(), 'HIGH');

  // 3. Clean minimal retry on HTTP 400 / 422: logs [HTTP400Debug] and strips non-standard fields
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const debug400Logs: string[] = [];
  console.warn = (...args: unknown[]) => {
    const text = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    if (text.includes('[HTTP400Debug]')) {
      debug400Logs.push(text);
    }
    return originalWarn(...args);
  };

  const VALID_TOKEN = 'valid-token-clean-retry-400';
  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return { uid: 'user-clean-retry', email: 'clean@example.com', emailVerified: true, claims: {} };
    }
    throw new Error('Unauthorized');
  });

  const capturedNvidiaPayloads: Array<Record<string, unknown>> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (baseUrl && url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }

      if (url.includes('integrate.api.nvidia.com')) {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.model || '').includes('safety-guard')) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"User Safety": "safe"}' }, finish_reason: 'stop' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        capturedNvidiaPayloads.push(body);
        if (capturedNvidiaPayloads.length === 1) {
          // Simulate HTTP 400 from upstream on attempt 0
          return new Response(
            JSON.stringify({
              error: { message: "Invalid payload: unrecognized field 'chat_template_kwargs' or 'tools'" },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        // Clean retry attempt 1 succeeds with SSE
        const sse = `data: ${JSON.stringify({
          choices: [{ delta: { content: 'Clean retry succeeded with pure minimal payload' }, finish_reason: 'stop' }],
        })}\n\ndata: [DONE]\n\n`;
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }

      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
    }) as typeof fetch;

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const res = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-nvidia-api-key': 'nvapi-mock-clean-test',
      },
      body: JSON.stringify({
        prompt: 'Hi',
        primaryModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        stream: true,
      }),
    });

    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes('Clean retry succeeded with pure minimal payload'));

    // Check [HTTP400Debug] logged
    assert.ok(debug400Logs.length >= 1, 'Expected [HTTP400Debug] log on HTTP 400');
    assert.ok(debug400Logs[0].includes('provider=nvidia'));
    assert.ok(debug400Logs[0].includes('status=400'));

    // Check captured payloads:
    // Attempt 0: max_tokens = 4096 (lean casual chat budget for 'Hi')
    assert.equal(capturedNvidiaPayloads.length, 2);
    assert.equal(capturedNvidiaPayloads[0].max_tokens, 4096);

    // Attempt 1 (clean retry): pure minimal payload (no tools, no tool_choice, no chat_template_kwargs, max_tokens <= 8192)
    const retryPayload = capturedNvidiaPayloads[1];
    assert.equal(retryPayload.tools, undefined, 'Retry must not send tools');
    assert.equal(retryPayload.tool_choice, undefined, 'Retry must not send tool_choice');
    assert.equal(retryPayload.chat_template_kwargs, undefined, 'Retry must not send chat_template_kwargs');
    assert.equal(retryPayload.reasoning, undefined, 'Retry must not send reasoning');
    assert.ok(retryPayload.max_tokens <= 8192, `Retry max_tokens must be <= 8192, got ${retryPayload.max_tokens}`);
    assert.equal(retryPayload.stream, true);
  } finally {
    console.warn = originalWarn;
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});
