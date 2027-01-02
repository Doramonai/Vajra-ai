/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Upstream Request Governor (Group P1 / P2 / P6)
 * - Zero external dependencies; erasable TypeScript so `node server.ts` runs natively.
 * - Per-request scope via AsyncLocalStorage (`enterUpstreamContext(requestId, fn)`).
 * - Enforces caps on OpenRouter, NVIDIA, Cloudflare, and Gemini ONLY.
 * - Groq and Sarvam are NEVER governed (blocked calls never apply to them).
 * - Honors `UPSTREAM_GOVERNOR=off` to bypass governance.
 * - Records real per-provider/model diagnostics counters (never fake/simulated values).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

export type GovernedProvider = 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini' | 'groq' | 'sarvam';

export type GovernorBlockReason =
  | 'distinct_models_cap'
  | 'attempts_per_model_cap'
  | 'model_cooldown'
  | 'provider_cooldown'
  | 'rpm_budget';

export const GOVERNOR_MAX_DISTINCT_MODELS = 20;
export const GOVERNOR_EXTRA_FAST_FAIL_SLOTS = 1;
export const GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST = 30;
export const GOVERNOR_FAST_FAIL_THRESHOLD_MS = 2_000;
export const GOVERNOR_MAX_ATTEMPTS_PER_MODEL = 3;
export const GOVERNOR_MAX_CONSECUTIVE_PROVIDER_FAILURES_PER_TURN = 2;
export const GOVERNOR_DEFAULT_429_COOLDOWN_MS = 15_000;
export const GOVERNOR_DEFAULT_5XX_TIMEOUT_COOLDOWN_MS = 8_000;
export const GOVERNOR_MAX_COOLDOWN_MS = 45_000;
export const GOVERNOR_PROVIDER_COOLDOWN_TRIGGER_MODELS = 3;
export const GOVERNOR_PROVIDER_COOLDOWN_WINDOW_MS = 15_000;
export const GOVERNOR_RPM_WINDOW_MS = 60_000;

export function isPayloadClassStatus(status: number): boolean {
  return status === 400 || status === 404 || status === 413 || status === 422;
}

export function isGovernorDisabled(): boolean {
  return String(process.env.UPSTREAM_GOVERNOR || '').trim().toLowerCase() === 'off';
}

export function isGovernedProvider(provider: string | undefined | null): provider is 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini' {
  const p = String(provider || '').trim().toLowerCase();
  return p === 'openrouter' || p === 'nvidia' || p === 'cloudflare' || p === 'gemini';
}

function getEnvRpmLimit(envKey: 'GOVERNOR_OPENROUTER_FREE_RPM' | 'GOVERNOR_NVIDIA_RPM', fallback: number): number {
  const rawStr =
    envKey === 'GOVERNOR_OPENROUTER_FREE_RPM'
      ? process.env.GOVERNOR_OPENROUTER_FREE_RPM
      : process.env.GOVERNOR_NVIDIA_RPM;
  const raw = Number(rawStr);
  if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  return fallback;
}

export function getProviderRpmLimit(provider: string, model: string): number | null {
  const p = provider.toLowerCase();
  const m = model.toLowerCase();
  if (p === 'openrouter' && (m.endsWith(':free') || m === 'openrouter/free')) {
    return getEnvRpmLimit('GOVERNOR_OPENROUTER_FREE_RPM', 15);
  }
  if (p === 'nvidia') {
    return getEnvRpmLimit('GOVERNOR_NVIDIA_RPM', 30);
  }
  return null;
}

export function deriveAccountKey(authHeader?: string | null): string {
  const raw = String(authHeader || '').trim();
  if (!raw) return 'default';
  const normalized = raw.replace(/^Bearer\s+/i, '').trim();
  if (!normalized) return 'default';
  return createHash('sha256').update(normalized).digest('hex').slice(0, 12);
}

export function parseRetryAfterMs(headers?: Headers | Record<string, string | string[] | undefined> | null): number | null {
  if (!headers) return null;
  let raw: string | undefined;
  if (typeof (headers as Headers).get === 'function') {
    raw = (headers as Headers).get('retry-after') ?? undefined;
  } else {
    const rec = headers as Record<string, string | string[] | undefined>;
    const val = Object.entries(rec).find(([k]) => k.toLowerCase() === 'retry-after')?.[1];
    raw = Array.isArray(val) ? val[0] : val;
  }
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(GOVERNOR_MAX_COOLDOWN_MS, Math.round(asSeconds * 1000));
  }
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const delta = asDate - Date.now();
    if (delta <= 0) return 0;
    return Math.min(GOVERNOR_MAX_COOLDOWN_MS, delta);
  }
  return null;
}

export type ErrorSource = 'UPSTREAM_GOVERNOR' | 'PROVIDER' | 'INTERNAL';

export interface ErrorProvenanceMeta {
  errorSource: ErrorSource;
  httpStatus?: number;
  provider?: string;
  model?: string;
  governorReason?: GovernorBlockReason;
  retryAfterMs?: number;
}

export interface UpstreamGovernorBlockEvent {
  errorSource: 'UPSTREAM_GOVERNOR';
  httpStatus: 429;
  provider: 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini';
  model: string;
  reason: GovernorBlockReason;
  retryAfterMs: number;
  message: string;
}

export type UpstreamGovernorBlockListener = (event: UpstreamGovernorBlockEvent) => void;

export type CodeRequestStage = 'initial' | 'continuation' | 'repair';

export type CodeStageStopReason =
  | 'completed'
  | 'governor_limit'
  | 'provider_failure'
  | 'http_503'
  | 'timeout'
  | 'client_aborted'
  | 'budget_exhausted';

export interface CodeRequestBudget {
  requestId: string;
  maxInitialAttempts: number;
  maxContinuationPasses: number;
  maxRepairPasses: number;
  reserveRepairSlot: boolean;
  initialAttempts: number;
  continuationPasses: number;
  repairPasses: number;
  stopReason: CodeStageStopReason;
  lastStage: CodeRequestStage;
}

