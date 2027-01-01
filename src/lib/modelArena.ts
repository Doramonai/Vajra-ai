/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure helpers for Model Arena (Advanced Compare, Blind Battle, Autonomous AI Judge)
 * and backward-compatible integration with ModelBenchmarkDashboard storage.
 */

import type { ProviderBenchmarkMetric } from '../types';
import type { SelectableModelItem } from './models';

export type ActiveProviderId =
  | 'groq'
  | 'nvidia'
  | 'gemini'
  | 'cloudflare'
  | 'openrouter'
  | 'sarvam';

export const BENCHMARK_STORAGE_KEY = 'tattva_model_benchmark_history_v1';
export const ARENA_BATTLES_UPDATED_EVENT = 'tattva:arena-battles-updated';

export const ACTIVE_PROVIDER_IDS: readonly ActiveProviderId[] = [
  'groq',
  'nvidia',
  'gemini',
  'cloudflare',
  'openrouter',
  'sarvam',
] as const;

export const PROVIDER_DISPLAY_NAMES: Record<ActiveProviderId, string> = {
  groq: 'Groq Cloud',
  nvidia: 'NVIDIA NIM',
  gemini: 'Google Gemini',
  cloudflare: 'Cloudflare Workers AI',
  openrouter: 'OpenRouter',
  sarvam: 'Sarvam AI',
};

export type ArenaMode = 'manual' | 'blind';
export type ArenaVoteChoice = 'A' | 'B' | 'tie' | 'both_bad';

export interface ArenaSideMetrics {
  totalLatencyMs: number;
  ttftMs: number | null;
  completionTokens: number;
  tokensPerSec: number | null;
  charsPerSec: number;
  wordCount: number;
  charCount: number;
  codeBlockCount: number;
  streamed: boolean;
}

export interface ArenaSlotAssignment {
  slotLabel: 'Model A' | 'Model B';
  modelId: string;
  modelName: string;
  providerId: ActiveProviderId;
  providerName: string;
}

export interface BlindBattleAssignment {
  slotA: ArenaSlotAssignment;
  slotB: ArenaSlotAssignment;
  swapped: boolean;
}

export interface JudgeCriterionScore {
  A: number;
  B: number;
}

export interface JudgeRubricScores {
  accuracy: JudgeCriterionScore;
  clarity: JudgeCriterionScore;
  completeness: JudgeCriterionScore;
  formatting: JudgeCriterionScore;
  conciseness: JudgeCriterionScore;
}

export interface ArenaJudgeVerdict {
  scores: JudgeRubricScores;
  totalA: number;
  totalB: number;
  winner: 'A' | 'B' | 'tie';
  reasoning: string;
  judgeModelId?: string;
}

export interface ArenaBattleSideSummary {
  modelId: string;
  modelName: string;
  providerId: ActiveProviderId;
  latencyMs: number;
  ttftMs: number | null;
  tokensPerSec: number | null;
  completionTokens: number;
}

export interface ArenaBattleRecord {
  id: string;
  timestamp: number;
  mode: ArenaMode;
  promptPreview: string;
  winner: ArenaVoteChoice;
  loserProviderId?: ActiveProviderId;
  winnerProviderId?: ActiveProviderId;
  judgeUsed?: boolean;
  judgeWinner?: 'A' | 'B' | 'tie';
  overriddenByUser?: boolean;
  sideA: ArenaBattleSideSummary;
  sideB: ArenaBattleSideSummary;
}

export interface BenchmarkStorageEnvelope {
  version: 2;
  providerMetrics: Record<string, ProviderBenchmarkMetric>;
  arenaBattles: ArenaBattleRecord[];
}

export interface ParsedBenchmarkStorage {
  metrics: Record<string, ProviderBenchmarkMetric>;
  arenaBattles: ArenaBattleRecord[];
  wasLegacyFormat: boolean;
}

export interface ArenaWinRateEntry {
  providerId: ActiveProviderId;
  providerName: string;
  wins: number;
  losses: number;
  ties: number;
  bothBad: number;
  total: number;
  winRatePct: number;
}

export interface ArenaPromptPreset {
  id: 'reasoning' | 'coding' | 'indic' | 'summary';
  prompt: string;
}

