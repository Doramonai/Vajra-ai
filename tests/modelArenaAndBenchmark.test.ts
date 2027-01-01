import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AVAILABLE_MODELS } from '../src/lib/models';
import {
  BENCHMARK_STORAGE_KEY,
  buildJudgePrompt,
  computeArenaWinRates,
  computeSideMetrics,
  computeTextStats,
  createBlindBattleAssignment,
  formatBattleMarkdown,
  formatLatencyLabel,
  formatTpsLabel,
  formatTtftLabel,
  getEligibleArenaModels,
  parseBenchmarkStoragePayload,
  parseJudgeVerdictJson,
  sanitizeBlindErrorMessage,
  selectDistinctJudgeModel,
  serializeBenchmarkStoragePayload,
  type ArenaBattleRecord,
} from '../src/lib/modelArena';

const ROOT = process.cwd();

test('Blind battle assignment selects two distinct active models, randomizes slot order, and avoids disallowed entries', () => {
  const eligible = getEligibleArenaModels(AVAILABLE_MODELS);
  assert.ok(eligible.length >= 4, 'Expected at least 4 eligible active models');
  assert.ok(!eligible.some((m) => m.id === 'auto'));
  assert.ok(!eligible.some((m) => m.id.toLowerCase() === 'gemini-pro-latest'));
  assert.ok(!eligible.some((m) => /hugging\s*face/i.test(m.id) || /hugging\s*face/i.test(m.name)));

  const nonSwapped = createBlindBattleAssignment(eligible, () => 0.1);
  const swapped = createBlindBattleAssignment(eligible, () => 0.8);

  assert.ok(nonSwapped && swapped);
  assert.notEqual(nonSwapped.slotA.modelId, nonSwapped.slotB.modelId);
  assert.equal(nonSwapped.slotA.slotLabel, 'Model A');
  assert.equal(nonSwapped.slotB.slotLabel, 'Model B');
  assert.equal(nonSwapped.swapped, false);
  assert.equal(swapped.swapped, true);

  const leakedErr = 'Groq returned HTTP 429 for openai/gpt-oss-120b';
  const sanitized = sanitizeBlindErrorMessage(leakedErr, 'Model A', [nonSwapped.slotA, nonSwapped.slotB]);
  assert.ok(!sanitized.toLowerCase().includes('groq'));
  assert.ok(!sanitized.toLowerCase().includes('gpt-oss'));
  assert.match(sanitized, /Model A/);

  const benignErr = 'Temporary network interruption (HTTP 503).';
  assert.equal(
    sanitizeBlindErrorMessage(benignErr, 'Model B', [nonSwapped.slotA, nonSwapped.slotB]),
    benignErr
  );
});

test('Autonomous AI Judge selects a distinct 3rd model, anonymizes prompt, parses strict JSON rubric, and falls back gracefully', () => {
  const eligible = getEligibleArenaModels(AVAILABLE_MODELS);
  const excludeA = 'gemini-helium';
  const excludeB = 'openai/gpt-oss-120b';
  const judge = selectDistinctJudgeModel(eligible, [excludeA, excludeB]);
  assert.ok(judge, 'Expected a 3rd distinct judge model');
  assert.notEqual(judge.id, excludeA);
  assert.notEqual(judge.id, excludeB);

  const judgePrompt = buildJudgePrompt(
    'Compare caching strategies',
    'Response text one.',
    'Response text two.'
  );
  assert.ok(judgePrompt.includes('RESPONSE A:'));
  assert.ok(judgePrompt.includes('RESPONSE B:'));
  assert.ok(!judgePrompt.includes(excludeA));
  assert.ok(!judgePrompt.includes(excludeB));

  const validFenced = [
    '```json',
    JSON.stringify({
      accuracy: { A: 9, B: 7 },
      clarity: { A: 8, B: 8 },
      completeness: { A: 12, B: 6 },
      formatting: { A: 9, B: 7 },
      conciseness: { A: 0, B: 8 },
      winner: 'A',
      reasoning: 'Response A is more accurate and better structured.',
    }),
    '```',
  ].join('\n');

  const parsed = parseJudgeVerdictJson(validFenced, judge.id);
  assert.ok(parsed);
  assert.equal(parsed.winner, 'A');
  assert.equal(parsed.scores.completeness.A, 10, 'Scores above 10 should clamp to 10');
  assert.equal(parsed.scores.conciseness.A, 1, 'Scores below 1 should clamp to 1');
  assert.equal(parsed.totalA, 9 + 8 + 10 + 9 + 1);
  assert.equal(parsed.totalB, 7 + 8 + 6 + 7 + 8);
  assert.equal(parsed.judgeModelId, judge.id);

  assert.equal(parseJudgeVerdictJson('not json at all'), null);
  assert.equal(parseJudgeVerdictJson('{"winner":"A"}'), null);
  assert.equal(
    parseJudgeVerdictJson(
      JSON.stringify({
        accuracy: { A: 8, B: 8 },
        clarity: { A: 8, B: 8 },
        completeness: { A: 8, B: 8 },
        formatting: { A: 8, B: 8 },
        conciseness: { A: 8, B: 8 },
        winner: 'unknown',
      })
    ),
    null
  );
});

