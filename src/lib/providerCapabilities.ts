/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Empty Output Classifier, Learned Capability Cache & Rolling Health Demotion (Group P5)
 * - Zero external dependencies; erasable TypeScript so `node server.ts` runs natively.
 * - Persists capability flags (6h TTL) via an injectable RuntimeStore-compatible adapter.
 */

export type EmptyReplyKind =
  | 'none'
  | 'reasoning_only'
  | 'think_only'
  | 'tool_calls_only'
  | 'whitespace'
  | 'finish_reason_empty';

export type LearnedCapabilityFlag = 'tools_unsupported' | 'reasoning_param_unsupported';

export const CAPABILITY_CACHE_TTL_SECONDS = 6 * 60 * 60; // 6 hours
export const HEALTH_WINDOW_SIZE = 50;
export const HEALTH_DEMOTION_THRESHOLD = 0.4; // > 40%
export const HEALTH_MIN_SAMPLES_FOR_DEMOTION = 5;

export interface CapabilityStoreAdapter {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

export function classifyEmptyReply(input: {
  text?: string | null;
  reasoning?: string | null;
  toolCallsCount?: number;
  finishReason?: string | null;
}): EmptyReplyKind {
  const rawText = String(input.text ?? '');
  const trimmed = rawText.trim();
  const hasVisibleAfterThinkStrip = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().length > 0;
  const hasClosedOrOpenThink = /<think[\s>]/i.test(rawText);

  if (hasVisibleAfterThinkStrip) {
    return 'none';
  }
  if (input.toolCallsCount && input.toolCallsCount > 0) {
    return 'tool_calls_only';
  }
  if (hasClosedOrOpenThink) {
    return 'think_only';
  }
  if (String(input.reasoning ?? '').trim().length > 0) {
    return 'reasoning_only';
  }
  if (rawText.length > 0 && trimmed.length === 0) {
    return 'whitespace';
  }
  if (input.finishReason && String(input.finishReason).trim().length > 0) {
    return 'finish_reason_empty';
  }
  return 'whitespace';
}

export function shouldRetryReasoningDisabled(opts: {
  emptyKind: EmptyReplyKind;
  isDeepThinkingMode: boolean;
  alreadyRetried: boolean;
}): boolean {
  return opts.emptyKind === 'reasoning_only' && !opts.isDeepThinkingMode && !opts.alreadyRetried;
}

interface CapabilityCacheEntry {
  flag: LearnedCapabilityFlag;
  expiresAt: number;
  reason?: string;
}

const memoryCapabilityCache = new Map<string, CapabilityCacheEntry>();
let externalCapabilityStore: CapabilityStoreAdapter | null = null;

export function bindCapabilityStore(store: CapabilityStoreAdapter | null): void {
  externalCapabilityStore = store;
}

function capabilityKey(provider: string, model: string, flag: LearnedCapabilityFlag): string {
  return `cap:${provider.toLowerCase()}:${model}:${flag}`;
}

export async function markModelCapabilityUnsupported(
  provider: string,
  model: string,
  flag: LearnedCapabilityFlag,
  reason?: string
): Promise<void> {
  const key = capabilityKey(provider, model, flag);
  const entry: CapabilityCacheEntry = {
    flag,
    expiresAt: Date.now() + CAPABILITY_CACHE_TTL_SECONDS * 1000,
    reason: reason ? String(reason).slice(0, 160) : undefined,
  };
  memoryCapabilityCache.set(key, entry);
  if (externalCapabilityStore) {
    try {
      await externalCapabilityStore.set(key, entry, CAPABILITY_CACHE_TTL_SECONDS);
    } catch {
      // keep L1 entry even if external store write fails
    }
  }
}

export async function isModelCapabilityUnsupported(
  provider: string,
  model: string,
  flag: LearnedCapabilityFlag
): Promise<boolean> {
  const key = capabilityKey(provider, model, flag);
  const now = Date.now();
  const cached = memoryCapabilityCache.get(key);
  if (cached) {
    if (cached.expiresAt > now) return true;
    memoryCapabilityCache.delete(key);
  }
  if (externalCapabilityStore) {
    try {
      const persisted = await externalCapabilityStore.get<CapabilityCacheEntry>(key);
      if (persisted && persisted.expiresAt > now) {
        memoryCapabilityCache.set(key, persisted);
        return true;
      }
    } catch {
      // ignore read failure
    }
  }
  return false;
}

export function isModelCapabilityUnsupportedSync(
  provider: string,
  model: string,
  flag: LearnedCapabilityFlag
): boolean {
  const key = capabilityKey(provider, model, flag);
  const cached = memoryCapabilityCache.get(key);
  if (!cached) return false;
  if (cached.expiresAt > Date.now()) return true;
  memoryCapabilityCache.delete(key);
  return false;
}

export type ModelOutcome = 'ok' | 'empty' | 'timeout' | 'error';

interface ModelWindowState {
  outcomes: ModelOutcome[];
  demoted: boolean;
  demotedReason: string | null;
}

const modelHealthWindows = new Map<string, ModelWindowState>();

function windowKey(provider: string, model: string): string {
  return `${provider.toLowerCase()}::${model}`;
}

export function recordModelOutcome(provider: string, model: string, outcome: ModelOutcome): {
  emptyRate: number;
  timeoutRate: number;
  sampleCount: number;
  demoted: boolean;
} {
  const key = windowKey(provider, model);
  let state = modelHealthWindows.get(key);
  if (!state) {
    state = { outcomes: [], demoted: false, demotedReason: null };
    modelHealthWindows.set(key, state);
  }
  state.outcomes.push(outcome);
  if (state.outcomes.length > HEALTH_WINDOW_SIZE) {
    state.outcomes.shift();
  }
  const n = state.outcomes.length;
  const emptyCount = state.outcomes.filter((o) => o === 'empty').length;
  const timeoutCount = state.outcomes.filter((o) => o === 'timeout').length;
  const emptyRate = n > 0 ? emptyCount / n : 0;
  const timeoutRate = n > 0 ? timeoutCount / n : 0;

  if (outcome === 'ok' && state.demoted) {
    // Successful probe clears demotion
    state.demoted = false;
    state.demotedReason = null;
  } else if (n >= HEALTH_MIN_SAMPLES_FOR_DEMOTION) {
    if (emptyRate > HEALTH_DEMOTION_THRESHOLD) {
      state.demoted = true;
      state.demotedReason = `empty rate ${(emptyRate * 100).toFixed(1)}% (>40% over last ${n} calls)`;
    } else if (timeoutRate > HEALTH_DEMOTION_THRESHOLD) {
      state.demoted = true;
      state.demotedReason = `timeout rate ${(timeoutRate * 100).toFixed(1)}% (>40% over last ${n} calls)`;
    }
  }

  return { emptyRate, timeoutRate, sampleCount: n, demoted: state.demoted };
}

export function isModelDemotedByHealth(provider: string, model: string): boolean {
  return Boolean(modelHealthWindows.get(windowKey(provider, model))?.demoted);
}

export function getModelHealthWindowStats() {
  return Array.from(modelHealthWindows.entries()).map(([key, state]) => {
    const [provider, model] = key.split('::');
    const n = state.outcomes.length;
    const emptyCount = state.outcomes.filter((o) => o === 'empty').length;
    const timeoutCount = state.outcomes.filter((o) => o === 'timeout').length;
    return {
      provider,
      model,
      sampleCount: n,
      emptyRate: n > 0 ? Number((emptyCount / n).toFixed(4)) : 0,
      timeoutRate: n > 0 ? Number((timeoutCount / n).toFixed(4)) : 0,
      demoted: state.demoted,
      demotedReason: state.demotedReason,
    };
  });
}

export function resetCapabilitiesForTests(): void {
  memoryCapabilityCache.clear();
  modelHealthWindows.clear();
  externalCapabilityStore = null;
}
