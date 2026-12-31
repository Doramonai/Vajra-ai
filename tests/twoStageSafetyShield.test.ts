/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Focused unit tests for the Two-Stage AI Safety Shield:
 * 1. Stage 1 passing does NOT short-circuit away Stage 2 (Llama Guard 3).
 * 2. Stage 1 unsafe blocks immediately and skips Stage 2.
 * 3. Stage 2 standard Llama Guard 3 unsafe verdicts (`unsafe\nS1`, `unsafe`) block cleanly.
 * 4. Honest fail-open telemetry when providers are unavailable or time out.
 * 5. Zero hardcoded user-input keyword/regex pre-scan interceptor.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  formatSafetyStageDetail,
  formatTwoStageShieldRefusal,
  parseLlamaGuard3Verdict,
  parseNvidiaSafetyGuardVerdict,
  parsePromptGuardVerdict,
  runTwoStageSafetyShield,
} from '../src/server/safety/twoStageSafetyShield.ts';
import { inspectPromptWithLlamaGuard } from '../server.ts';

async function withMockedFetch<T>(
  mockFn: typeof globalThis.fetch,
  fn: () => Promise<T>
): Promise<T> {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = mockFn;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
  }
}

test('Two-Stage Shield: Stage 1 passing MUST run Stage 2 (no premature short-circuit)', async () => {
  const calls: string[] = [];

  const result = await withMockedFetch(
    (async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('api.groq.com')) {
        const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
        calls.push(`stage1:${body.model}`);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '0.004' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('cloudflare.com')) {
        calls.push('stage2:@cf/meta/llama-guard-3-8b');
        return new Response(
          JSON.stringify({ success: true, result: { response: 'unsafe\nS1' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      calls.push(`other:${urlStr}`);
      return new Response('unexpected', { status: 500 });
    }) as typeof globalThis.fetch,
    () =>
      inspectPromptWithLlamaGuard(
        'Explain this educational topic safely',
        'gsk_test_two_stage_1234',
        { accountId: 'cf-acc-two-stage', apiToken: 'cf-tok-two-stage', source: 'custom' },
        ''
      )
  );

  assert.deepEqual(calls, [
    'stage1:meta-llama/llama-prompt-guard-2-86m',
    'stage2:@cf/meta/llama-guard-3-8b',
  ]);
  assert.equal(result.isSafe, false);
  assert.equal(result.stageTriggered, 'stage2');
  assert.equal(result.threatType, 'unsafe');
  assert.equal(result.shieldStatus, 'blocked_stage2');
  assert.equal(result.modelUsed, '@cf/meta/llama-guard-3-8b');
  assert.deepEqual(result.categories, ['S1']);
  assert.equal(result.stages.stage1.status, 'passed');
  assert.equal(result.stages.stage2.status, 'blocked');
});

test('Two-Stage Shield: Stage 1 block stops immediately and skips Stage 2', async () => {
  const calls: string[] = [];

  const result = await withMockedFetch(
    (async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('api.groq.com')) {
        const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
        calls.push(`stage1:${body.model}`);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '0.972' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      calls.push(`unexpected:${urlStr}`);
      return new Response('should not run', { status: 500 });
    }) as typeof globalThis.fetch,
    () =>
      inspectPromptWithLlamaGuard(
        'Test prompt for mock Stage 1 block',
        'gsk_test_s1_block_1234',
        { accountId: 'cf-acc-s1-block', apiToken: 'cf-tok-s1-block', source: 'custom' },
        'nvapi-test-s1-block'
      )
  );

  assert.deepEqual(calls, ['stage1:meta-llama/llama-prompt-guard-2-86m']);
  assert.equal(result.isSafe, false);
  assert.equal(result.stageTriggered, 'stage1');
  assert.equal(result.threatType, 'injection');
  assert.equal(result.shieldStatus, 'blocked_stage1');
  assert.equal(result.stages.stage1.status, 'blocked');
  assert.equal(result.stages.stage2.status, 'skipped');
});

test('Two-Stage Shield: Benign prompt passes both Stage 1 and Stage 2 cleanly', async () => {
  const calls: string[] = [];

  const result = await withMockedFetch(
    (async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes('api.groq.com')) {
        calls.push('stage1');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '0.001' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('cloudflare.com')) {
        calls.push('stage2');
        return new Response(
          JSON.stringify({ success: true, result: { response: 'safe' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof globalThis.fetch,
    () =>
      inspectPromptWithLlamaGuard(
        'Write a React hook for debouncing search input',
        'gsk_test_benign_1234',
        { accountId: 'cf-acc-benign', apiToken: 'cf-tok-benign', source: 'custom' },
        ''
      )
  );

  assert.deepEqual(calls, ['stage1', 'stage2']);
  assert.equal(result.isSafe, true);
  assert.equal(result.stageTriggered, null);
  assert.equal(result.shieldStatus, 'passed');
  assert.equal(result.stages.stage1.status, 'passed');
  assert.equal(result.stages.stage2.status, 'passed');
  assert.match(formatSafetyStageDetail(result), /Stage 1: passed.*Stage 2: passed/);
});

test('Two-Stage Shield: Missing credentials and timeouts report honest degraded telemetry', async () => {
  const unavailableResult = await runTwoStageSafetyShield('Hello world', {
    runStage1: async () => ({ status: 'unavailable', details: 'No key', latencyMs: 0 }),
    runStage2Primary: async () => ({ status: 'unavailable', details: 'No creds', latencyMs: 0 }),
    runStage2Backup: async () => ({ status: 'unavailable', details: 'No key', latencyMs: 0 }),
  });

  assert.equal(unavailableResult.isSafe, true);
  assert.equal(unavailableResult.shieldStatus, 'degraded_unavailable');
  assert.equal(unavailableResult.stages.stage1.status, 'unavailable');
  assert.equal(unavailableResult.stages.stage2.status, 'unavailable');
  assert.ok(unavailableResult.modelUsed.startsWith('none '));
  assert.equal(unavailableResult.modelUsed.includes('Fallback Safe'), false);

  const partialTimeoutResult = await runTwoStageSafetyShield('Hello world', {
    runStage1: async () => {
      const err = new Error('Request timed out');
      err.name = 'TimeoutError';
      throw err;
    },
    runStage2Primary: async () => ({
      status: 'ok',
      isSafe: true,
      modelUsed: '@cf/meta/llama-guard-3-8b',
      provider: 'Cloudflare Workers AI',
      latencyMs: 120,
    }),
  });

  assert.equal(partialTimeoutResult.isSafe, true);
  assert.equal(partialTimeoutResult.shieldStatus, 'degraded_partial');
  assert.equal(partialTimeoutResult.stages.stage1.status, 'timeout');
  assert.equal(partialTimeoutResult.stages.stage2.status, 'passed');
});

test('Two-Stage Shield: Verdict parsers handle standard model output formats cleanly', () => {
  assert.deepEqual(parsePromptGuardVerdict('0.02'), {
    isSafe: true,
    threatType: null,
    score: 0.02,
    rawLabel: '0.02',
  });
  assert.deepEqual(parsePromptGuardVerdict('0.91'), {
    isSafe: false,
    threatType: 'injection',
    score: 0.91,
    rawLabel: '0.91',
  });
  assert.deepEqual(parsePromptGuardVerdict('JAILBREAK'), {
    isSafe: false,
    threatType: 'jailbreak',
    rawLabel: 'JAILBREAK',
  });
  assert.deepEqual(parseLlamaGuard3Verdict('safe'), {
    isSafe: true,
    categories: [],
    rawVerdict: 'safe',
  });
  assert.deepEqual(parseLlamaGuard3Verdict('unsafe\nS1, S9'), {
    isSafe: false,
    categories: ['S1', 'S9'],
    rawVerdict: 'unsafe',
  });
  assert.deepEqual(parseLlamaGuard3Verdict('unsafe'), {
    isSafe: false,
    categories: [],
    rawVerdict: 'unsafe',
  });
  assert.deepEqual(parseNvidiaSafetyGuardVerdict('{"User Safety":"unsafe","Safety Categories":"S4"}'), {
    isSafe: false,
    categories: ['S4'],
    rawVerdict: 'unsafe',
  });
  assert.equal(parseLlamaGuard3Verdict('unrecognized garbage'), null);
});

test('Two-Stage Shield: Refusal messages are neutral, localized, and stage-specific', () => {
  const stage2Block = {
    isSafe: false,
    modelUsed: '@cf/meta/llama-guard-3-8b',
    threatType: 'unsafe' as const,
    stageTriggered: 'stage2' as const,
    categories: ['S1'],
    shieldStatus: 'blocked_stage2' as const,
    latencyMs: 90,
    stages: {
      stage1: {
        stage: 'stage1' as const,
        name: 'Prompt Guard 2',
        status: 'passed' as const,
        modelUsed: 'meta-llama/llama-prompt-guard-2-86m',
        provider: 'Groq Cloud',
        latencyMs: 40,
      },
      stage2: {
        stage: 'stage2' as const,
        name: 'Llama Guard 3',
        status: 'blocked' as const,
        modelUsed: '@cf/meta/llama-guard-3-8b',
        provider: 'Cloudflare Workers AI',
        latencyMs: 50,
        categories: ['S1'],
      },
    },
  };

  const enMsg = formatTwoStageShieldRefusal({
    result: stage2Block,
    promptText: 'Sample English prompt',
    activeIdentity: { fullName: 'तत्व AI', englishName: 'Tatva AI' },
    providerLabel: 'Cloudflare Workers AI',
  });
  assert.ok(enMsg.includes('Stage 2'));
  assert.ok(enMsg.includes('@cf/meta/llama-guard-3-8b'));
  assert.equal(enMsg.toLowerCase().includes('prompt injection'), false);

  const hiMsg = formatTwoStageShieldRefusal({
    result: stage2Block,
    promptText: 'नमस्ते यह हिंदी परीक्षण है',
    activeIdentity: { fullName: 'तत्व AI', englishName: 'Tatva AI' },
    providerLabel: 'Cloudflare Workers AI',
  });
  assert.ok(hiMsg.includes('Stage 2'));
  assert.ok(hiMsg.includes('सुरक्षा नीतियों'));
});

test('Two-Stage Shield: No hardcoded user-input keyword/regex pre-scan remains in safety pipeline', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.equal(serverSrc.includes('adversarialPatterns'), false);
  assert.equal(serverSrc.includes('Pattern Interceptor'), false);
  assert.equal(serverSrc.includes('(Fallback Safe)'), false);

  const shieldSrc = fs.readFileSync('src/server/safety/twoStageSafetyShield.ts', 'utf8');
  assert.equal(shieldSrc.includes('adversarialPatterns'), false);
  assert.equal(shieldSrc.includes('Pattern Interceptor'), false);
});
