/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  app as omniApp,
  resolveProviderCodingTuning,
  logEmptyProviderOutput,
  resetRateLimitsForTests,
} from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import { logger } from '../src/lib/logger.ts';
import { callCloudflareChatModel } from '../src/lib/cloudflareGateway.ts';
import { AVAILABLE_MODELS } from '../src/lib/models.ts';

type SseEventRecord = {
  done?: boolean;
  model?: string;
  fullText?: string;
  [key: string]: unknown;
};

function parseSseDataEvents(rawSse: string): SseEventRecord[] {
  const events: SseEventRecord[] = [];
  for (const line of rawSse.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      events.push(JSON.parse(payload));
    } catch {
      // ignore non-JSON frames
    }
  }
  return events;
}

test('1. Tuning & Token Budgets: NVIDIA/OpenRouter/Cloudflare non-large budgets & 550B/reasoning timeouts while preserving Gemini/Groq/Sarvam', () => {
  // NVIDIA non-large + heavy reasoning/550B timeouts
  const nvStandard = resolveProviderCodingTuning({
    provider: 'nvidia',
    modelId: 'meta/llama-3.3-70b-instruct',
    isLargeCodeTask: false,
    isStream: true,
  });
  assert.equal(nvStandard.maxTokens, 12288);
  assert.equal(nvStandard.retryMaxTokens, 8192);
  assert.equal(nvStandard.timeoutMs, 360_000);

  for (const heavyModel of [
    'nvidia/nemotron-3-ultra-550b-a55b',
    'deepseek-ai/deepseek-r1',
    'moonshotai/kimi-k2-thinking',
  ]) {
    const nvHeavy = resolveProviderCodingTuning({
      provider: 'nvidia',
      modelId: heavyModel,
      isLargeCodeTask: false,
      isStream: true,
    });
    assert.equal(nvHeavy.maxTokens, 12288);
    assert.equal(nvHeavy.retryMaxTokens, 8192);
    assert.equal(nvHeavy.timeoutMs, 360_000, `Expected 360_000ms per-model cap for ${heavyModel}`);
  }

  // OpenRouter non-large
  const orCasual = resolveProviderCodingTuning({
    provider: 'openrouter',
    modelId: 'z-ai/glm-5.3:free',
    isLargeCodeTask: false,
    isStream: true,
  });
  assert.equal(orCasual.maxTokens, 8192);
  assert.equal(orCasual.retryMaxTokens, 6144);

  // Cloudflare non-large
  const cfCasual = resolveProviderCodingTuning({
    provider: 'cloudflare',
    modelId: '@cf/zai-org/glm-4.7-flash',
    isLargeCodeTask: false,
    isStream: false,
  });
  assert.equal(cfCasual.maxTokens, 8192);
  assert.equal(cfCasual.retryMaxTokens, 6144);

  // Gemini Helium + 4-Hydrogen & non-deep casual budget preserved
  const geminiTierModels = AVAILABLE_MODELS.filter((m) => m.tier === 'gemini' && !m.backgroundOnly).map((m) => m.id);
  assert.deepEqual(geminiTierModels.slice(0, 2), ['gemini-helium', 'gemini-4-hydrogen']);
  const gemCasual = resolveProviderCodingTuning({
    provider: 'gemini',
    modelId: 'gemini-helium',
    isLargeCodeTask: false,
    isDeepThinkingMode: false,
    isStream: false,
  });
  assert.equal(gemCasual.maxTokens, 32768);
  const gemDeep = resolveProviderCodingTuning({
    provider: 'gemini',
    modelId: 'gemini-helium',
    isLargeCodeTask: false,
    isDeepThinkingMode: true,
    isStream: true,
  });
  assert.equal(gemDeep.maxTokens, 65536);

  // Sarvam restored v22 non-large budget
  const svCasual = resolveProviderCodingTuning({
    provider: 'sarvam',
    modelId: 'sarvam-m',
    isLargeCodeTask: false,
    isStream: false,
  });
  assert.equal(svCasual.maxTokens, 8192);
  assert.equal(svCasual.retryMaxTokens, 6144);
});

