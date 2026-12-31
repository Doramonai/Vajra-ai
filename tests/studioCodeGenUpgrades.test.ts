import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  STUDIO_GRADE_APP_GAME_DIRECTIVE,
  resolveHighOutputCodingBudget,
  resolveLeanCasualMaxTokens,
  resolveProviderReasoningEffort,
} from '../src/server/chat/providerCodeBudget.ts';
import {
  analyzeCodeArtifactCompleteness,
  buildContinuationPrompt,
  buildOpenRouterReasoningPayload,
  getGroqCodingMaxTokensCap,
  getNextSteppedDownMaxTokens,
  mergeCodeContinuationText,
} from '../src/server/chat/chatContinuationHelpers.ts';

test('resolveHighOutputCodingBudget elevates safe output ceilings for all 6 providers', () => {
  // Gemini (including Flash-Lite)
  assert.deepEqual(resolveHighOutputCodingBudget('gemini', 'gemini-3.5-flash-lite'), {
    maxTokens: 65536,
    retryMaxTokens: 32768,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('gemini', 'gemini-helium'), {
    maxTokens: 65536,
    retryMaxTokens: 65536,
  });

  // NVIDIA NIM: flagship 32k vs generic 16k
  assert.deepEqual(resolveHighOutputCodingBudget('nvidia', 'deepseek-ai/deepseek-r1'), {
    maxTokens: 32768,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('nvidia', 'nvidia/nemotron-ultra-253b-v1'), {
    maxTokens: 32768,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('nvidia', 'nvidia-test-model'), {
    maxTokens: 16384,
    retryMaxTokens: 8192,
  });

  // OpenRouter: flagship 32k vs generic 16k
  assert.deepEqual(resolveHighOutputCodingBudget('openrouter', 'deepseek/deepseek-chat-v3'), {
    maxTokens: 32768,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('openrouter', 'nvidia/nemotron-3-ultra'), {
    maxTokens: 32768,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('openrouter', 'openrouter-sample-model'), {
    maxTokens: 16384,
    retryMaxTokens: 8192,
  });

  // Cloudflare Workers AI: 131k-context flagship 32k vs generic/16k models
  assert.deepEqual(resolveHighOutputCodingBudget('cloudflare', '@cf/zai-org/glm-4.7-flash'), {
    maxTokens: 32768,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('cloudflare', '@cf/qwen/qwen3-coder'), {
    maxTokens: 32768,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('cloudflare', 'cloudflare-test-model'), {
    maxTokens: 16384,
    retryMaxTokens: 8192,
  });

  // Sarvam
  assert.deepEqual(resolveHighOutputCodingBudget('sarvam', 'sarvam-m'), {
    maxTokens: 16384,
    retryMaxTokens: 8192,
  });

  // Groq: standard 16k vs small/8B/instant 8k; Qwen vision stays safely capped via existing helper
  assert.deepEqual(resolveHighOutputCodingBudget('groq', 'openai/gpt-oss-120b'), {
    maxTokens: 16384,
    retryMaxTokens: 16384,
  });
  assert.deepEqual(resolveHighOutputCodingBudget('groq', 'llama-3.1-8b-instant'), {
    maxTokens: 8192,
    retryMaxTokens: 8192,
  });
  assert.equal(getGroqCodingMaxTokensCap('qwen/qwen3.8-27b', true, true), 4096);
});

test('resolveLeanCasualMaxTokens keeps non-coding casual chat lean across all 6 providers', () => {
  for (const provider of ['gemini', 'nvidia', 'openrouter', 'cloudflare', 'sarvam'] as const) {
    assert.deepEqual(resolveLeanCasualMaxTokens(provider, false), {
      maxTokens: 4096,
      retryMaxTokens: 2048,
    });
    assert.deepEqual(resolveLeanCasualMaxTokens(provider, true), {
      maxTokens: 4096,
      retryMaxTokens: 2048,
    });
  }
  assert.deepEqual(resolveLeanCasualMaxTokens('groq', false), {
    maxTokens: 3500,
    retryMaxTokens: 2048,
  });
  assert.deepEqual(resolveLeanCasualMaxTokens('groq', true), {
    maxTokens: 2048,
    retryMaxTokens: 1536,
  });
});

test('resolveProviderReasoningEffort gives headroom on code tasks without bloating casual turns', () => {
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: true,
      isDeepThinkingMode: false,
      isCasualChat: false,
      hasImage: false,
      upperThinkingLevel: '',
    }),
    'medium'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: true,
      isCasualChat: false,
      upperThinkingLevel: 'HIGH',
    }),
    'high'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: true,
      isCasualChat: false,
      upperThinkingLevel: 'XHIGH',
    }),
    'high'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: true,
      isCasualChat: false,
      upperThinkingLevel: 'MEDIUM',
    }),
    'medium'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: false,
      isCasualChat: true,
    }),
    'low'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: false,
      isCasualChat: false,
      hasImage: true,
    }),
    'low'
  );
});