export const ARENA_PROMPT_PRESETS: readonly ArenaPromptPreset[] = [
  {
    id: 'reasoning',
    prompt:
      'A farmer has 17 sheep, and all but 9 die. How many sheep are left alive? State the answer clearly in the first sentence and provide a concise 2-sentence explanation.',
  },
  {
    id: 'coding',
    prompt:
      'Write an optimized TypeScript function to compute the nth Fibonacci number using fast doubling in O(log n) time. Include types and a brief explanation.',
  },
  {
    id: 'indic',
    prompt:
      'एक किसान के लिए मानसून में मिट्टी की नमी और फसल सुरक्षा के 3 व्यावहारिक उपाय सरल हिंदी में लिखिए।',
  },
  {
    id: 'summary',
    prompt:
      'Explain quantum computing superposition and entanglement to a 12-year-old using a coin-flip analogy. Keep the response strictly under 70 words.',
  },
] as const;

export function isActiveProviderId(value: string): value is ActiveProviderId {
  return (
    value === 'groq' ||
    value === 'nvidia' ||
    value === 'gemini' ||
    value === 'cloudflare' ||
    value === 'openrouter' ||
    value === 'sarvam'
  );
}

export function getEligibleArenaModels(models: SelectableModelItem[]): SelectableModelItem[] {
  return models.filter((m) => {
    if (!m || m.id === 'auto') return false;
    if (m.backgroundOnly || m.userSelectableInChat === false) return false;
    if (m.id.toLowerCase() === 'gemini-pro-latest') return false;
    if (/hugging\s*face/i.test(m.id) || /hugging\s*face/i.test(m.name)) return false;
    return isActiveProviderId(m.tier);
  });
}

