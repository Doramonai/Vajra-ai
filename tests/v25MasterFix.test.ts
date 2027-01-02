/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import {
  app,
  server as appServer,
  createThinkTagFilter,
  createOpenAiCompatStreamThinkRouter,
  resolveProviderCodingTuning,
  STREAM_CHUNK_IDLE_TIMEOUT_MS,
  DEFAULT_CHAT_REQUEST_DEADLINE_MS,
  resetRateLimitsForTests,
} from '../server.ts';
import {
  stripLeakedLeadingThought,
  stripReasoningTags,
} from '../src/lib/modelResponseValidator.ts';
import {
  CLOUDFLARE_CONTEXT_CAP,
  getCloudflareModelMaxOutputCap,
} from '../src/lib/cloudflareGateway.ts';
import { NVIDIA_CHAT_MODELS } from '../src/lib/nvidiaGateway.ts';
import {
  AVAILABLE_MODELS,
  resolveModelProviderCompatibility,
} from '../src/lib/models.ts';
import { createStreamingSecretRedactor } from '../src/lib/securityShield.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';

test('v25-1. Leaked thought deduplication strips duplicated reasoning and all reasoning tag wrappers', () => {
  // Direct helper check (exact Hindi leak reproduction from prompt)
  const leakedThought = 'User repeats hi. Just respond again friendly.';
  const leakedContent = 'User repeats hi. Just respond again friendly.नमस्ते! मैं वज्र हूँ।';
  assert.equal(
    stripLeakedLeadingThought(leakedContent, leakedThought),
    'नमस्ते! मैं वज्र हूँ।'
  );

  // Final-line / final-sentence leak check
  const multiLineThought = 'Analyze intent.\nUser repeats hi. Just respond again friendly.';
  assert.equal(
    stripLeakedLeadingThought('Just respond again friendly.\n\nनमस्ते! मैं वज्र हूँ।', multiLineThought),
    'नमस्ते! मैं वज्र हूँ।'
  );

  // Streaming router check with delta.reasoning + delta.content split across chunks
  const capturedThoughts: string[] = [];
  const capturedTexts: string[] = [];
  const router = createOpenAiCompatStreamThinkRouter({
    secretRedactor: createStreamingSecretRedactor(),
    onThought: (t) => capturedThoughts.push(t),
    onText: (x) => capturedTexts.push(x),
  });
  router.pushPayload({
    choices: [{ delta: { reasoning: leakedThought } }],
  });
  router.pushPayload({
    choices: [{ delta: { content: 'User repeats hi. ' } }],
  });
  router.pushPayload({
    choices: [{ delta: { content: 'Just respond again friendly.नमस्ते! मैं वज्र हूँ।' } }],
  });
  router.flush();

  assert.equal(capturedThoughts.join(''), leakedThought);
  assert.equal(capturedTexts.join(''), 'नमस्ते! मैं वज्र हूँ।');

  // Expanded reasoning tag wrapper filter check (<thought>, <analysis>, <reasoning>, <internal_thought>, <chain_of_thought>, unclosed)
  const samples = [
    { input: '<thought>Secret plan</thought>नमस्ते!', expectedThought: 'Secret plan', expectedText: 'नमस्ते!' },
    { input: '<ANALYSIS>Deep check</analysis>Final reply', expectedThought: 'Deep check', expectedText: 'Final reply' },
    { input: '<reasoning>Step 1</reasoning>Answer A', expectedThought: 'Step 1', expectedText: 'Answer A' },
    { input: '<internal_thought>Draft</internal_thought>Answer B', expectedThought: 'Draft', expectedText: 'Answer B' },
    { input: '<chain_of_thought>CoT</chain_of_thought>Answer C', expectedThought: 'CoT', expectedText: 'Answer C' },
    { input: 'Hello <thought>Unclosed reasoning tail', expectedThought: 'Unclosed reasoning tail', expectedText: 'Hello ' },
  ];
  for (const s of samples) {
    const f = createThinkTagFilter();
    const out1 = f.push(s.input);
    const out2 = f.flush();
    assert.equal(`${out1.thoughts}${out2.thoughts}`, s.expectedThought);
    assert.equal(`${out1.texts}${out2.texts}`, s.expectedText);
  }
  assert.equal(
    stripReasoningTags('<thought>x</thought><analysis>y</analysis>Clean').trim(),
    'Clean'
  );
});

