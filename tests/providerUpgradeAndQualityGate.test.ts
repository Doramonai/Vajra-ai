import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  STUDIO_GRADE_APP_GAME_DIRECTIVE,
  isLikelyReasoningModelId,
  resolveHighOutputCodingBudget,
  resolveProviderReasoningEffort,
  resolveUpstreamTimeouts,
} from '../src/server/chat/providerCodeBudget.ts';
import {
  buildWidgetRepairPrompt,
  evaluateWidgetQuality,
  pickBestWidgetOutput,
} from '../src/server/codegen/widgetQualityGate.ts';
import {
  DEFAULT_CHAT_REQUEST_DEADLINE_MS,
  resolveProviderCodingTuning,
  server as appServer,
} from '../server.ts';

const ALL_SIX_PROVIDERS = [
  'gemini',
  'groq',
  'nvidia',
  'openrouter',
  'cloudflare',
  'sarvam',
] as const;

test('resolveUpstreamTimeouts returns doubled centralized ceilings and maintains connect <= firstChunk < timeout', () => {
  const stdNonReason = resolveUpstreamTimeouts({
    isLargeCodeTask: false,
    isDeepThinkingMode: false,
    isReasoningModel: false,
  });
  assert.deepEqual(stdNonReason, {
    connectTimeoutMs: 690_000,
    firstChunkTimeoutMs: 720_000,
    timeoutMs: 900_000,
  });

  const heavyNonReason = resolveUpstreamTimeouts({
    isLargeCodeTask: true,
    isDeepThinkingMode: false,
    isReasoningModel: false,
  });
  assert.deepEqual(heavyNonReason, {
    connectTimeoutMs: 720_000,
    firstChunkTimeoutMs: 720_000,
    timeoutMs: 1_530_000,
  });

  const heavyReason = resolveUpstreamTimeouts({
    isLargeCodeTask: true,
    isDeepThinkingMode: true,
    isReasoningModel: true,
  });
  assert.deepEqual(heavyReason, {
    connectTimeoutMs: 720_000,
    firstChunkTimeoutMs: 810_000,
    timeoutMs: 1_530_000,
  });

  const stdReason = resolveUpstreamTimeouts({
    isLargeCodeTask: false,
    isDeepThinkingMode: false,
    isReasoningModel: true,
  });
  assert.equal(stdReason.connectTimeoutMs, 690_000);
  assert.equal(stdReason.firstChunkTimeoutMs, 810_000);
  assert.ok(stdReason.firstChunkTimeoutMs < stdReason.timeoutMs);

  assert.ok(heavyReason.timeoutMs < DEFAULT_CHAT_REQUEST_DEADLINE_MS);
  assert.ok(DEFAULT_CHAT_REQUEST_DEADLINE_MS < appServer.requestTimeout);
});

test('all 6 providers use centralized resolveUpstreamTimeouts identically in resolveProviderCodingTuning', () => {
  for (const provider of ALL_SIX_PROVIDERS) {
    const std = resolveProviderCodingTuning({
      provider,
      modelId: `${provider}-standard`,
      isLargeCodeTask: false,
      isDeepThinkingMode: false,
      isReasoningModel: false,
    });
    assert.equal(std.connectTimeoutMs, 690_000, `${provider} standard connect`);
    assert.equal(std.firstChunkTimeoutMs, 720_000, `${provider} standard firstChunk`);
    assert.equal(std.timeoutMs, 900_000, `${provider} standard timeout`);

    const heavy = resolveProviderCodingTuning({
      provider,
      modelId: `${provider}-reasoning`,
      isLargeCodeTask: true,
      isDeepThinkingMode: true,
      isReasoningModel: true,
    });
    assert.equal(heavy.connectTimeoutMs, 720_000, `${provider} heavy connect`);
    assert.equal(heavy.firstChunkTimeoutMs, 810_000, `${provider} heavy firstChunk`);
    assert.equal(heavy.timeoutMs, 1_530_000, `${provider} heavy timeout`);
  }

  assert.equal(isLikelyReasoningModelId('gemini', 'gemini-helium'), true);
  assert.equal(isLikelyReasoningModelId('nvidia', 'deepseek-ai/deepseek-r1'), true);
  assert.equal(isLikelyReasoningModelId('groq', 'openai/gpt-oss-120b'), true);
  assert.equal(isLikelyReasoningModelId('cloudflare', '@cf/zai-org/glm-4.7-flash'), true);
  assert.equal(isLikelyReasoningModelId('openrouter', 'qwen/qwen3-coder:free'), true);
  assert.equal(isLikelyReasoningModelId('sarvam', 'sarvam-m'), true);
});