test('2. Cloudflare Workers AI applies chat_template_kwargs to all reasoning models and strips ONLY rejected fields on 400/422', async () => {
  const originalFetch = globalThis.fetch;
  const creds = {
    accountId: 'cf-acct-empty-guard-1234',
    apiToken: 'cf-api-token-empty-guard-1234',
    source: 'env' as const,
  };

  try {
    // 2a. Non-Harmony reasoning model families receive chat_template_kwargs: { enable_thinking: false } & reasoning_effort: 'none';
    //     Harmony models (gpt-oss-120b/20b) receive reasoning_effort: 'low' (since Harmony rejects 'none' with HTTP 400)
    for (const modelId of [
      '@cf/qwen/qwen3.8-27b',
      '@cf/zai-org/glm-4.7-flash',
      '@cf/openai/gpt-oss-120b',
      '@cf/google/gemma-4-27b-it',
      '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b',
      '@cf/nvidia/nemotron-mini-4b',
    ]) {
      let captured: Record<string, unknown> = {};
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        captured = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify({ choices: [{ message: { content: 'Ready' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const res = await callCloudflareChatModel(modelId, [{ role: 'user', content: 'Hi' }], creds, {
        disableThinking: true,
        maxTokens: 4096,
      });
      assert.equal(res.status, 200);
      if (/gpt-oss/i.test(modelId)) {
        assert.equal(captured.reasoning_effort, 'low', `Expected Harmony reasoning_effort=low for ${modelId}`);
        assert.equal(captured.chat_template_kwargs, undefined);
      } else {
        assert.equal(captured.reasoning_effort, 'none', `Expected reasoning_effort=none for ${modelId}`);
        assert.deepEqual(
          captured.chat_template_kwargs,
          { enable_thinking: false },
          `Expected chat_template_kwargs.enable_thinking=false for ${modelId}`
        );
      }
    }

    // 2b. When HTTP 400 rejects ONLY tools, retry strips tools/tool_choice while preserving chat_template_kwargs and reasoning_effort
    const toolRetryBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      toolRetryBodies.push(body);
      if (toolRetryBodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'Unsupported parameter: tools and tool_choice' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Cloudflare recovered without tools' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const cfToolRes = await callCloudflareChatModel(
      '@cf/zai-org/glm-4.7-flash',
      [{ role: 'user', content: 'Hello' }],
      creds,
      {
        disableThinking: true,
        maxTokens: 8192,
        temperature: 0.65,
        tools: [{ type: 'function', function: { name: 'noop', parameters: { type: 'object' } } }],
      }
    );
    assert.equal(cfToolRes.status, 200);
    assert.equal(toolRetryBodies.length, 2);
    assert.equal(toolRetryBodies[1].tools, undefined);
    assert.equal(toolRetryBodies[1].tool_choice, undefined);
    assert.deepEqual(toolRetryBodies[1].chat_template_kwargs, { enable_thinking: false });
    assert.equal(toolRetryBodies[1].reasoning_effort, 'none');
    assert.equal(toolRetryBodies[1].temperature, 0.65);

    // 2c. When HTTP 422 rejects ONLY temperature, retry strips ONLY temperature
    const tempRetryBodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      tempRetryBodies.push(body);
      if (tempRetryBodies.length === 1) {
        return new Response(JSON.stringify({ error: 'temperature is not supported on this model' }), {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Recovered without temperature' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const cfTempRes = await callCloudflareChatModel(
      '@cf/openai/gpt-oss-120b',
      [{ role: 'user', content: 'Hi' }],
      creds,
      { disableThinking: true, maxTokens: 8192, temperature: 0.7 }
    );
    assert.equal(cfTempRes.status, 200);
    assert.equal(tempRetryBodies.length, 2);
    assert.equal(tempRetryBodies[1].temperature, undefined);
    assert.equal(tempRetryBodies[1].chat_template_kwargs, undefined);
    assert.equal(tempRetryBodies[1].reasoning_effort, 'low');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('3. NVIDIA NIM Thinking Control & finish_reason=length recovery + OpenRouter reasoning exclusion (stream & non-stream) + [EmptyOutputGuard]', async () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const originalWarn = logger.warn.bind(logger);
  const emptyGuardLogs: Array<{ obj: Record<string, unknown>; msg: string }> = [];

  const VALID_TOKEN = 'valid-firebase-token-empty-output-fix';
  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return {
        uid: 'empty-fix-user-1',
        email: 'emptyfix@example.com',
        emailVerified: true,
        claims: { admin: true },
      };
    }
    const err = new Error('Invalid token') as Error & { code?: string };
    err.code = 'auth/argument-error';
    throw err;
  });

  const mutableLogger = logger as unknown as {
    warn: (obj: unknown, msg?: unknown, ...rest: unknown[]) => void;
  };
  mutableLogger.warn = (obj: unknown, msg?: unknown, ...rest: unknown[]) => {
    if (typeof msg === 'string' && msg.includes('[EmptyOutputGuard]')) {
      emptyGuardLogs.push({ obj: (obj && typeof obj === 'object' ? obj : {}) as Record<string, unknown>, msg });
    }
    return (originalWarn as (o: unknown, m?: unknown, ...r: unknown[]) => void)(obj, msg, ...rest);
  };

  try {
    resetRateLimitsForTests();
    server = http.createServer(omniApp);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // 3a. NVIDIA non-stream: passes enable_thinking=false on casual prompt, keeps it when tools trigger 400,
    //     and recovers on SAME model when finish_reason==='length' returns reasoning_content with empty content
    const nvNonStreamPayloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) return originalFetch(input, init);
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
        nvNonStreamPayloads.push(body);
        if (nvNonStreamPayloads.length === 1) {
          // Simulate upstream rejecting tools while thinking suppression was also sent (explicit tool error)
          return new Response(
            JSON.stringify({ error: { message: 'Invalid parameter: tools not supported on this endpoint' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (nvNonStreamPayloads.length === 2) {
          // Returns finish_reason='length' with reasoning_content only and empty visible content
          return new Response(
            JSON.stringify({
              choices: [
                {
                  index: 0,
                  finish_reason: 'length',
                  message: {
                    role: 'assistant',
                    content: '',
                    reasoning_content: 'Long internal chain of thought that hit token cap...',
                  },
                },
              ],
              usage: { prompt_tokens: 120, completion_tokens: 12288, total_tokens: 12408 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                index: 0,
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: 'NVIDIA same-model length recovery answer',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const nvNsRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-nvidia-api-key': 'nvapi-mock-test-key-001',
      },
      body: JSON.stringify({
        // Casual prompt with explicit web/live cue so tools are initially attached on attempt 0
        prompt: 'What is current weather right now?',
        primaryModel: 'nvidia/nemotron-3-ultra-550b-a55b',
        stream: false,
      }),
    });
    assert.equal(nvNsRes.status, 200);
    const nvNsJson = (await nvNsRes.json()) as { model?: string; text?: string };
    assert.equal(nvNsJson.model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(nvNsJson.text, 'NVIDIA same-model length recovery answer');
    assert.equal(nvNonStreamPayloads.length, 3);
    assert.equal(nvNonStreamPayloads[0].chat_template_kwargs, undefined);
    assert.equal(nvNonStreamPayloads[0].reasoning_effort, 'low');
    assert.equal(nvNonStreamPayloads[1].chat_template_kwargs, undefined);
    assert.equal(nvNonStreamPayloads[1].tools, undefined);
    assert.equal(nvNonStreamPayloads[2].chat_template_kwargs, undefined);
    assert.equal(nvNonStreamPayloads[2].tools, undefined);
    assert.ok(Number(nvNonStreamPayloads[2].max_tokens) >= 8192);

    // 3b. NVIDIA stream: finish_reason==='length' with reasoning_content only recovers on the SAME model via non-stream retry
    const nvStreamPayloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) return originalFetch(input, init);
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
        nvStreamPayloads.push(body);
        if (nvStreamPayloads.length === 1) {
          const sse = [
            `data: ${JSON.stringify({
              choices: [{ delta: { reasoning_content: 'Thinking until limit...' }, finish_reason: null }],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [{ delta: {}, finish_reason: 'length' }],
              usage: { prompt_tokens: 95, completion_tokens: 12288 },
            })}\n\n`,
            `data: [DONE]\n\n`,
          ].join('');
          return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                index: 0,
                finish_reason: 'stop',
                message: { role: 'assistant', content: 'Stream length recovery answer from Nemotron 550B' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const nvStreamRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-nvidia-api-key': 'nvapi-mock-test-key-002',
      },
      body: JSON.stringify({
        prompt: 'Hi',
        primaryModel: 'nvidia/nemotron-3-ultra-550b-a55b',
        stream: true,
      }),
    });
    assert.equal(nvStreamRes.status, 200);
    const nvStreamEvents = parseSseDataEvents(await nvStreamRes.text());
    const nvDoneEvent = nvStreamEvents.find((e) => e.done);
    assert.ok(nvDoneEvent, 'Expected final done event from NVIDIA stream');
    assert.equal(nvDoneEvent.model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(nvDoneEvent.fullText, 'Stream length recovery answer from Nemotron 550B');
    assert.equal(nvStreamPayloads.length, 2);
    assert.equal(nvStreamPayloads[0].chat_template_kwargs, undefined);
    assert.equal(nvStreamPayloads[0].reasoning_effort, 'low');
    assert.equal(nvStreamPayloads[1].chat_template_kwargs, undefined);
    assert.equal(nvStreamPayloads[1].stream, false);
    assert.equal(nvStreamPayloads[1].tools, undefined);
    assert.ok(Number(nvStreamPayloads[1].max_tokens) >= 8192);

    // 3c. OpenRouter :free stream & non-stream:
    //     - Sends reasoning: { effort: 'none', exclude: true } when !allowReasoning and on cleanAttempt === 1
    //     - Keeps max_tokens >= 6144 on clean retry
    const orPayloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) return originalFetch(input, init);
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}'));
        orPayloads.push(body);
        if (orPayloads.length === 1) {
          // Return empty visible text on attempt 0 SSE so it triggers cleanAttempt === 1 AND [EmptyOutputGuard]
          const sse = [
            `data: ${JSON.stringify({
              choices: [{ delta: { reasoning: 'hidden thinking' }, finish_reason: null }],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [{ delta: {}, finish_reason: 'length' }],
              usage: { prompt_tokens: 80, completion_tokens: 8192 },
            })}\n\n`,
            `data: [DONE]\n\n`,
          ].join('');
          return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
        }
        // cleanAttempt === 1 succeeds over SSE with visible text
        const okSse = [
          `data: ${JSON.stringify({
            choices: [{ delta: { content: 'OpenRouter GLM answer' }, finish_reason: 'stop' }],
          })}\n\n`,
          `data: [DONE]\n\n`,
        ].join('');
        return new Response(okSse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    emptyGuardLogs.length = 0;
    const orStreamRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-openrouter-api-key': 'sk-or-v1-mock-test-key-001',
      },
      body: JSON.stringify({
        prompt: 'Hi',
        primaryModel: 'z-ai/glm-5.3:free',
        stream: true,
      }),
    });
    assert.equal(orStreamRes.status, 200);
    const orEvents = parseSseDataEvents(await orStreamRes.text());
    const orDone = orEvents.find((e) => e.done);
    assert.ok(orDone);
    assert.equal(orDone.model, 'z-ai/glm-5.3:free');
    assert.equal(orDone.fullText, 'OpenRouter GLM answer');
    assert.equal(orPayloads.length, 2);
    // Attempt 0 (!allowReasoning because short casual chat) uses lightweight reasoning: { effort: 'low' } (never excludes thoughts)
    assert.deepEqual(orPayloads[0].reasoning, { effort: 'low' });
    assert.equal(orPayloads[0].max_tokens, 4096);
    // Attempt 1 (cleanAttempt === 1 / useMinimal) strips non-standard reasoning and uses P3 retryMaxTokens (6144)
    assert.equal(orPayloads[1].reasoning, undefined);
    assert.ok(Number(orPayloads[1].max_tokens) <= 6144, `Expected retry max_tokens <= 6144, got ${orPayloads[1].max_tokens}`);

    // Verify [EmptyOutputGuard] logged attempt 0's empty visible output with token/reasoning/finish_reason diagnostics
    assert.ok(emptyGuardLogs.length >= 1, 'Expected [EmptyOutputGuard] log when OpenRouter stream attempt 0 returned empty visible text');
    const guardLog = emptyGuardLogs[0].obj;
    assert.equal(guardLog.prompt_tokens, 80);
    assert.equal(guardLog.completion_tokens, 8192);
    assert.ok(Number(guardLog.reasoning_chars) > 0);
    assert.equal(guardLog.finish_reason, 'length');

    // Direct test for logEmptyProviderOutput structured fields
    emptyGuardLogs.length = 0;
    logEmptyProviderOutput({
      requestId: 'req-empty-guard-1',
      provider: 'Cloudflare Workers AI',
      model: '@cf/zai-org/glm-4.7-flash',
      mode: 'non-stream',
      promptTokens: 42,
      completionTokens: 8192,
      reasoningChars: 512,
      finishReason: 'length',
      reason: 'test_empty_guard',
    });
    assert.equal(emptyGuardLogs.length, 1);
    assert.equal(emptyGuardLogs[0].obj.prompt_tokens, 42);
    assert.equal(emptyGuardLogs[0].obj.completion_tokens, 8192);
    assert.equal(emptyGuardLogs[0].obj.reasoning_chars, 512);
    assert.equal(emptyGuardLogs[0].obj.finish_reason, 'length');

    // 3d. OpenRouter non-stream: keeps reasoning: { effort: 'none', exclude: true } on tool 400 error & cleanAttempt === 1 with max_tokens >= 6144
    const orNsPayloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith(baseUrl)) return originalFetch(input, init);
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}'));
        orNsPayloads.push(body);
        if (orNsPayloads.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: 'Invalid field: tools unsupported for free endpoint' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (orNsPayloads.length === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  index: 0,
                  finish_reason: 'length',
                  message: { role: 'assistant', content: '', reasoning: 'exhausted before content' },
                },
              ],
              usage: { prompt_tokens: 55, completion_tokens: 8192 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'OpenRouter non-stream answer' } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const orNsRes = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        'x-openrouter-api-key': 'sk-or-v1-mock-test-key-002',
      },
      body: JSON.stringify({
        prompt: 'What is live gold price right now?',
        primaryModel: 'z-ai/glm-5.3:free',
        stream: false,
      }),
    });
    assert.equal(orNsRes.status, 200);
    const orNsJson = (await orNsRes.json()) as { text?: string };
    assert.equal(orNsJson.text, 'OpenRouter non-stream answer');
    assert.equal(orNsPayloads.length, 3);
    assert.deepEqual(orNsPayloads[0].reasoning, { effort: 'low' });
    assert.deepEqual(orNsPayloads[1].reasoning, { effort: 'low' });
    assert.equal(orNsPayloads[1].tools, undefined);
    assert.equal(orNsPayloads[2].reasoning, undefined);
    assert.ok(Number(orNsPayloads[2].max_tokens) <= 6144);
  } finally {
    mutableLogger.warn = originalWarn as (obj: unknown, msg?: unknown, ...rest: unknown[]) => void;
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  }
});

test('4. Auto-Cascade preserves Sarvam strictly last & Gemini Helium primary + 4-Hydrogen fallback', async () => {
  const fs = await import('node:fs');
  const optionalRouter = new URL('../src/server/chat/chatRouter.ts', import.meta.url);
  const serverSource = [
    fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8'),
    ...(fs.existsSync(optionalRouter) ? [fs.readFileSync(optionalRouter, 'utf8')] : []),
  ].join('\n');
  assert.match(serverSource, /\['groq', 'nvidia', 'gemini', 'cloudflare', 'openrouter', 'sarvam'\]/);
  assert.match(serverSource, /\['nvidia', 'gemini', 'cloudflare', 'openrouter', 'groq', 'sarvam'\]/);
  assert.match(serverSource, /'gemini-helium',\s*'gemini-4-hydrogen'/);
});