test('v25-2. Timeout hierarchy strictly satisfies connect <= firstChunk < timeout < requestDeadline < server.requestTimeout and >= 60s', () => {
  assert.equal(STREAM_CHUNK_IDLE_TIMEOUT_MS, 180_000);
  assert.equal(DEFAULT_CHAT_REQUEST_DEADLINE_MS, 1_800_000);
  assert.equal(appServer.requestTimeout, 1_890_000);
  assert.ok(DEFAULT_CHAT_REQUEST_DEADLINE_MS < appServer.requestTimeout);

  const providers = ['gemini', 'nvidia', 'openrouter', 'cloudflare', 'sarvam', 'groq'] as const;
  for (const provider of providers) {
    for (const isLargeCodeTask of [false, true]) {
      for (const isDeepThinkingMode of [false, true]) {
        const t = resolveProviderCodingTuning({
          provider,
          modelId: `${provider}-test`,
          isLargeCodeTask,
          isDeepThinkingMode,
          isStream: true,
        });
        assert.ok(
          t.connectTimeoutMs >= 60_000,
          `${provider} connectTimeoutMs (${t.connectTimeoutMs}) must be >= 60_000`
        );
        assert.ok(
          t.firstChunkTimeoutMs >= 60_000,
          `${provider} firstChunkTimeoutMs (${t.firstChunkTimeoutMs}) must be >= 60_000`
        );
        assert.ok(
          t.connectTimeoutMs <= t.firstChunkTimeoutMs,
          `${provider} connectTimeoutMs <= firstChunkTimeoutMs failed`
        );
        assert.ok(
          t.firstChunkTimeoutMs < t.timeoutMs,
          `${provider} firstChunkTimeoutMs < timeoutMs failed`
        );
        assert.ok(
          t.timeoutMs < DEFAULT_CHAT_REQUEST_DEADLINE_MS,
          `${provider} timeoutMs < DEFAULT_CHAT_REQUEST_DEADLINE_MS failed`
        );
        assert.ok(
          DEFAULT_CHAT_REQUEST_DEADLINE_MS < appServer.requestTimeout,
          `DEFAULT_CHAT_REQUEST_DEADLINE_MS < server.requestTimeout failed`
        );
      }
    }
  }
});

test('v25-3. Zero active gemini-4-helium references remain; safe redirect alias maps to gemini-helium', () => {
  assert.equal(
    AVAILABLE_MODELS.some((m) => m.id === 'gemini-4-helium'),
    false
  );
  // Kept Gemini models remain intact
  for (const kept of [
    'gemini-3-flash-preview',
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
  ]) {
    assert.equal(
      AVAILABLE_MODELS.some((m) => m.id === kept),
      true,
      `Expected kept model ${kept} to remain active`
    );
  }
  assert.equal(resolveModelProviderCompatibility('gemini-4-helium').normalizedId, 'gemini-helium');
  assert.equal(resolveModelProviderCompatibility('gemini-3.6-flash').normalizedId, 'gemini-3.6-flash');

  // Verify no stray active references in server.ts or src/lib/litellmRouter.ts
  const root = path.resolve(import.meta.dirname, '..');
  for (const rel of ['server.ts', 'src/lib/litellmRouter.ts']) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(
      content.includes('gemini-4-helium'),
      false,
      `Unexpected gemini-4-helium reference found in ${rel}`
    );
  }
});

test('v25-4. Cloudflare A4B and gpt-oss output caps are 16384 and context cap remains 131072', () => {
  assert.equal(CLOUDFLARE_CONTEXT_CAP, 131_072);
  assert.equal(getCloudflareModelMaxOutputCap('@cf/google/gemma-4-26b-a4b-it'), 16_384);
  assert.equal(getCloudflareModelMaxOutputCap('@cf/openai/gpt-oss-120b'), 16_384);
  assert.equal(getCloudflareModelMaxOutputCap('@cf/openai/gpt-oss-20b'), 16_384);
});