export function createCodeRequestBudget(options?: {
  requestId?: string;
  maxInitialAttempts?: number;
  maxContinuationPasses?: number;
  maxRepairPasses?: number;
  reserveRepairSlot?: boolean;
}): CodeRequestBudget {
  return {
    requestId: options?.requestId || requestStorage.getStore()?.requestId || 'unknown',
    maxInitialAttempts: Math.max(1, options?.maxInitialAttempts ?? 6),
    maxContinuationPasses: Math.max(0, options?.maxContinuationPasses ?? 3),
    maxRepairPasses: Math.max(0, options?.maxRepairPasses ?? 1),
    reserveRepairSlot: options?.reserveRepairSlot !== false,
    initialAttempts: 0,
    continuationPasses: 0,
    repairPasses: 0,
    stopReason: 'completed',
    lastStage: 'initial',
  };
}

interface UpstreamRequestContext {
  requestId: string;
  distinctModelsByAccount: Map<string, Set<string>>;
  attemptsByModelKey: Map<string, number>;
  totalCallsByAccount: Map<string, number>;
  fastFailedModelsByAccount: Map<string, Set<string>>;
  blockedModelsByAccount: Map<string, Set<string>>;
  extraSlotUsedByAccount: Set<string>;
  consecutiveFailuresByProvider: Map<string, number>;
  codeStageCounts: Map<CodeRequestStage, number>;
  onBlock?: UpstreamGovernorBlockListener;
}

const requestStorage = new AsyncLocalStorage<UpstreamRequestContext>();

export function enterUpstreamContext<T>(requestId: string, fn: () => T): T {
  const ctx: UpstreamRequestContext = {
    requestId: requestId || 'unknown',
    distinctModelsByAccount: new Map(),
    attemptsByModelKey: new Map(),
    totalCallsByAccount: new Map(),
    fastFailedModelsByAccount: new Map(),
    blockedModelsByAccount: new Map(),
    extraSlotUsedByAccount: new Set(),
    consecutiveFailuresByProvider: new Map(),
    codeStageCounts: new Map(),
  };
  return requestStorage.run(ctx, fn);
}

export function registerUpstreamBlockListener(listener: UpstreamGovernorBlockListener | undefined): void {
  const ctx = requestStorage.getStore();
  if (ctx) {
    ctx.onBlock = listener;
  }
}

function notifyGovernorBlock(event: UpstreamGovernorBlockEvent): void {
  const ctx = requestStorage.getStore();
  if (!ctx?.onBlock) return;
  try {
    ctx.onBlock(event);
  } catch {
    // Never let diagnostics emission interrupt provider fallback flow
  }
}

export function getUpstreamContext(): UpstreamRequestContext | undefined {
  return requestStorage.getStore();
}

export function recordCodeStageInContext(stage: CodeRequestStage): void {
  const ctx = requestStorage.getStore();
  if (!ctx) return;
  ctx.codeStageCounts.set(stage, (ctx.codeStageCounts.get(stage) || 0) + 1);
}

export function getCodeStageCountsInContext(): Record<CodeRequestStage, number> {
  const ctx = requestStorage.getStore();
  return {
    initial: ctx?.codeStageCounts.get('initial') || 0,
    continuation: ctx?.codeStageCounts.get('continuation') || 0,
    repair: ctx?.codeStageCounts.get('repair') || 0,
  };
}

function getMaxTotalCallsInContext(): number {
  const ctx = requestStorage.getStore();
  if (!ctx) return 0;
  let highest = 0;
  for (const count of ctx.totalCallsByAccount.values()) {
    if (count > highest) highest = count;
  }
  return highest;
}

export function canContinueCode(
  budget: CodeRequestBudget,
  options?: { provider?: string; model?: string; accountKey?: string; currentHtmlLength?: number }
): { allowed: boolean; reason: CodeStageStopReason } {
  if (budget.continuationPasses >= budget.maxContinuationPasses) {
    return { allowed: false, reason: 'budget_exhausted' };
  }
  const ctx = requestStorage.getStore();
  const provider = String(options?.provider || '').toLowerCase();
  const model = options?.model || '';
  const accountKey = options?.accountKey ?? 'default';
  const reserveSlots = budget.reserveRepairSlot && budget.repairPasses < budget.maxRepairPasses ? 1 : 0;

  if (ctx && isGovernedProvider(provider)) {
    const providerAcctKey = `${provider}::${accountKey}`;
    const totalCalls = ctx.totalCallsByAccount.get(providerAcctKey) || 0;
    if (totalCalls + reserveSlots >= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST) {
      return { allowed: false, reason: 'governor_limit' };
    }
    if (model) {
      const modelKey = `${provider}::${accountKey}::${model}`;
      const modelAttempts = ctx.attemptsByModelKey.get(modelKey) || 0;
      if (modelAttempts + reserveSlots >= GOVERNOR_MAX_ATTEMPTS_PER_MODEL) {
        return { allowed: false, reason: 'governor_limit' };
      }
    }
  } else if (getMaxTotalCallsInContext() + reserveSlots >= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST) {
    return { allowed: false, reason: 'governor_limit' };
  }

  return { allowed: true, reason: 'completed' };
}

export function canRepairCode(
  budget: CodeRequestBudget,
  options?: { provider?: string; model?: string; accountKey?: string }
): { allowed: boolean; reason: CodeStageStopReason } {
  if (budget.repairPasses >= budget.maxRepairPasses) {
    return { allowed: false, reason: 'budget_exhausted' };
  }
  const ctx = requestStorage.getStore();
  const provider = String(options?.provider || '').toLowerCase();
  const model = options?.model || '';
  const accountKey = options?.accountKey ?? 'default';

  if (ctx && isGovernedProvider(provider)) {
    const providerAcctKey = `${provider}::${accountKey}`;
    const totalCalls = ctx.totalCallsByAccount.get(providerAcctKey) || 0;
    if (totalCalls >= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST) {
      return { allowed: false, reason: 'governor_limit' };
    }
    if (model) {
      const modelKey = `${provider}::${accountKey}::${model}`;
      const modelAttempts = ctx.attemptsByModelKey.get(modelKey) || 0;
      if (modelAttempts >= GOVERNOR_MAX_ATTEMPTS_PER_MODEL) {
        return { allowed: false, reason: 'governor_limit' };
      }
    }
  }
  return { allowed: true, reason: 'completed' };
}