test('resolveProviderReasoningEffort returns high on large code tasks and HIGH/XHIGH deep thinking, low on casual/image', () => {
  assert.equal(
    resolveProviderReasoningEffort({ isLargeCodeTask: true }),
    'high'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: true,
      isDeepThinkingMode: false,
      hasImage: true,
    }),
    'high'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: true,
      upperThinkingLevel: 'HIGH',
    }),
    'high'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: true,
      upperThinkingLevel: 'XHIGH',
    }),
    'high'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: true,
      upperThinkingLevel: 'MEDIUM',
    }),
    'medium'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isCasualChat: true,
    }),
    'low'
  );
  assert.equal(
    resolveProviderReasoningEffort({
      isLargeCodeTask: false,
      isDeepThinkingMode: false,
      hasImage: true,
    }),
    'low'
  );
});

test('high-output coding budgets stay preserved across all 6 providers', () => {
  assert.equal(resolveHighOutputCodingBudget('gemini', 'gemini-helium').maxTokens, 65536);
  assert.equal(resolveHighOutputCodingBudget('nvidia', 'nvidia/nemotron-3-ultra-550b').maxTokens, 32768);
  assert.equal(resolveHighOutputCodingBudget('openrouter', 'deepseek/deepseek-r1:free').maxTokens, 32768);
  assert.equal(resolveHighOutputCodingBudget('cloudflare', '@cf/zai-org/glm-4.7-flash').maxTokens, 32768);
  assert.equal(resolveHighOutputCodingBudget('sarvam', 'sarvam-m').maxTokens, 16384);
  assert.equal(resolveHighOutputCodingBudget('groq', 'openai/gpt-oss-120b').maxTokens, 16384);
});

test('STUDIO_GRADE_APP_GAME_DIRECTIVE enforces procedural visuals, shared DPR, clamped dt, center spawn, mobile HUD, and audio cleanup', () => {
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /roundRect/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /quadraticCurveTo/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /bezierCurveTo/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /createLinearGradient/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /const DPR = Math\.min\(window\.devicePixelRatio \|\| 1, 2\);/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /logicalW/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /logicalH/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /Math\.min\(\(now - lastTime\) \/ 1000, 0\.05\)/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /spawnTimer--/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /360px/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /AudioContext/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /DOMContentLoaded/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /localStorage/);
  assert.match(STUDIO_GRADE_APP_GAME_DIRECTIVE, /window\.alert/);
});

test('widgetQualityGate catches flat fillRect stubs, mismatched DPR, missing dt, syntax errors, and truncation', () => {
  const flatBadGame = [
    '```html',
    '<!DOCTYPE html><html><head><title>Bad</title></head><body>',
    '<canvas id="c"></canvas>',
    '<script>',
    'const canvas = document.getElementById("c");',
    'const ctx = canvas.getContext("2d");',
    'const DPR = Math.min(window.devicePixelRatio || 1, 2);',
    'let spawnTimer = 30;',
    'function loop() {',
    '  const w = canvas.width / window.devicePixelRatio;',
    '  spawnTimer--;',
    '  ctx.fillRect(0, 0, w, 200);',
    '  ctx.fillRect(50, 50, 40, 60);',
    '  requestAnimationFrame(loop);',
    '}',
    'requestAnimationFrame(loop);',
    '</script></body></html>',
    '```',
  ].join('\n');

  const badRes = evaluateWidgetQuality(flatBadGame);
  assert.equal(badRes.applicable, true);
  assert.equal(badRes.ok, false);
  const badCodes = new Set(badRes.defects.map((d) => d.code));
  assert.ok(badCodes.has('MISMATCHED_DPR_SCALING'));
  assert.ok(badCodes.has('MISSING_DT_LOOP'));
  assert.ok(badCodes.has('FLAT_FILLRECT_CANVAS'));

  const repairPrompt = buildWidgetRepairPrompt(flatBadGame, badRes.defects);
  assert.match(repairPrompt, /MISMATCHED_DPR_SCALING/);
  assert.match(repairPrompt, /MISSING_DT_LOOP/);
  assert.match(repairPrompt, /FLAT_FILLRECT_CANVAS/);

  const truncatedHtml = '```html\n<!DOCTYPE html><html><body><canvas id="c"></canvas><script>const x = 1;';
  const truncRes = evaluateWidgetQuality(truncatedHtml);
  assert.equal(truncRes.ok, false);
  assert.ok(truncRes.defects.some((d) => d.code === 'TRUNCATED_HTML'));

  const syntaxErrHtml = [
    '```html',
    '<!DOCTYPE html><html><body><script>',
    'function broken( { return 1; }',
    '</script></body></html>',
    '```',
  ].join('\n');
  const synRes = evaluateWidgetQuality(syntaxErrHtml);
  assert.equal(synRes.ok, false);
  assert.ok(synRes.defects.some((d) => d.code === 'JS_SYNTAX_ERROR'));

  const proseRes = evaluateWidgetQuality('Here is a concise explanation of Newton laws.');
  assert.equal(proseRes.applicable, false);
  assert.equal(proseRes.ok, true);
});