test('v25-5. Kimi K3.1 Pro sends reasoning_effort=low on normal chat and strips it on HTTP 400/422; Groq gpt-oss sends include_reasoning=false and retries cleanly', async () => {
  let srv: http.Server | null = null;
  let baseUrl = '';
  const originalFetch = globalThis.fetch;
  const VALID_TOKEN = 'valid-token-v25-kimi-groq';

  setFirebaseTokenVerifierForTests(async (tok: string) => {
    if (tok === VALID_TOKEN) {
      return { uid: 'v25-test-user', email: 'v25@example.com', emailVerified: true, claims: { admin: true } };
    }
    throw new Error('Unauthorized');
  });

  const nvBodies: Array<Record<string, unknown>> = [];
  const groqBodies: Array<Record<string, unknown>> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (baseUrl && url.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }

      if (url.startsWith('https://integrate.api.nvidia.com/')) {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        if (body.model !== 'moonshotai/kimi-k3.1-pro') {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'safe' }, finish_reason: 'stop' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        nvBodies.push(body);
        if (nvBodies.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'Unsupported parameter: reasoning_effort' } }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const sse = [
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Kimi recovered cleanly' }, finish_reason: 'stop' }] })}`,
          'data: [DONE]',
          '',
        ].join('\n');
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      if (url.startsWith('https://api.groq.com/')) {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        if (body.model !== 'openai/gpt-oss-120b') {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'safe' }, finish_reason: 'stop' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        groqBodies.push(body);
        if (groqBodies.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'Unknown field: include_reasoning' } }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const sse = [
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Groq recovered cleanly' }, finish_reason: 'stop' }] })}`,
          'data: [DONE]',
          '',
        ].join('\n');
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return originalFetch(input, init);
    }) as typeof fetch;

    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv!.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    // Test Kimi K3.1 Pro
    const resKimi = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-nvidia-api-key': 'nvapi-test-v25-kimi-key-0001',
      },
      body: JSON.stringify({
        prompt: 'Hi',
        primaryModel: 'moonshotai/kimi-k3.1-pro',
        stream: true,
      }),
    });
    assert.equal(resKimi.status, 200);
    const kimiSse = await resKimi.text();
    assert.ok(kimiSse.includes('Kimi recovered cleanly'), `Expected Kimi recovery, got: ${kimiSse}`);
    assert.equal(nvBodies[0].reasoning_effort, 'low');
    assert.equal(nvBodies[0].chat_template_kwargs, undefined);
    assert.equal(nvBodies[1].reasoning_effort, undefined);
    assert.equal(nvBodies[1].chat_template_kwargs, undefined);

    // Test Groq gpt-oss-120b include_reasoning suppression + retry
    const resGroq = await originalFetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${VALID_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-groq-api-key': 'gsk_test_v25_groq_key_0001',
      },
      body: JSON.stringify({
        prompt: 'Hi',
        primaryModel: 'openai/gpt-oss-120b',
        stream: true,
      }),
    });
    assert.equal(resGroq.status, 200);
    const groqSse = await resGroq.text();
    assert.ok(groqSse.includes('Groq recovered cleanly'), `Expected Groq recovery, got: ${groqSse}`);
    assert.equal(groqBodies[0].reasoning_effort, 'low');
    assert.equal(groqBodies[0].include_reasoning, undefined);
    assert.equal(groqBodies[1].include_reasoning, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    if (srv) {
      await new Promise<void>((resolve) => srv!.close(() => resolve()));
    }
  }
});

test('v25-6. NVIDIA_CHAT_MODELS keeps nemotron-3.5-super-vl-120b-a12b & minimax-m3.1-flash ahead of degraded endpoints', () => {
  const list = NVIDIA_CHAT_MODELS as readonly string[];
  const superIdx = list.indexOf('nvidia/nemotron-3.5-super-vl-120b-a12b');
  const minimaxIdx = list.indexOf('minimaxai/minimax-m3.1-flash');
  assert.equal(superIdx, 0);
  assert.ok(minimaxIdx > 0 && minimaxIdx <= 2, `Expected minimax near top, got index ${minimaxIdx}`);

  for (const degraded of [
    'moonshotai/kimi-k3.1-pro',
    'nvidia/nemotron-3.5-bolt-e4b',
    'nvidia/nemotron-3-ultra-550b-a55b',
  ]) {
    const idx = list.indexOf(degraded);
    assert.ok(idx !== -1, `Degraded model ${degraded} must NOT be deleted`);
    assert.ok(superIdx < idx && minimaxIdx < idx, `${degraded} must appear after healthy top models`);
  }
});