export function recordCodeStageUsage(
  budget: CodeRequestBudget,
  stage: CodeRequestStage,
  stopReason: CodeStageStopReason = 'completed'
): void {
  budget.lastStage = stage;
  budget.stopReason = stopReason;
  if (stage === 'initial') {
    budget.initialAttempts += 1;
  } else if (stage === 'continuation') {
    budget.continuationPasses += 1;
  } else if (stage === 'repair') {
    budget.repairPasses += 1;
  }
  recordCodeStageInContext(stage);
}

export function classifyCodeStageStopReason(err: unknown, httpStatus?: number): CodeStageStopReason {
  if (err instanceof UpstreamGovernorError || httpStatus === 429) {
    return err instanceof UpstreamGovernorError ? 'governor_limit' : 'provider_failure';
  }
  if (httpStatus === 503) {
    return 'http_503';
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/\b503\b|service unavailable|overloaded/i.test(msg)) {
    return 'http_503';
  }
  if (/abort|client disconnected/i.test(msg)) {
    return 'client_aborted';
  }
  if (/timeout|timed\s*out|etimedout/i.test(msg)) {
    return 'timeout';
  }
  if (/governor/i.test(msg)) {
    return 'governor_limit';
  }
  return 'provider_failure';
}

export function recordProviderAttemptOutcome(provider: string, success: boolean): void {
  const ctx = requestStorage.getStore();
  if (!ctx) return;
  const p = String(provider || '').trim().toLowerCase();
  if (success) {
    ctx.consecutiveFailuresByProvider.set(p, 0);
  } else {
    const cur = ctx.consecutiveFailuresByProvider.get(p) || 0;
    ctx.consecutiveFailuresByProvider.set(p, cur + 1);
  }
}

export function isProviderCongestedInContext(
  provider: string,
  maxConsecutiveFailures: number = GOVERNOR_MAX_CONSECUTIVE_PROVIDER_FAILURES_PER_TURN
): boolean {
  const ctx = requestStorage.getStore();
  if (!ctx) return false;
  const p = String(provider || '').trim().toLowerCase();
  const failures = ctx.consecutiveFailuresByProvider.get(p) || 0;
  return failures >= maxConsecutiveFailures;
}

export function isDistinctModelsCapReached(
  provider: 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini',
  accountKey: string
): boolean {
  const ctx = requestStorage.getStore();
  if (!ctx) return false;
  const providerAcctKey = `${provider}::${accountKey}`;
  const totalCalls = ctx.totalCallsByAccount.get(providerAcctKey) || 0;
  if (totalCalls >= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST) return true;
  const distinctSet = ctx.distinctModelsByAccount.get(providerAcctKey);
  return Boolean(distinctSet && distinctSet.size >= GOVERNOR_MAX_DISTINCT_MODELS);
}

interface CooldownEntry {
  until: number;
  reason: string;
}

interface Model429Event {
  model: string;
  ts: number;
}

interface ModelMetricsBucket {
  provider: string;
  model: string;
  requestsSent: number;
  okCount: number;
  lastSuccessAt: number;
  status429: number;
  status5xx: number;
  timeouts: number;
  emptyOutputs: number;
  blockedByReason: Record<GovernorBlockReason, number>;
  ttftSamplesMs: number[];
}

const MAX_TTFT_SAMPLES = 200;

const modelCooldowns = new Map<string, CooldownEntry>();
const providerCooldowns = new Map<string, CooldownEntry>();
const providerRecent429Models = new Map<string, Model429Event[]>();
const rpmWindows = new Map<string, number[]>();
const metricsByModel = new Map<string, ModelMetricsBucket>();
const fallbackReasonHistogram = new Map<string, number>();

function getOrCreateMetrics(provider: string, model: string): ModelMetricsBucket {
  const p = provider.toLowerCase() || 'unknown';
  const m = model || 'unknown';
  const key = `${p}::${m}`;
  let bucket = metricsByModel.get(key);
  if (!bucket) {
    bucket = {
      provider: p,
      model: m,
      requestsSent: 0,
      okCount: 0,
      lastSuccessAt: 0,
      status429: 0,
      status5xx: 0,
      timeouts: 0,
      emptyOutputs: 0,
      blockedByReason: {
        distinct_models_cap: 0,
        attempts_per_model_cap: 0,
        model_cooldown: 0,
        provider_cooldown: 0,
        rpm_budget: 0,
      },
      ttftSamplesMs: [],
    };
    metricsByModel.set(key, bucket);
  }
  return bucket;
}

export function recordUpstreamTtft(provider: string, model: string, ttftMs: number): void {
  if (!Number.isFinite(ttftMs) || ttftMs < 0) return;
  const bucket = getOrCreateMetrics(provider, model);
  bucket.ttftSamplesMs.push(Math.round(ttftMs));
  if (bucket.ttftSamplesMs.length > MAX_TTFT_SAMPLES) {
    bucket.ttftSamplesMs.shift();
  }
}

export function recordUpstreamEmptyOutput(provider: string, model: string): void {
  const bucket = getOrCreateMetrics(provider, model);
  bucket.emptyOutputs += 1;
}

export function recordUpstreamFallbackReason(reason: string): void {
  const clean = String(reason || '').trim().slice(0, 120);
  if (!clean) return;
  fallbackReasonHistogram.set(clean, (fallbackReasonHistogram.get(clean) || 0) + 1);
}

function computePercentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted.at(idx) ?? null;
}

function detectProviderFromUrl(urlStr: string): GovernedProvider | null {
  const u = urlStr.toLowerCase();
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('integrate.api.nvidia.com')) return 'nvidia';
  if (u.includes('api.cloudflare.com')) return 'cloudflare';
  if (u.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (u.includes('api.groq.com')) return 'groq';
  if (u.includes('api.sarvam.ai')) return 'sarvam';
  return null;
}