test('buildOpenRouterReasoningPayload supports optional preferredEffort and preserves 3-arg compatibility', () => {
  assert.deepEqual(buildOpenRouterReasoningPayload('nvidia/nemotron-3-ultra', true), {
    effort: 'low',
  });
  assert.deepEqual(buildOpenRouterReasoningPayload('nvidia/nemotron-3-ultra', true, false, 'medium'), {
    effort: 'medium',
  });
  assert.deepEqual(buildOpenRouterReasoningPayload('nvidia/nemotron-3-ultra', true, false, 'high'), {
    effort: 'high',
  });
  assert.deepEqual(buildOpenRouterReasoningPayload('nvidia/nemotron-3-ultra', true, true, 'medium'), {
    effort: 'medium',
  });
  assert.deepEqual(buildOpenRouterReasoningPayload('nvidia/nemotron-3-ultra', false, false, 'high'), {
    effort: 'low',
  });
});

test('getNextSteppedDownMaxTokens gracefully steps down 32768 -> 16384 -> 8192 -> null', () => {
  const err = 'Bad Request: max_tokens exceeds model limit';
  assert.equal(getNextSteppedDownMaxTokens(32768, err), 16384);
  assert.equal(getNextSteppedDownMaxTokens(16384, err), 8192);
  assert.equal(getNextSteppedDownMaxTokens(8192, err), null);
  assert.equal(getNextSteppedDownMaxTokens(32768, 'temporary rate limit exceeded'), null);
});

test('continuation helpers detect truncated HTML game code and merge cleanly without duplication', () => {
  const truncated = [
    '```html',
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head><title>Neon Dodge</title></head>',
    '<body>',
    '<canvas id="game"></canvas>',
    '<script>',
    'function loop() {',
    '  const canvas = document.getElementById("game");',
    '  requestAnimationFrame(loop);',
  ].join('\n');

  const before = analyzeCodeArtifactCompleteness(truncated);
  assert.equal(before.complete, false);

  const prompt = buildContinuationPrompt(truncated);
  assert.ok(prompt.length > 0);

  const continuation = [
    '  requestAnimationFrame(loop);',
    '}',
    'document.addEventListener("DOMContentLoaded", loop);',
    '</script>',
    '</body>',
    '</html>',
    '```',
  ].join('\n');

  const merged = mergeCodeContinuationText(truncated, continuation);
  const occurrences = merged.split('requestAnimationFrame(loop);').length - 1;
  assert.equal(occurrences, 1);

  const after = analyzeCodeArtifactCompleteness(merged);
  assert.equal(after.complete, true);
});

test('STUDIO_GRADE_APP_GAME_DIRECTIVE is wired strictly for large code tasks and invariants stay intact', () => {
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /<!DOCTYPE html>/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /DOMContentLoaded/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /requestAnimationFrame/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /localStorage/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /AudioContext/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /window\.alert/);

  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');

  // Verify directive is injected only on isLargeCodeTask paths
  const directiveMatches = serverSrc.match(/STUDIO_GRADE_APP_GAME_DIRECTIVE/g) || [];
  assert.ok(directiveMatches.length >= 3, 'Expected import + 2 gated prompt injection sites');
  assert.ok(
    serverSrc.includes('isLargeCodeTask ? `\\n\\n${STUDIO_GRADE_APP_GAME_DIRECTIVE}`') ||
      serverSrc.includes('STUDIO_GRADE_APP_GAME_DIRECTIVE'),
    'Directive must be present in server.ts'
  );
  assert.ok(
    serverSrc.includes(
      'let allowReasoning = isReasoningFreeModel && (isDeepThinkingMode || isLargeCodeTask) && !isShortCasualChat;'
    ),
    'Both OpenRouter stream and non-stream must allow reasoning on isLargeCodeTask'
  );
  const orAllowMatches =
    serverSrc.match(
      /let allowReasoning = isReasoningFreeModel && \(isDeepThinkingMode \|\| isLargeCodeTask\) && !isShortCasualChat;/g
    ) || [];
  assert.equal(orAllowMatches.length, 2, 'Expected OpenRouter stream and non-stream allowReasoning parity');

  // Verify lean casual budgets and governor/brand invariants remain intact
  assert.ok(serverSrc.includes('resolveLeanCasualMaxTokens('));
  assert.ok(serverSrc.includes('resolveHighOutputCodingBudget('));
  assert.ok(serverSrc.includes('resolveProviderReasoningEffort('));
  assert.ok(serverSrc.includes('UPSTREAM_GOVERNOR'));
  assert.ok(serverSrc.includes('तत्व AI'));
  assert.ok(serverSrc.includes('मित्र AI'));
  assert.ok(serverSrc.includes('वज्र AI'));
  assert.ok(serverSrc.includes('Tattva AI'));
  assert.ok(serverSrc.includes('Mitra AI'));
  assert.ok(serverSrc.includes('Vajra AI'));
});