test('Benchmark storage parsing preserves legacy JSON compatibility and computes Arena win rates cleanly', () => {
  const legacyPayload = JSON.stringify({
    groq: {
      providerId: 'groq',
      providerName: 'Groq Cloud',
      modelId: 'openai/gpt-oss-120b',
      modelName: 'GPT-OSS 120B',
      status: 'success',
      ttftMs: 180,
      totalLatencyMs: 620,
      promptTokens: 12,
      completionTokens: 80,
      tokensPerSec: 181,
      charsPerSec: 520,
    },
  });

  const legacyParsed = parseBenchmarkStoragePayload(legacyPayload);
  assert.equal(legacyParsed.wasLegacyFormat, true);
  assert.equal(legacyParsed.metrics.groq.totalLatencyMs, 620);
  assert.deepEqual(legacyParsed.arenaBattles, []);

  const battle1: ArenaBattleRecord = {
    id: 'b1',
    timestamp: 1000,
    mode: 'blind',
    promptPreview: 'Test prompt 1',
    winner: 'A',
    winnerProviderId: 'gemini',
    loserProviderId: 'groq',
    sideA: {
      modelId: 'gemini-helium',
      modelName: 'Gemini Helium',
      providerId: 'gemini',
      latencyMs: 900,
      ttftMs: 250,
      tokensPerSec: 110,
      completionTokens: 70,
    },
    sideB: {
      modelId: 'openai/gpt-oss-120b',
      modelName: 'GPT-OSS 120B',
      providerId: 'groq',
      latencyMs: 700,
      ttftMs: 160,
      tokensPerSec: 160,
      completionTokens: 72,
    },
  };
  const battle2: ArenaBattleRecord = {
    ...battle1,
    id: 'b2',
    timestamp: 2000,
    winner: 'tie',
    winnerProviderId: undefined,
    loserProviderId: undefined,
  };

  const serialized = serializeBenchmarkStoragePayload(legacyParsed.metrics, [battle1, battle2]);
  const reparsed = parseBenchmarkStoragePayload(serialized);
  assert.equal(reparsed.wasLegacyFormat, false);
  assert.equal(reparsed.metrics.groq.tokensPerSec, 181);
  assert.equal(reparsed.arenaBattles.length, 2);

  const rates = computeArenaWinRates(reparsed.arenaBattles);
  const geminiRate = rates.find((r) => r.providerId === 'gemini');
  const groqRate = rates.find((r) => r.providerId === 'groq');
  assert.ok(geminiRate && groqRate);
  assert.equal(geminiRate.winRatePct, 100);
  assert.equal(geminiRate.wins, 1);
  assert.equal(geminiRate.ties, 1);
  assert.equal(groqRate.winRatePct, 0);
  assert.equal(groqRate.losses, 1);
  assert.equal(groqRate.ties, 1);

  assert.equal(BENCHMARK_STORAGE_KEY, 'tattva_model_benchmark_history_v1');
});

test('Metrics helpers compute latency, TTFT fallback, TPS, words, chars, code blocks, and Markdown report', () => {
  const sample = 'Here is code:\n```ts\nconst x = 1;\n```\nDone!';
  const stats = computeTextStats(sample);
  assert.equal(stats.codeBlockCount, 1);
  assert.equal(stats.charCount, sample.length);
  assert.ok(stats.wordCount >= 6);
  assert.ok(stats.approxTokens >= 8);

  const streamedMetrics = computeSideMetrics({
    text: sample,
    totalLatencyMs: 1200,
    ttftMs: 300,
    streamed: true,
    reportedOutputTokens: 90,
  });
  assert.equal(streamedMetrics.ttftMs, 300);
  assert.equal(streamedMetrics.tokensPerSec, 100); // 90 / 0.9s
  assert.equal(formatLatencyLabel(1200), '1.20s');
  assert.equal(formatTtftLabel(300), '300ms');
  assert.equal(formatTpsLabel(100), '100 t/s');

  const nonStreamed = computeSideMetrics({
    text: sample,
    totalLatencyMs: 800,
    ttftMs: null,
    streamed: false,
  });
  assert.equal(nonStreamed.ttftMs, null);
  assert.equal(formatTtftLabel(nonStreamed.ttftMs), '—');

  const md = formatBattleMarkdown({
    prompt: 'Hello world',
    mode: 'blind',
    revealed: false,
    labelA: 'Model A',
    labelB: 'Model B',
    textA: 'Answer A',
    textB: 'Answer B',
    metricsA: streamedMetrics,
    metricsB: nonStreamed,
    winner: 'A',
    judgeVerdict: null,
  });
  assert.ok(md.includes('# Model Arena Battle Report'));
  assert.ok(md.includes('Blind Battle (Anonymous)'));
  assert.ok(md.includes('| TTFT | 300ms | — |'));
});

test('PrivacyPolicyView and i18n include required January 1, 2027, store: false, gemini-live-duplex-1, Free Tier, and oEmbed disclosures', () => {
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/locales/en.json'), 'utf8')) as Record<string, string>;
  const hi = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/locales/hi.json'), 'utf8')) as Record<string, string>;
  const view = fs.readFileSync(path.join(ROOT, 'src/components/PrivacyPolicyView.tsx'), 'utf8');

  assert.ok(en['privacy.badgeUpdated'].includes('January 1, 2027'));
  assert.ok(en['privacy.svcLiveDuplexName'] === 'gemini-live-duplex-1');
  assert.ok(en['privacy.runtimeStoreFalseNote'].includes('store: false'));
  assert.ok(en['privacy.runtimeFreeTierNote'].includes('Google Free Tier'));
  assert.ok(en['privacy.runtimeOembedNote'].includes('youtube.com/oembed'));
  assert.ok(hi['privacy.badgeUpdated'].includes('January 1, 2027'));
  assert.ok(hi['privacy.runtimeStoreFalseNote'].includes('store: false'));
  assert.ok(view.includes("t('privacy.svcLiveDuplexName')"));
  assert.ok(view.includes("t('privacy.runtimeOembedNote')"));
});