function extractModelFromInit(init?: RequestInit, urlStr?: string): string {
  if (init?.body && typeof init.body === 'string') {
    try {
      const parsed = JSON.parse(init.body) as { model?: unknown };
      if (typeof parsed?.model === 'string' && parsed.model.trim()) {
        return parsed.model.trim();
      }
    } catch {
      // ignore non-JSON bodies
    }
  }
  if (urlStr) {
    const match = urlStr.match(/\/models\/([^?/]+)/i);
    if (match?.[1]) return match[1];
  }
  return 'unknown';
}

function extractAuthHeader(headers?: HeadersInit): string | undefined {
  if (!headers) return undefined;
  if (headers instanceof Headers) {
    return headers.get('authorization') ?? headers.get('Authorization') ?? undefined;
  }
  if (Array.isArray(headers)) {
    const entry = headers.find(([k]) => k.toLowerCase() === 'authorization');
    return entry?.[1];
  }
  return Object.entries(headers as Record<string, string>).find(
    ([k]) => k.toLowerCase() === 'authorization'
  )?.[1];
}

function pruneRpmWindow(key: string, now: number): number[] {
  const arr = rpmWindows.get(key);
  if (!arr) return [];
  const cutoff = now - GOVERNOR_RPM_WINDOW_MS;
  const fresh = arr.filter((t) => t > cutoff);
  rpmWindows.set(key, fresh);
  return fresh;
}