test('widgetQualityGate passes a polished procedural Canvas game and pickBestWidgetOutput refuses broken regressions', () => {
  const polishedGame = [
    '```html',
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Apex Drift</title></head><body>',
    '<canvas id="game"></canvas>',
    '<script>',
    'document.addEventListener("DOMContentLoaded", () => {',
    '  const canvas = document.getElementById("game");',
    '  const ctx = canvas.getContext("2d");',
    '  const DPR = Math.min(window.devicePixelRatio || 1, 2);',
    '  let logicalW = 360, logicalH = 640, lastTime = 0;',
    '  function resize() {',
    '    logicalW = window.innerWidth; logicalH = window.innerHeight;',
    '    canvas.width = Math.floor(logicalW * DPR); canvas.height = Math.floor(logicalH * DPR);',
    '    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);',
    '  }',
    '  function drawCar(x, y) {',
    '    const grad = ctx.createLinearGradient(x, y - 30, x, y + 30);',
    '    grad.addColorStop(0, "#38bdf8"); grad.addColorStop(1, "#0284c7");',
    '    ctx.fillStyle = grad;',
    '    ctx.beginPath(); ctx.roundRect(x - 18, y - 30, 36, 60, 10); ctx.fill();',
    '    ctx.beginPath(); ctx.arc(x - 10, y - 28, 3, 0, Math.PI * 2); ctx.fill();',
    '  }',
    '  function frame(now) {',
    '    const dt = Math.min((now - lastTime) / 1000, 0.05);',
    '    lastTime = now;',
    '    if (dt >= 0) { ctx.clearRect(0, 0, logicalW, logicalH); drawCar(logicalW / 2, logicalH * 0.78); }',
    '    requestAnimationFrame(frame);',
    '  }',
    '  resize(); requestAnimationFrame(frame);',
    '});',
    '</script></body></html>',
    '```',
  ].join('\n');

  const goodRes = evaluateWidgetQuality(polishedGame);
  assert.equal(goodRes.applicable, true);
  assert.equal(goodRes.ok, true);
  assert.equal(goodRes.defects.length, 0);

  // Never regress a valid draft to a broken repair
  const brokenRepair = '```html\n<!DOCTYPE html><html><body><script>const =;</script></body></html>\n```';
  const kept = pickBestWidgetOutput(polishedGame, brokenRepair);
  assert.equal(kept.replaced, false);
  assert.equal(kept.output, polishedGame);

  // Upgrade a defective draft when repair fixes defects cleanly
  const flatDraft = [
    '```html',
    '<!DOCTYPE html><html><body><canvas id="c"></canvas><script>',
    'const ctx = document.getElementById("c").getContext("2d");',
    'ctx.fillRect(0, 0, 100, 100); ctx.fillRect(20, 20, 40, 40);',
    '</script></body></html>',
    '```',
  ].join('\n');
  const upgraded = pickBestWidgetOutput(flatDraft, polishedGame);
  assert.equal(upgraded.replaced, true);
  assert.equal(upgraded.output, polishedGame);

  // Verify server.ts wires maybeRepairWidgetOutput across all 6 providers & non-stream
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  for (const tier of ALL_SIX_PROVIDERS) {
    assert.ok(
      serverSrc.includes(`maybeRepairWidgetOutput('${tier}'`),
      `Expected server.ts to invoke maybeRepairWidgetOutput for ${tier}`
    );
  }
  assert.ok(serverSrc.includes('maybeRepairWidgetOutput(\n        nonStreamRepairTier'));
});