export function countCodeBlocks(text: string): number {
  const matches = String(text || '').match(/```/g);
  if (!matches) return 0;
  return Math.floor(matches.length / 2);
}

export function computeTextStats(text: string): {
  wordCount: number;
  charCount: number;
  codeBlockCount: number;
  approxTokens: number;
} {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { wordCount: 0, charCount: 0, codeBlockCount: 0, approxTokens: 0 };
  }
  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  const charCount = text.length;
  const codeBlockCount = countCodeBlocks(text);
  const approxTokens = Math.max(1, Math.round(wordCount * 1.33));
  return { wordCount, charCount, codeBlockCount, approxTokens };
}

export function computeSideMetrics(params: {
  text: string;
  totalLatencyMs: number;
  ttftMs?: number | null;
  streamed: boolean;
  reportedOutputTokens?: number | null;
}): ArenaSideMetrics {
  const stats = computeTextStats(params.text);
  const totalLatencyMs = Math.max(0, Math.round(params.totalLatencyMs || 0));
  const completionTokens =
    typeof params.reportedOutputTokens === 'number' && params.reportedOutputTokens > 0
      ? Math.round(params.reportedOutputTokens)
      : stats.approxTokens;

  const hasValidTtft =
    params.streamed && typeof params.ttftMs === 'number' && Number.isFinite(params.ttftMs) && params.ttftMs > 0;
  const ttftMs = hasValidTtft ? Math.round(params.ttftMs as number) : null;

  let tokensPerSec: number | null = null;
  if (completionTokens > 0 && totalLatencyMs > 0) {
    const genWindowMs =
      ttftMs !== null && totalLatencyMs - ttftMs > 50 ? totalLatencyMs - ttftMs : totalLatencyMs;
    const genSec = genWindowMs / 1000;
    if (genSec > 0.02) {
      tokensPerSec = Math.round(completionTokens / genSec);
    }
  }

  const charsPerSec =
    totalLatencyMs > 0 && stats.charCount > 0
      ? Math.round((stats.charCount / (totalLatencyMs / 1000)) * 10) / 10
      : 0;

  return {
    totalLatencyMs,
    ttftMs,
    completionTokens,
    tokensPerSec,
    charsPerSec,
    wordCount: stats.wordCount,
    charCount: stats.charCount,
    codeBlockCount: stats.codeBlockCount,
    streamed: Boolean(params.streamed),
  };
}

export function formatLatencyLabel(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatTtftLabel(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  return `${Math.round(ms)}ms`;
}

export function formatTpsLabel(tps: number | null | undefined): string {
  if (typeof tps !== 'number' || !Number.isFinite(tps) || tps <= 0) return '—';
  return `${Math.round(tps)} t/s`;
}

function getProviderLabel(tier: ActiveProviderId): string {
  switch (tier) {
    case 'groq':
      return PROVIDER_DISPLAY_NAMES.groq;
    case 'nvidia':
      return PROVIDER_DISPLAY_NAMES.nvidia;
    case 'gemini':
      return PROVIDER_DISPLAY_NAMES.gemini;
    case 'cloudflare':
      return PROVIDER_DISPLAY_NAMES.cloudflare;
    case 'openrouter':
      return PROVIDER_DISPLAY_NAMES.openrouter;
    case 'sarvam':
      return PROVIDER_DISPLAY_NAMES.sarvam;
  }
}

export function createBlindBattleAssignment(
  eligibleModels: SelectableModelItem[],
  rng: () => number = Math.random
): BlindBattleAssignment | null {
  const pool = getEligibleArenaModels(eligibleModels);
  if (pool.length < 2) return null;

  const firstIdx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * pool.length);
  const first = pool.at(firstIdx) ?? pool[0];

  // Prefer a second model from a different provider when available for richer battles
  const diffProviderPool = pool.filter((m) => m.id !== first.id && m.tier !== first.tier);
  const secondPool = diffProviderPool.length > 0 ? diffProviderPool : pool.filter((m) => m.id !== first.id);
  const secondIdx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * secondPool.length);
  const second = secondPool.at(secondIdx) ?? secondPool[0];

  const swap = rng() >= 0.5;
  const assignedA = swap ? second : first;
  const assignedB = swap ? first : second;

  const tierA: ActiveProviderId = isActiveProviderId(assignedA.tier) ? assignedA.tier : 'gemini';
  const tierB: ActiveProviderId = isActiveProviderId(assignedB.tier) ? assignedB.tier : 'groq';

  return {
    slotA: {
      slotLabel: 'Model A',
      modelId: assignedA.id,
      modelName: assignedA.name,
      providerId: tierA,
      providerName: getProviderLabel(tierA),
    },
    slotB: {
      slotLabel: 'Model B',
      modelId: assignedB.id,
      modelName: assignedB.name,
      providerId: tierB,
      providerName: getProviderLabel(tierB),
    },
    swapped: swap,
  };
}

export function sanitizeBlindErrorMessage(
  rawError: string,
  slotLabel: 'Model A' | 'Model B',
  sensitiveModels: Array<{ modelId?: string; modelName?: string; providerId?: string; providerName?: string }>
): string {
  const fallback = `${slotLabel} failed to return a response. Please retry or shuffle.`;
  let text = String(rawError || '').trim();
  if (!text) return fallback;

  const leakTokens = new Set<string>();
  for (const provider of ACTIVE_PROVIDER_IDS) {
    leakTokens.add(provider);
    leakTokens.add(getProviderLabel(provider));
  }
  leakTokens.add('google');
  leakTokens.add('anthropic');
  leakTokens.add('openai');
  leakTokens.add('deepseek');
  leakTokens.add('qwen');
  leakTokens.add('llama');
  leakTokens.add('gemma');
  leakTokens.add('nemotron');
  leakTokens.add('mistral');

  for (const item of sensitiveModels) {
    if (item.modelId) {
      leakTokens.add(item.modelId);
      const tail = item.modelId.split('/').pop();
      if (tail && tail.length >= 3) leakTokens.add(tail);
    }
    if (item.modelName) leakTokens.add(item.modelName);
    if (item.providerId) leakTokens.add(item.providerId);
    if (item.providerName) leakTokens.add(item.providerName);
  }

  const lower = text.toLowerCase();
  for (const token of leakTokens) {
    const clean = token.trim().toLowerCase();
    if (clean.length >= 3 && lower.includes(clean)) {
      return fallback;
    }
  }

  if (text.length > 160) return fallback;
  return text;
}

const PREFERRED_JUDGE_MODEL_IDS: readonly string[] = [
  'gemini-helium',
  'openai/gpt-oss-120b',
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'openai/gpt-oss-20b',
  '@cf/google/gemma-4-26b-a4b-it',
  'sarvam-105b',
  'openrouter/free',
];

export function selectDistinctJudgeModel(
  eligibleModels: SelectableModelItem[],
  excludeModelIds: string[]
): SelectableModelItem | null {
  const excludeSet = new Set(excludeModelIds.map((id) => id.trim().toLowerCase()));
  const pool = getEligibleArenaModels(eligibleModels).filter(
    (m) => !excludeSet.has(m.id.toLowerCase())
  );
  if (pool.length === 0) return null;

  for (const preferredId of PREFERRED_JUDGE_MODEL_IDS) {
    const found = pool.find((m) => m.id.toLowerCase() === preferredId.toLowerCase());
    if (found) return found;
  }
  return pool[0];
}

export function buildJudgePrompt(userPrompt: string, responseA: string, responseB: string): string {
  const safePrompt = String(userPrompt || '').slice(0, 2000);
  const safeA = String(responseA || '').slice(0, 4500);
  const safeB = String(responseB || '').slice(0, 4500);

  return [
    'You are an impartial, strict AI response evaluator.',
    'Compare Response A and Response B for the given user prompt. Do not favor length or position.',
    'Score each response from 1 to 10 (integers) on five criteria: accuracy, clarity, completeness, formatting, conciseness.',
    'Respond with ONLY a single valid JSON object matching this exact schema (no markdown commentary outside JSON):',
    '{"accuracy":{"A":8,"B":7},"clarity":{"A":8,"B":8},"completeness":{"A":7,"B":8},"formatting":{"A":8,"B":7},"conciseness":{"A":9,"B":6},"winner":"A","reasoning":"Short 1-2 sentence explanation."}',
    'Allowed values for "winner": "A", "B", or "tie".',
    '',
    'USER PROMPT:',
    safePrompt,
    '',
    'RESPONSE A:',
    safeA,
    '',
    'RESPONSE B:',
    safeB,
  ].join('\n');
}

function clampScore(val: unknown): number | null {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.max(1, Math.min(10, Math.round(num)));
}

function extractFirstJsonObject(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced && fenced[1] ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

export function parseJudgeVerdictJson(
  rawText: string,
  judgeModelId?: string
): ArenaJudgeVerdict | null {
  const jsonSlice = extractFirstJsonObject(String(rawText || ''));
  if (!jsonSlice) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const parsePair = (field: string): JudgeCriterionScore | null => {
    const raw =
      field === 'accuracy'
        ? obj.accuracy
        : field === 'clarity'
        ? obj.clarity
        : field === 'completeness'
        ? obj.completeness
        : field === 'formatting'
        ? obj.formatting
        : obj.conciseness;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const pair = raw as Record<string, unknown>;
    const scoreA = clampScore(pair.A ?? pair.a);
    const scoreB = clampScore(pair.B ?? pair.b);
    if (scoreA === null || scoreB === null) return null;
    return { A: scoreA, B: scoreB };
  };

  const accuracy = parsePair('accuracy');
  const clarity = parsePair('clarity');
  const completeness = parsePair('completeness');
  const formatting = parsePair('formatting');
  const conciseness = parsePair('conciseness');

  if (!accuracy || !clarity || !completeness || !formatting || !conciseness) {
    return null;
  }

  const rawWinner = String(obj.winner || '').trim().toLowerCase();
  const winner: 'A' | 'B' | 'tie' | null =
    rawWinner === 'a' || rawWinner === 'response a' || rawWinner === 'model a'
      ? 'A'
      : rawWinner === 'b' || rawWinner === 'response b' || rawWinner === 'model b'
      ? 'B'
      : rawWinner === 'tie' || rawWinner === 'draw'
      ? 'tie'
      : null;

  if (!winner) return null;

  const reasoning = String(obj.reasoning || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);

  const totalA = accuracy.A + clarity.A + completeness.A + formatting.A + conciseness.A;
  const totalB = accuracy.B + clarity.B + completeness.B + formatting.B + conciseness.B;

  return {
    scores: { accuracy, clarity, completeness, formatting, conciseness },
    totalA,
    totalB,
    winner,
    reasoning: reasoning || 'Evaluated across accuracy, clarity, completeness, formatting, and conciseness.',
    judgeModelId,
  };
}

function isValidProviderMetricEntry(val: unknown): val is ProviderBenchmarkMetric {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const rec = val as Record<string, unknown>;
  return typeof rec.providerId === 'string' && typeof rec.status === 'string';
}

function isValidBattleRecord(val: unknown): val is ArenaBattleRecord {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const rec = val as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    typeof rec.timestamp === 'number' &&
    (rec.winner === 'A' || rec.winner === 'B' || rec.winner === 'tie' || rec.winner === 'both_bad') &&
    typeof rec.sideA === 'object' &&
    rec.sideA !== null &&
    typeof rec.sideB === 'object' &&
    rec.sideB !== null
  );
}

export function parseBenchmarkStoragePayload(
  rawJson: string | null | undefined,
  fallbackMetrics: Record<string, ProviderBenchmarkMetric> = {}
): ParsedBenchmarkStorage {
  if (!rawJson) {
    return { metrics: { ...fallbackMetrics }, arenaBattles: [], wasLegacyFormat: false };
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { metrics: { ...fallbackMetrics }, arenaBattles: [], wasLegacyFormat: false };
    }
    const obj = parsed as Record<string, unknown>;

    // V2 additive envelope format
    if (obj.providerMetrics && typeof obj.providerMetrics === 'object' && !Array.isArray(obj.providerMetrics)) {
      const metricMap = new Map<string, ProviderBenchmarkMetric>(Object.entries(fallbackMetrics));
      const rawPm = obj.providerMetrics as Record<string, unknown>;
      for (const [key, val] of Object.entries(rawPm)) {
        if (isActiveProviderId(key) && isValidProviderMetricEntry(val)) {
          metricMap.set(key, val);
        }
      }
      const rawBattles = Array.isArray(obj.arenaBattles) ? obj.arenaBattles : [];
      const arenaBattles = rawBattles.filter(isValidBattleRecord).slice(-200);
      return { metrics: Object.fromEntries(metricMap), arenaBattles, wasLegacyFormat: false };
    }

    // Legacy flat Record<string, ProviderBenchmarkMetric> format
    const metricMap = new Map<string, ProviderBenchmarkMetric>(Object.entries(fallbackMetrics));
    let foundMetric = false;
    for (const [key, val] of Object.entries(obj)) {
      if (isActiveProviderId(key) && isValidProviderMetricEntry(val)) {
        metricMap.set(key, val);
        foundMetric = true;
      }
    }
    return {
      metrics: foundMetric ? Object.fromEntries(metricMap) : { ...fallbackMetrics },
      arenaBattles: [],
      wasLegacyFormat: foundMetric,
    };
  } catch {
    return { metrics: { ...fallbackMetrics }, arenaBattles: [], wasLegacyFormat: false };
  }
}

export function serializeBenchmarkStoragePayload(
  metrics: Record<string, ProviderBenchmarkMetric>,
  arenaBattles: ArenaBattleRecord[]
): string {
  const envelope: BenchmarkStorageEnvelope = {
    version: 2,
    providerMetrics: metrics,
    arenaBattles: arenaBattles.slice(-200),
  };
  return JSON.stringify(envelope);
}

export function appendArenaBattleToStorage(record: ArenaBattleRecord): ArenaBattleRecord[] {
  try {
    const existingRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(BENCHMARK_STORAGE_KEY) : null;
    const parsed = parseBenchmarkStoragePayload(existingRaw);
    const nextBattles = [...parsed.arenaBattles, record].slice(-200);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        BENCHMARK_STORAGE_KEY,
        serializeBenchmarkStoragePayload(parsed.metrics, nextBattles)
      );
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(ARENA_BATTLES_UPDATED_EVENT));
    }
    return nextBattles;
  } catch {
    return [record];
  }
}

export function resetArenaBattlesInStorage(): void {
  try {
    const existingRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(BENCHMARK_STORAGE_KEY) : null;
    const parsed = parseBenchmarkStoragePayload(existingRaw);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        BENCHMARK_STORAGE_KEY,
        serializeBenchmarkStoragePayload(parsed.metrics, [])
      );
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(ARENA_BATTLES_UPDATED_EVENT));
    }
  } catch {
    // ignore storage errors
  }
}

export function computeArenaWinRates(battles: ArenaBattleRecord[]): ArenaWinRateEntry[] {
  const statsMap = new Map<ActiveProviderId, ArenaWinRateEntry>();

  const ensure = (pid: ActiveProviderId): ArenaWinRateEntry => {
    const existing = statsMap.get(pid);
    if (existing) return existing;
    const created: ArenaWinRateEntry = {
      providerId: pid,
      providerName: getProviderLabel(pid),
      wins: 0,
      losses: 0,
      ties: 0,
      bothBad: 0,
      total: 0,
      winRatePct: 0,
    };
    statsMap.set(pid, created);
    return created;
  };

  for (const battle of battles) {
    const pidA = battle.sideA?.providerId;
    const pidB = battle.sideB?.providerId;
    if (!pidA || !pidB || !isActiveProviderId(pidA) || !isActiveProviderId(pidB)) continue;

    const entryA = ensure(pidA);
    const entryB = ensure(pidB);
    entryA.total += 1;
    entryB.total += 1;

    if (battle.winner === 'A') {
      entryA.wins += 1;
      entryB.losses += 1;
    } else if (battle.winner === 'B') {
      entryB.wins += 1;
      entryA.losses += 1;
    } else if (battle.winner === 'tie') {
      entryA.ties += 1;
      entryB.ties += 1;
    } else {
      entryA.bothBad += 1;
      entryB.bothBad += 1;
    }
  }

  const list = Array.from(statsMap.values()).map((entry) => {
    const decisive = entry.wins + entry.losses;
    const winRatePct = decisive > 0 ? Math.round((entry.wins / decisive) * 100) : 0;
    return { ...entry, winRatePct };
  });

  return list.sort((a, b) => b.winRatePct - a.winRatePct || b.wins - a.wins || a.providerName.localeCompare(b.providerName));
}

export function formatBattleMarkdown(params: {
  prompt: string;
  mode: ArenaMode;
  revealed: boolean;
  labelA: string;
  labelB: string;
  textA: string;
  textB: string;
  metricsA: ArenaSideMetrics;
  metricsB: ArenaSideMetrics;
  winner: ArenaVoteChoice | null;
  judgeVerdict: ArenaJudgeVerdict | null;
}): string {
  const {
    prompt,
    mode,
    revealed,
    labelA,
    labelB,
    textA,
    textB,
    metricsA,
    metricsB,
    winner,
    judgeVerdict,
  } = params;

  const winnerText =
    winner === 'A'
      ? labelA
      : winner === 'B'
      ? labelB
      : winner === 'tie'
      ? 'Tie'
      : winner === 'both_bad'
      ? 'Both are bad'
      : 'Not voted yet';

  const lines: string[] = [
    '# Model Arena Battle Report',
    '',
    `- **Mode:** ${mode === 'blind' ? (revealed ? 'Blind Battle (Revealed)' : 'Blind Battle (Anonymous)') : 'Manual Compare'}`,
    `- **Winner:** ${winnerText}`,
    '',
    '## Prompt',
    prompt.trim(),
    '',
    '## Metrics Comparison',
    `| Metric | ${labelA} | ${labelB} |`,
    '| --- | --- | --- |',
    `| Total Latency | ${formatLatencyLabel(metricsA.totalLatencyMs)} | ${formatLatencyLabel(metricsB.totalLatencyMs)} |`,
    `| TTFT | ${formatTtftLabel(metricsA.ttftMs)} | ${formatTtftLabel(metricsB.ttftMs)} |`,
    `| Output Tokens (est.) | ${metricsA.completionTokens || '—'} | ${metricsB.completionTokens || '—'} |`,
    `| Speed (TPS) | ${formatTpsLabel(metricsA.tokensPerSec)} | ${formatTpsLabel(metricsB.tokensPerSec)} |`,
    `| Words / Chars | ${metricsA.wordCount} / ${metricsA.charCount} | ${metricsB.wordCount} / ${metricsB.charCount} |`,
    `| Code Blocks | ${metricsA.codeBlockCount} | ${metricsB.codeBlockCount} |`,
    '',
  ];

  if (judgeVerdict) {
    lines.push(
      '## Autonomous AI Judge Rubric (1–10)',
      `- **Judge Verdict:** ${judgeVerdict.winner === 'tie' ? 'Tie' : `Response ${judgeVerdict.winner}`} (${judgeVerdict.totalA}/50 vs ${judgeVerdict.totalB}/50)`,
      `- **Reasoning:** ${judgeVerdict.reasoning}`,
      '',
      '| Criterion | A | B |',
      '| --- | --- | --- |',
      `| Accuracy | ${judgeVerdict.scores.accuracy.A} | ${judgeVerdict.scores.accuracy.B} |`,
      `| Clarity | ${judgeVerdict.scores.clarity.A} | ${judgeVerdict.scores.clarity.B} |`,
      `| Completeness | ${judgeVerdict.scores.completeness.A} | ${judgeVerdict.scores.completeness.B} |`,
      `| Formatting | ${judgeVerdict.scores.formatting.A} | ${judgeVerdict.scores.formatting.B} |`,
      `| Conciseness | ${judgeVerdict.scores.conciseness.A} | ${judgeVerdict.scores.conciseness.B} |`,
      ''
    );
  }

  lines.push(
    `## ${labelA}`,
    textA.trim() || '_(no response)_',
    '',
    `## ${labelB}`,
    textB.trim() || '_(no response)_',
    ''
  );

  return lines.join('\n');
}