function isClientDisconnectError(err: unknown, callerSignal?: AbortSignal): boolean {
  if (callerSignal?.aborted) {
    const reasonMsg = String((callerSignal as AbortSignal & { reason?: unknown }).reason || '');
    if (/deadline/i.test(reasonMsg)) return false;
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return /client disconnect/i.test(msg);
}

export function isProviderInCooldown(provider: string, accountKey = 'default'): boolean {
  const p = String(provider || '').trim().toLowerCase();
  const key = `${p}::${accountKey || 'default'}`;
  const entry = providerCooldowns.get(key);
  if (!entry) return false;
  if (entry.until <= Date.now()) {
    providerCooldowns.delete(key);
    return false;
  }
  return true;
}

export function isModelInCooldown(provider: string, model: string, accountKey = 'default'): boolean {
  const p = String(provider || '').trim().toLowerCase();
  const key = `${p}::${accountKey || 'default'}::${model}`;
  const entry = modelCooldowns.get(key);
  if (!entry) return false;
  if (entry.until <= Date.now()) {
    modelCooldowns.delete(key);
    return false;
  }
  return true;
}

/**
 * Orders candidate models by cooldown status, recent success, and error count
 * BEFORE the per-request distinct-model cap is applied.
 * Stable sort: preserves caller order on ties.
 */
export function orderCandidatesByHealth(
  provider: string,
  models: readonly string[],
  accountKey = 'default',
  pinnedModel?: string
): string[] {
  const p = String(provider || '').trim().toLowerCase();
  const acct = accountKey || 'default';
  if (models.length <= 1) return [...models];
  const hasPin = Boolean(pinnedModel && pinnedModel !== 'auto' && models.includes(pinnedModel));
  const targetModels = hasPin ? models.filter((m) => m !== pinnedModel) : models;
  const decorated = targetModels.map((model, idx) => {
    const cooled = isModelInCooldown(p, model, acct);
    const bucket = metricsByModel.get(`${p}::${model}`);
    const lastSuccessAt = bucket?.lastSuccessAt || 0;
    const okCount = bucket?.okCount || 0;
    const errorCount = (bucket?.status429 || 0) + (bucket?.status5xx || 0) + (bucket?.timeouts || 0);
    // Health tier: 0 = recently succeeded, 1 = healthy untried/no errors, 2 = degraded with errors
    const healthTier = okCount > 0 && lastSuccessAt > 0 ? 0 : errorCount === 0 ? 1 : 2;
    return { model, idx, cooled, healthTier, lastSuccessAt, errorCount };
  });
  decorated.sort((a, b) => {
    if (a.cooled !== b.cooled) return a.cooled ? 1 : -1;
    if (a.healthTier !== b.healthTier) return a.healthTier - b.healthTier;
    if (a.healthTier === 0 && a.lastSuccessAt !== b.lastSuccessAt) {
      return b.lastSuccessAt - a.lastSuccessAt;
    }
    if (a.healthTier === 2 && a.errorCount !== b.errorCount) {
      return a.errorCount - b.errorCount;
    }
    return a.idx - b.idx;
  });
  const ordered = decorated.map((d) => d.model);
  return hasPin && pinnedModel ? [pinnedModel, ...ordered] : ordered;
}

function recordRequestOutcomeForExtraSlot(
  provider: 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini',
  model: string,
  accountKey: string,
  kind: 'fast_429_503' | 'blocked'
): void {
  const ctx = requestStorage.getStore();
  if (!ctx) return;
  const providerAcctKey = `${provider}::${accountKey}`;
  const target = kind === 'fast_429_503' ? ctx.fastFailedModelsByAccount : ctx.blockedModelsByAccount;
  let set = target.get(providerAcctKey);
  if (!set) {
    set = new Set();
    target.set(providerAcctKey, set);
  }
  set.add(model);
}

function canUseFastFailExtraSlot(
  ctx: UpstreamRequestContext,
  providerAcctKey: string,
  distinctSet: Set<string>,
  allowFastFailExtraSlot: boolean
): boolean {
  if (!allowFastFailExtraSlot) return false;
  if (ctx.extraSlotUsedByAccount.has(providerAcctKey)) return false;
  if (distinctSet.size !== GOVERNOR_MAX_DISTINCT_MODELS) return false;
  const fastFailed = ctx.fastFailedModelsByAccount.get(providerAcctKey);
  const blocked = ctx.blockedModelsByAccount.get(providerAcctKey);
  for (const m of distinctSet) {
    if (!fastFailed?.has(m) && !blocked?.has(m)) {
      return false;
    }
  }
  return true;
}

function checkAndAcquireSlot(
  provider: 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini',
  model: string,
  accountKey: string,
  options?: { allowFastFailExtraSlot?: boolean }
): { allowed: true } | { allowed: false; reason: GovernorBlockReason; retryAfterMs: number; message: string } {
  const now = Date.now();
  const providerAcctKey = `${provider}::${accountKey}`;
  const modelKey = `${provider}::${accountKey}::${model}`;

  // 1. Provider-wide cooldown check
  const pCool = providerCooldowns.get(providerAcctKey);
  if (pCool && pCool.until > now) {
    recordRequestOutcomeForExtraSlot(provider, model, accountKey, 'blocked');
    return {
      allowed: false,
      reason: 'provider_cooldown',
      retryAfterMs: pCool.until - now,
      message: `Upstream governor: ${provider} provider-wide cooldown active (${pCool.reason})`,
    };
  }
  if (pCool && pCool.until <= now) {
    providerCooldowns.delete(providerAcctKey);
  }

  // 2. Per-model cooldown check
  const mCool = modelCooldowns.get(modelKey);
  if (mCool && mCool.until > now) {
    recordRequestOutcomeForExtraSlot(provider, model, accountKey, 'blocked');
    return {
      allowed: false,
      reason: 'model_cooldown',
      retryAfterMs: mCool.until - now,
      message: `Upstream governor: ${provider}/${model} cooldown active (${mCool.reason})`,
    };
  }
  if (mCool && mCool.until <= now) {
    modelCooldowns.delete(modelKey);
  }

  // 3. Per-request caps via AsyncLocalStorage
  const ctx = requestStorage.getStore();
  let useExtraSlot = false;
  if (ctx) {
    const totalCalls = ctx.totalCallsByAccount.get(providerAcctKey) || 0;
    if (totalCalls >= GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST) {
      return {
        allowed: false,
        reason: 'distinct_models_cap',
        retryAfterMs: 1_000,
        message: `Upstream governor: max ${GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST} total upstream calls per request reached for ${provider}`,
      };
    }
    let distinctSet = ctx.distinctModelsByAccount.get(providerAcctKey);
    if (!distinctSet) {
      distinctSet = new Set();
      ctx.distinctModelsByAccount.set(providerAcctKey, distinctSet);
    }
    if (!distinctSet.has(model) && distinctSet.size >= GOVERNOR_MAX_DISTINCT_MODELS) {
      if (canUseFastFailExtraSlot(ctx, providerAcctKey, distinctSet, Boolean(options?.allowFastFailExtraSlot))) {
        useExtraSlot = true;
      } else {
        return {
          allowed: false,
          reason: 'distinct_models_cap',
          retryAfterMs: 1_000,
          message: `Upstream governor: max ${GOVERNOR_MAX_DISTINCT_MODELS} distinct models per request reached for ${provider}`,
        };
      }
    }
    const priorAttempts = ctx.attemptsByModelKey.get(modelKey) || 0;
    if (priorAttempts >= GOVERNOR_MAX_ATTEMPTS_PER_MODEL) {
      return {
        allowed: false,
        reason: 'attempts_per_model_cap',
        retryAfterMs: 1_000,
        message: `Upstream governor: max ${GOVERNOR_MAX_ATTEMPTS_PER_MODEL} attempts reached for ${provider}/${model}`,
      };
    }
  }

  // 4. Sliding-window RPM budget
  const rpmLimit = getProviderRpmLimit(provider, model);
  if (rpmLimit !== null) {
    const rpmKey = provider === 'openrouter' ? `${providerAcctKey}::free` : providerAcctKey;
    const fresh = pruneRpmWindow(rpmKey, now);
    if (fresh.length >= rpmLimit) {
      const oldest = fresh[0];
      const retryAfterMs = Math.min(GOVERNOR_MAX_COOLDOWN_MS, Math.max(1_000, oldest + GOVERNOR_RPM_WINDOW_MS - now));
      return {
        allowed: false,
        reason: 'rpm_budget',
        retryAfterMs,
        message: `Upstream governor: RPM budget (${rpmLimit}/min) reached for ${provider}`,
      };
    }
    fresh.push(now);
    rpmWindows.set(rpmKey, fresh);
  }

  // Commit per-request slot
  if (ctx) {
    let distinctSet = ctx.distinctModelsByAccount.get(providerAcctKey);
    if (!distinctSet) {
      distinctSet = new Set();
      ctx.distinctModelsByAccount.set(providerAcctKey, distinctSet);
    }
    if (useExtraSlot) {
      ctx.extraSlotUsedByAccount.add(providerAcctKey);
    }
    distinctSet.add(model);
    ctx.attemptsByModelKey.set(modelKey, (ctx.attemptsByModelKey.get(modelKey) || 0) + 1);
    ctx.totalCallsByAccount.set(providerAcctKey, (ctx.totalCallsByAccount.get(providerAcctKey) || 0) + 1);
  }

  return { allowed: true };
}

function recordFailureCooldown(
  provider: 'openrouter' | 'nvidia' | 'cloudflare' | 'gemini',
  model: string,
  accountKey: string,
  kind: '429' | '5xx' | 'timeout',
  retryAfterMs?: number | null
): void {
  const now = Date.now();
  const providerAcctKey = `${provider}::${accountKey}`;
  const modelKey = `${provider}::${accountKey}::${model}`;
  const baseMs = kind === '429' ? GOVERNOR_DEFAULT_429_COOLDOWN_MS : GOVERNOR_DEFAULT_5XX_TIMEOUT_COOLDOWN_MS;
  const effectiveMs = Math.min(
    GOVERNOR_MAX_COOLDOWN_MS,
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? retryAfterMs
      : baseMs
  );
  modelCooldowns.set(modelKey, {
    until: now + effectiveMs,
    reason: kind === '429' ? 'HTTP 429' : kind === '5xx' ? 'HTTP 5xx' : 'timeout',
  });

  if (kind === '429') {
    const cutoff = now - GOVERNOR_PROVIDER_COOLDOWN_WINDOW_MS;
    const recent = (providerRecent429Models.get(providerAcctKey) || []).filter((e) => e.ts > cutoff);
    recent.push({ model, ts: now });
    providerRecent429Models.set(providerAcctKey, recent);
    const distinctModels = new Set(recent.map((e) => e.model));
    if (distinctModels.size >= GOVERNOR_PROVIDER_COOLDOWN_TRIGGER_MODELS) {
      providerCooldowns.set(providerAcctKey, {
        until: now + effectiveMs,
        reason: `${distinctModels.size} distinct models returned 429 within ${GOVERNOR_PROVIDER_COOLDOWN_WINDOW_MS / 1000}s`,
      });
    }
  }
}

export function buildSynthetic429Response(
  reason: GovernorBlockReason,
  retryAfterMs: number,
  message: string,
  meta?: { provider?: string; model?: string }
): Response {
  const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return new Response(
    JSON.stringify({
      error: {
        message,
        type: 'upstream_governor_blocked',
        code: 429,
        httpStatus: 429,
        errorSource: 'UPSTREAM_GOVERNOR' as const,
        governorReason: reason,
        retryAfterMs,
        ...(meta?.provider ? { provider: meta.provider } : {}),
        ...(meta?.model ? { model: meta.model } : {}),
      },
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(retryAfterSec),
        'x-upstream-governor': reason,
      },
    }
  );
}

export interface GovernedFetchMeta {
  provider?: GovernedProvider;
  model?: string;
  accountKey?: string;
  callerSignal?: AbortSignal;
  allowFastFailExtraSlot?: boolean;
  /** Keep observability & metrics active without cooling down/skipping critical safety guard layers. */
  skipCooldown?: boolean;
}

export async function governedFetch(
  url: string | URL,
  init?: RequestInit,
  meta?: GovernedFetchMeta
): Promise<Response> {
  const urlStr = typeof url === 'string' ? url : url.toString();
  const provider = meta?.provider ?? detectProviderFromUrl(urlStr);
  const model = meta?.model ?? extractModelFromInit(init, urlStr);
  const bucket = provider ? getOrCreateMetrics(provider, model) : null;

  if (!provider || !isGovernedProvider(provider) || isGovernorDisabled() || meta?.skipCooldown) {
    const startMs = Date.now();
    try {
      if (bucket) bucket.requestsSent += 1;
      const res = await fetch(url, init);
      if (bucket) {
        if (res.status === 429) bucket.status429 += 1;
        else if (res.status >= 500) bucket.status5xx += 1;
        else if (res.ok) {
          bucket.okCount += 1;
          bucket.lastSuccessAt = Date.now();
          recordUpstreamTtft(provider || 'unknown', model, Date.now() - startMs);
        }
      }
      return res;
    } catch (err) {
      if (bucket && !isClientDisconnectError(err, meta?.callerSignal)) {
        bucket.timeouts += 1;
      }
      throw err;
    }
  }

  const accountKey = meta?.accountKey ?? deriveAccountKey(extractAuthHeader(init?.headers));
  const decision = checkAndAcquireSlot(provider, model, accountKey, {
    allowFastFailExtraSlot: meta?.allowFastFailExtraSlot,
  });
  if (!decision.allowed) {
    if (bucket) bucket.blockedByReason[decision.reason] += 1;
    notifyGovernorBlock({
      errorSource: 'UPSTREAM_GOVERNOR',
      httpStatus: 429,
      provider,
      model,
      reason: decision.reason,
      retryAfterMs: decision.retryAfterMs,
      message: decision.message,
    });
    return buildSynthetic429Response(decision.reason, decision.retryAfterMs, decision.message, {
      provider,
      model,
    });
  }

  const startMs = Date.now();
  if (bucket) bucket.requestsSent += 1;
  try {
    const res = await fetch(url, init);
    const durationMs = Date.now() - startMs;
    const retryAfterMs = parseRetryAfterMs(res.headers);
    if (res.status === 429) {
      if (bucket) bucket.status429 += 1;
      if (durationMs <= GOVERNOR_FAST_FAIL_THRESHOLD_MS) {
        recordRequestOutcomeForExtraSlot(provider, model, accountKey, 'fast_429_503');
      }
      recordFailureCooldown(provider, model, accountKey, '429', retryAfterMs);
    } else if (res.status >= 500) {
      if (bucket) bucket.status5xx += 1;
      if (res.status === 503 && durationMs <= GOVERNOR_FAST_FAIL_THRESHOLD_MS) {
        recordRequestOutcomeForExtraSlot(provider, model, accountKey, 'fast_429_503');
      }
      recordFailureCooldown(provider, model, accountKey, '5xx', retryAfterMs);
    } else if (res.ok && bucket) {
      bucket.okCount += 1;
      bucket.lastSuccessAt = Date.now();
      recordUpstreamTtft(provider, model, durationMs);
    }
    return res;
  } catch (err) {
    if (!isClientDisconnectError(err, meta?.callerSignal)) {
      if (bucket) bucket.timeouts += 1;
      recordFailureCooldown(provider, model, accountKey, 'timeout', null);
    }
    throw err;
  }
}

export class UpstreamGovernorError extends Error {
  readonly errorSource: ErrorSource = 'UPSTREAM_GOVERNOR';
  readonly httpStatus = 429;
  readonly status = 429;
  readonly code = 429;
  readonly governorReason: GovernorBlockReason;
  readonly retryAfterMs: number;
  readonly provider?: string;
  readonly model?: string;

  constructor(
    reason: GovernorBlockReason,
    retryAfterMs: number,
    message: string,
    meta?: { provider?: string; model?: string }
  ) {
    super(message);
    this.name = 'UpstreamGovernorError';
    this.governorReason = reason;
    this.retryAfterMs = retryAfterMs;
    this.provider = meta?.provider;
    this.model = meta?.model;
  }
}

export function isUpstreamGovernorResponse(res?: Response | null): boolean {
  const hdr = res?.headers?.get?.('x-upstream-governor');
  return typeof hdr === 'string' && hdr.trim().length > 0;
}

export function isUpstreamGovernorError(err: unknown): err is UpstreamGovernorError {
  if (err instanceof UpstreamGovernorError) return true;
  if (err && typeof err === 'object') {
    const rec = err as { name?: unknown; errorSource?: unknown };
    return rec.name === 'UpstreamGovernorError' || rec.errorSource === 'UPSTREAM_GOVERNOR';
  }
  return false;
}

const VALID_GOVERNOR_REASONS: ReadonlySet<string> = new Set([
  'distinct_models_cap',
  'attempts_per_model_cap',
  'model_cooldown',
  'provider_cooldown',
  'rpm_budget',
]);

export function classifyErrorProvenance(input: {
  response?: Response | null;
  err?: unknown;
  httpStatus?: number;
  provider?: string;
  model?: string;
  retryAfterMs?: number | null;
}): ErrorProvenanceMeta {
  const { response, err, provider, model } = input;
  const errRec = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;

  if (err instanceof UpstreamGovernorError || (errRec && errRec.errorSource === 'UPSTREAM_GOVERNOR')) {
    const rawReason = errRec?.governorReason;
    const governorReason =
      typeof rawReason === 'string' && VALID_GOVERNOR_REASONS.has(rawReason)
        ? (rawReason as GovernorBlockReason)
        : undefined;
    const retryMsRaw = typeof errRec?.retryAfterMs === 'number' ? errRec.retryAfterMs : input.retryAfterMs;
    return {
      errorSource: 'UPSTREAM_GOVERNOR',
      httpStatus: 429,
      provider: (typeof errRec?.provider === 'string' ? errRec.provider : provider) || undefined,
      model: (typeof errRec?.model === 'string' ? errRec.model : model) || undefined,
      governorReason,
      ...(typeof retryMsRaw === 'number' && Number.isFinite(retryMsRaw) && retryMsRaw >= 0
        ? { retryAfterMs: Math.round(retryMsRaw) }
        : {}),
    };
  }

  const govHeader = response?.headers?.get?.('x-upstream-governor')?.trim();
  if (govHeader) {
    const headerRetryMs = parseRetryAfterMs(response?.headers) ?? input.retryAfterMs;
    const governorReason = VALID_GOVERNOR_REASONS.has(govHeader)
      ? (govHeader as GovernorBlockReason)
      : undefined;
    return {
      errorSource: 'UPSTREAM_GOVERNOR',
      httpStatus: response?.status || 429,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      governorReason,
      ...(typeof headerRetryMs === 'number' && Number.isFinite(headerRetryMs) && headerRetryMs >= 0
        ? { retryAfterMs: Math.round(headerRetryMs) }
        : {}),
    };
  }

  // Real upstream HTTP response (including real provider HTTP 429 without x-upstream-governor)
  if (response) {
    const headerRetryMs = parseRetryAfterMs(response.headers) ?? input.retryAfterMs;
    return {
      errorSource: 'PROVIDER',
      httpStatus: response.status,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(typeof headerRetryMs === 'number' && Number.isFinite(headerRetryMs) && headerRetryMs >= 0
        ? { retryAfterMs: Math.round(headerRetryMs) }
        : {}),
    };
  }

  const extractedStatus =
    typeof input.httpStatus === 'number' && Number.isFinite(input.httpStatus)
      ? input.httpStatus
      : extractErrorStatus(err) ?? undefined;
  const errRetryMs =
    errRec && typeof errRec.retryAfterMs === 'number' && Number.isFinite(errRec.retryAfterMs)
      ? errRec.retryAfterMs
      : input.retryAfterMs;

  if (provider || (typeof extractedStatus === 'number' && extractedStatus >= 400)) {
    return {
      errorSource: 'PROVIDER',
      ...(typeof extractedStatus === 'number' ? { httpStatus: extractedStatus } : {}),
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(typeof errRetryMs === 'number' && Number.isFinite(errRetryMs) && errRetryMs >= 0
        ? { retryAfterMs: Math.round(errRetryMs) }
        : {}),
    };
  }

  return {
    errorSource: 'INTERNAL',
    ...(typeof extractedStatus === 'number' ? { httpStatus: extractedStatus } : {}),
    ...(model ? { model } : {}),
  };
}

function extractErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
  const candidate = Number(anyErr.status ?? anyErr.statusCode ?? anyErr.code);
  if (Number.isFinite(candidate) && candidate >= 400 && candidate <= 599) return candidate;
  const msg = String(anyErr.message || '');
  if (/\b429\b|RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(msg)) return 429;
  if (/\b503\b|\b502\b|\b504\b|\b500\b|UNAVAILABLE|OVERLOADED/i.test(msg)) return 503;
  return null;
}

export interface GovernedCallMeta {
  accountKey?: string;
  callerSignal?: AbortSignal;
  allowFastFailExtraSlot?: boolean;
}

export async function governedCall<T>(
  provider: GovernedProvider,
  model: string,
  fn: () => Promise<T>,
  meta?: GovernedCallMeta
): Promise<T> {
  const bucket = getOrCreateMetrics(provider, model);

  if (!isGovernedProvider(provider) || isGovernorDisabled()) {
    const startMs = Date.now();
    bucket.requestsSent += 1;
    try {
      const result = await fn();
      bucket.okCount += 1;
      bucket.lastSuccessAt = Date.now();
      recordUpstreamTtft(provider, model, Date.now() - startMs);
      return result;
    } catch (err) {
      const status = extractErrorStatus(err);
      if (status === 429) bucket.status429 += 1;
      else if (status && status >= 500) bucket.status5xx += 1;
      else if (!isClientDisconnectError(err, meta?.callerSignal)) bucket.timeouts += 1;
      throw err;
    }
  }

  const accountKey = meta?.accountKey ?? 'default';
  const decision = checkAndAcquireSlot(provider, model, accountKey, {
    allowFastFailExtraSlot: meta?.allowFastFailExtraSlot,
  });
  if (!decision.allowed) {
    bucket.blockedByReason[decision.reason] += 1;
    notifyGovernorBlock({
      errorSource: 'UPSTREAM_GOVERNOR',
      httpStatus: 429,
      provider,
      model,
      reason: decision.reason,
      retryAfterMs: decision.retryAfterMs,
      message: decision.message,
    });
    throw new UpstreamGovernorError(decision.reason, decision.retryAfterMs, decision.message, {
      provider,
      model,
    });
  }

  const startMs = Date.now();
  bucket.requestsSent += 1;
  try {
    const result = await fn();
    bucket.okCount += 1;
    bucket.lastSuccessAt = Date.now();
    recordUpstreamTtft(provider, model, Date.now() - startMs);
    return result;
  } catch (err) {
    const durationMs = Date.now() - startMs;
    if (!isClientDisconnectError(err, meta?.callerSignal)) {
      const status = extractErrorStatus(err);
      const errRetryMs =
        err && typeof err === 'object' && 'retryAfterMs' in err
          ? Number((err as { retryAfterMs?: unknown }).retryAfterMs)
          : null;
      const validRetryMs = Number.isFinite(errRetryMs) && (errRetryMs as number) > 0 ? (errRetryMs as number) : null;
      if (status === 429) {
        bucket.status429 += 1;
        if (durationMs <= GOVERNOR_FAST_FAIL_THRESHOLD_MS) {
          recordRequestOutcomeForExtraSlot(provider, model, accountKey, 'fast_429_503');
        }
        recordFailureCooldown(provider, model, accountKey, '429', validRetryMs);
      } else if (status && status >= 500) {
        bucket.status5xx += 1;
        if (status === 503 && durationMs <= GOVERNOR_FAST_FAIL_THRESHOLD_MS) {
          recordRequestOutcomeForExtraSlot(provider, model, accountKey, 'fast_429_503');
        }
        recordFailureCooldown(provider, model, accountKey, '5xx', validRetryMs);
      } else if (/timeout|timed\s*out|abort|etimedout|econnreset/i.test(err instanceof Error ? err.message : String(err || ''))) {
        bucket.timeouts += 1;
        recordFailureCooldown(provider, model, accountKey, 'timeout', null);
      }
    }
    throw err;
  }
}

export function getGovernorDiagnostics() {
  const now = Date.now();
  const models = Array.from(metricsByModel.values()).map((b) => ({
    provider: b.provider,
    model: b.model,
    requestsSent: b.requestsSent,
    okCount: b.okCount,
    status429: b.status429,
    status5xx: b.status5xx,
    timeouts: b.timeouts,
    emptyOutputs: b.emptyOutputs,
    blockedByReason: { ...b.blockedByReason },
    ttftP50Ms: computePercentile(b.ttftSamplesMs, 50),
    ttftP95Ms: computePercentile(b.ttftSamplesMs, 95),
  }));

  const byProvider: Record<
    string,
    {
      requestsSent: number;
      okCount: number;
      status429: number;
      status5xx: number;
      timeouts: number;
      emptyOutputs: number;
      blockedByReason: Record<GovernorBlockReason, number>;
      ttftSamples: number[];
    }
  > = {};

  for (const b of metricsByModel.values()) {
    if (!byProvider[b.provider]) {
      byProvider[b.provider] = {
        requestsSent: 0,
        okCount: 0,
        status429: 0,
        status5xx: 0,
        timeouts: 0,
        emptyOutputs: 0,
        blockedByReason: {
          distinct_models_cap: 0,
          attempts_per_model_cap: 0,
          model_cooldown: 0,
          provider_cooldown: 0,
          rpm_budget: 0,
        },
        ttftSamples: [],
      };
    }
    const agg = byProvider[b.provider];
    agg.requestsSent += b.requestsSent;
    agg.okCount += b.okCount;
    agg.status429 += b.status429;
    agg.status5xx += b.status5xx;
    agg.timeouts += b.timeouts;
    agg.emptyOutputs += b.emptyOutputs;
    agg.blockedByReason.distinct_models_cap += b.blockedByReason.distinct_models_cap;
    agg.blockedByReason.attempts_per_model_cap += b.blockedByReason.attempts_per_model_cap;
    agg.blockedByReason.model_cooldown += b.blockedByReason.model_cooldown;
    agg.blockedByReason.provider_cooldown += b.blockedByReason.provider_cooldown;
    agg.blockedByReason.rpm_budget += b.blockedByReason.rpm_budget;
    agg.ttftSamples.push(...b.ttftSamplesMs);
  }

  const providers = Object.entries(byProvider).map(([provider, agg]) => ({
    provider,
    requestsSent: agg.requestsSent,
    okCount: agg.okCount,
    status429: agg.status429,
    status5xx: agg.status5xx,
    timeouts: agg.timeouts,
    emptyOutputs: agg.emptyOutputs,
    blockedByReason: agg.blockedByReason,
    ttftP50Ms: computePercentile(agg.ttftSamples, 50),
    ttftP95Ms: computePercentile(agg.ttftSamples, 95),
  }));

  const activeModelCooldowns = Array.from(modelCooldowns.entries())
    .filter(([, entry]) => entry.until > now)
    .map(([key, entry]) => ({ key, remainingMs: entry.until - now, reason: entry.reason }));

  const activeProviderCooldowns = Array.from(providerCooldowns.entries())
    .filter(([, entry]) => entry.until > now)
    .map(([key, entry]) => ({ key, remainingMs: entry.until - now, reason: entry.reason }));

  return {
    enabled: !isGovernorDisabled(),
    limits: {
      maxDistinctModelsPerRequest: GOVERNOR_MAX_DISTINCT_MODELS,
      extraFastFailSlots: GOVERNOR_EXTRA_FAST_FAIL_SLOTS,
      maxTotalCallsPerRequest: GOVERNOR_MAX_TOTAL_CALLS_PER_REQUEST,
      maxAttemptsPerModelPerRequest: GOVERNOR_MAX_ATTEMPTS_PER_MODEL,
      default429CooldownMs: GOVERNOR_DEFAULT_429_COOLDOWN_MS,
      default5xxTimeoutCooldownMs: GOVERNOR_DEFAULT_5XX_TIMEOUT_COOLDOWN_MS,
      maxCooldownMs: GOVERNOR_MAX_COOLDOWN_MS,
      openRouterFreeRpm: getEnvRpmLimit('GOVERNOR_OPENROUTER_FREE_RPM', 15),
      nvidiaRpm: getEnvRpmLimit('GOVERNOR_NVIDIA_RPM', 30),
    },
    providers,
    models,
    fallbackReasonHistogram: Object.fromEntries(fallbackReasonHistogram.entries()),
    activeModelCooldowns,
    activeProviderCooldowns,
  };
}

export function resetGovernorForTests(): void {
  modelCooldowns.clear();
  providerCooldowns.clear();
  providerRecent429Models.clear();
  rpmWindows.clear();
  metricsByModel.clear();
  fallbackReasonHistogram.clear();
}
