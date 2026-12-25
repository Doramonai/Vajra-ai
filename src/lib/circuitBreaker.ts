/**
 * Enterprise Provider Circuit Breaker (Powered by `opossum`) & Safe JSON Parser
 *
 * Isolates failing AI provider tiers (429 / 5xx / network timeouts) via opossum
 * CircuitBreaker instances (CLOSED -> OPEN cooldown -> HALF_OPEN recovery probe),
 * preventing cascading latency spikes across the 6-tier fallback waterfall.
 */

import CircuitBreaker from 'opossum';
import { stripPrototypePollutionKeys } from './securityShield.ts';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  failureWindowMs?: number;
  cooldownMs?: number;
  maxCooldownMs?: number;
  exponentialBackoff?: boolean;
  jitterRatio?: number;
  authCooldownMs?: number;
  timeoutMs?: number;
  halfOpenMaxProbes?: number;
}

export interface ProviderCircuitSnapshot {
  provider: string;
  engine: 'opossum';
  state: CircuitState;
  recentFailures: number;
  openedUntil: number | null;
  remainingCooldownMs: number;
  totalTrippedCount: number;
  consecutiveTrips: number;
  lastError: string | null;
  halfOpenProbesInFlight?: number;
  halfOpenMaxProbes?: number;
  opossumStats?: {
    fires: number;
    failures: number;
    rejects: number;
    timeouts: number;
    successes: number;
  };
}

interface InternalCircuitEntry {
  state: CircuitState;
  failureTimestamps: number[];
  openedUntil: number;
  halfOpenProbesInFlight: number;
  totalTrippedCount: number;
  consecutiveTrips: number;
  lastError: string | null;
  opossumBreaker: CircuitBreaker<[() => Promise<unknown>], unknown> | null;
}

function extractBreakerErrMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message || '');
  }
  return String(err || '');
}

export function isCircuitTripWorthyFailure(statusCode?: number, error?: unknown): boolean {
  if (typeof statusCode === 'number') {
    if (statusCode === 401 || statusCode === 403) {
      return true;
    }
    if (statusCode === 429 || statusCode >= 500 || statusCode === 408) {
      return true;
    }
    if (statusCode >= 400 && statusCode < 500) {
      return false;
    }
  }
  const msg = extractBreakerErrMessage(error).toLowerCase();
  if (!msg) return true;
  if (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('econn') ||
    msg.includes('enotfound') ||
    msg.includes('network') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('unauthorized') ||
    msg.includes('invalid api key') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('stall')
  ) {
    return true;
  }
  return statusCode === undefined;
}

export class ProviderCircuitBreaker {
  private readonly failureThreshold: number;
  private readonly failureWindowMs: number;
  private readonly cooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly exponentialBackoff: boolean;
  private readonly jitterRatio: number;
  private readonly authCooldownMs: number;
  private readonly timeoutMs: number;
  private readonly halfOpenMaxProbes: number;
  private readonly circuits = new Map<string, InternalCircuitEntry>();

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 12);
    this.failureWindowMs = Math.max(1000, options.failureWindowMs ?? 30_000);
    this.cooldownMs = Math.max(100, options.cooldownMs ?? 15_000);
    this.exponentialBackoff = Boolean(options.exponentialBackoff);
    this.maxCooldownMs = Math.max(this.cooldownMs, options.maxCooldownMs ?? 300_000);
    this.jitterRatio = Math.max(0, Math.min(0.5, options.jitterRatio ?? 0));
    this.authCooldownMs = Math.max(this.cooldownMs, options.authCooldownMs ?? 120_000);
    this.timeoutMs = Math.max(100, options.timeoutMs ?? 60_000);
    this.halfOpenMaxProbes = Math.max(1, options.halfOpenMaxProbes ?? 3);
  }

  public static modelKey(provider: string, modelId?: string): string {
    const p = String(provider || 'unknown').toLowerCase().trim() || 'unknown';
    const m = String(modelId || '').toLowerCase().trim();
    return m ? `${p}::${m}` : p;
  }

  private computeCooldownMs(
    consecutiveTrips: number,
    options?: { retryAfterMs?: number; isAuthError?: boolean }
  ): number {
    if (options?.isAuthError) {
      return Math.min(this.maxCooldownMs, Math.max(this.authCooldownMs, options?.retryAfterMs ?? 0));
    }
    if (typeof options?.retryAfterMs === 'number' && Number.isFinite(options.retryAfterMs) && options.retryAfterMs > 0) {
      return Math.min(this.maxCooldownMs, Math.max(this.cooldownMs, Math.round(options.retryAfterMs)));
    }
    const exponent = this.exponentialBackoff ? Math.max(0, consecutiveTrips - 1) : 0;
    const rawBase = Math.min(this.maxCooldownMs, this.cooldownMs * Math.pow(2, exponent));
    if (this.jitterRatio <= 0) {
      return Math.round(rawBase);
    }
    const delta = rawBase * this.jitterRatio;
    const jittered = rawBase + (Math.random() * 2 - 1) * delta;
    return Math.max(this.cooldownMs, Math.min(this.maxCooldownMs, Math.round(jittered)));
  }

  private createOpossumBreaker(providerKey: string): CircuitBreaker<[() => Promise<unknown>], unknown> {
    return new CircuitBreaker<[() => Promise<unknown>], unknown>(
      async (fn: () => Promise<unknown>) => fn(),
      {
        name: `ai-tier:${providerKey}`,
        timeout: this.timeoutMs,
        errorThresholdPercentage: 100,
        volumeThreshold: Math.max(this.failureThreshold, 1_000_000),
        resetTimeout: Math.max(this.cooldownMs, 15_000),
        rollingCountTimeout: this.failureWindowMs,
        rollingCountBuckets: 5,
        errorFilter: (err: unknown) => {
          const typedErr = err && typeof err === 'object' ? (err as { status?: unknown }) : null;
          const status = typeof typedErr?.status === 'number' ? typedErr.status : undefined;
          return !isCircuitTripWorthyFailure(status, err);
        },
      }
    );
  }

  private static readonly MAX_CIRCUIT_ENTRIES = 500;

  private evictIfNeeded(): void {
    if (this.circuits.size < ProviderCircuitBreaker.MAX_CIRCUIT_ENTRIES) return;
    for (const [k, v] of this.circuits.entries()) {
      if (v.state === 'CLOSED' && v.failureTimestamps.length === 0) {
        if (v.opossumBreaker) v.opossumBreaker.shutdown();
        this.circuits.delete(k);
        if (this.circuits.size < ProviderCircuitBreaker.MAX_CIRCUIT_ENTRIES) return;
      }
    }
    for (const [k, v] of this.circuits.entries()) {
      if (v.state === 'CLOSED') {
        if (v.opossumBreaker) v.opossumBreaker.shutdown();
        this.circuits.delete(k);
        if (this.circuits.size < ProviderCircuitBreaker.MAX_CIRCUIT_ENTRIES) return;
      }
    }
    const oldestKey = this.circuits.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = this.circuits.get(oldestKey);
      if (oldest?.opossumBreaker) oldest.opossumBreaker.shutdown();
      this.circuits.delete(oldestKey);
    }
  }

  private getOrCreate(provider: string, initOpossum: boolean = false): InternalCircuitEntry {
    const key = String(provider || 'unknown').toLowerCase().trim() || 'unknown';
    let entry = this.circuits.get(key);
    if (!entry) {
      this.evictIfNeeded();
      entry = {
        state: 'CLOSED',
        failureTimestamps: [],
        openedUntil: 0,
        halfOpenProbesInFlight: 0,
        totalTrippedCount: 0,
        consecutiveTrips: 0,
        lastError: null,
        opossumBreaker: null,
      };
      this.circuits.set(key, entry);
    }
    if (initOpossum && !entry.opossumBreaker) {
      entry.opossumBreaker = this.createOpossumBreaker(key);
    }
    return entry;
  }

  /**
   * Executes an async provider call inside `opossum` while enforcing deterministic
   * CLOSED -> OPEN -> HALF_OPEN -> CLOSED transitions and bounded HALF_OPEN probes.
   */
  public async fire<T>(provider: string, action: () => Promise<T>, now: number = Date.now()): Promise<T> {
    const entry = this.getOrCreate(provider, true);
    const breaker = entry.opossumBreaker!;

    if (!this.canAttempt(provider, now)) {
      const err = new Error(`Circuit breaker OPEN for provider "${provider}"`) as Error & {
        code?: string;
        status?: number;
      };
      err.code = 'EOPENBREAKER';
      err.status = 503;
      throw err;
    }

    const startedInHalfOpen = entry.state === 'HALF_OPEN';

    if (breaker.opened) {
      breaker.close();
    }

    let settled = false;
    try {
      const result = await breaker.fire(action);
      settled = true;
      this.recordSuccess(provider);
      return result as T;
    } catch (err: unknown) {
      settled = true;
      const typedErr = err && typeof err === 'object' ? (err as { status?: unknown; code?: unknown }) : null;
      const status = typeof typedErr?.status === 'number' ? typedErr.status : undefined;
      if (typedErr?.code === 'EOPENBREAKER') {
        if (startedInHalfOpen) {
          entry.halfOpenProbesInFlight = Math.max(0, entry.halfOpenProbesInFlight - 1);
        }
      } else {
        this.recordFailure(provider, status, err, now);
      }
      throw err;
    } finally {
      if (!settled && startedInHalfOpen) {
        entry.halfOpenProbesInFlight = Math.max(0, entry.halfOpenProbesInFlight - 1);
      }
    }
  }

  public getState(provider: string, now: number = Date.now()): CircuitState {
    const entry = this.getOrCreate(provider, false);
    if (entry.state === 'OPEN' && now >= entry.openedUntil) {
      entry.state = 'HALF_OPEN';
      entry.halfOpenProbesInFlight = 0;
    }
    return entry.state;
  }

  public canAttempt(provider: string, now: number = Date.now()): boolean {
    const entry = this.getOrCreate(provider, false);
    const current = this.getState(provider, now);
    if (current === 'CLOSED') {
      return true;
    }
    if (current === 'OPEN') {
      return false;
    }
    if (entry.halfOpenProbesInFlight < this.halfOpenMaxProbes) {
      entry.halfOpenProbesInFlight += 1;
      return true;
    }
    return false;
  }

  public isOpen(provider: string, now: number = Date.now()): boolean {
    const entry = this.getOrCreate(provider, false);
    const current = this.getState(provider, now);
    if (current === 'CLOSED') {
      return false;
    }
    if (current === 'OPEN') {
      return true;
    }
    return entry.halfOpenProbesInFlight >= this.halfOpenMaxProbes;
  }

  public recordSuccess(provider: string): void {
    const entry = this.getOrCreate(provider, false);
    entry.state = 'CLOSED';
    entry.failureTimestamps = [];
    entry.openedUntil = 0;
    entry.halfOpenProbesInFlight = 0;
    entry.consecutiveTrips = 0;
    entry.lastError = null;
    if (entry.opossumBreaker && (entry.opossumBreaker.opened || entry.opossumBreaker.halfOpen)) {
      entry.opossumBreaker.close();
    }
  }

  public recordFailure(
    provider: string,
    statusCodeOrError?: number | unknown,
    maybeError?: unknown,
    now: number = Date.now(),
    extra?: { retryAfterMs?: number; immediateTrip?: boolean }
  ): CircuitState {
    const statusCode = typeof statusCodeOrError === 'number' ? statusCodeOrError : undefined;
    const errObj = typeof statusCodeOrError === 'number' ? maybeError : statusCodeOrError;
    const entry = this.getOrCreate(provider, false);
    const currentState = this.getState(provider, now);

    if (!isCircuitTripWorthyFailure(statusCode, errObj)) {
      if (currentState === 'HALF_OPEN') {
        entry.halfOpenProbesInFlight = Math.max(0, entry.halfOpenProbesInFlight - 1);
      }
      return entry.state;
    }

    const isAuthError = statusCode === 401 || statusCode === 403;
    const errMessage = (
      extractBreakerErrMessage(errObj) || (statusCode ? `HTTP ${statusCode}` : 'Provider failure')
    ).slice(0, 200);
    entry.lastError = errMessage;

    if (currentState === 'HALF_OPEN' || extra?.immediateTrip || isAuthError) {
      entry.state = 'OPEN';
      entry.consecutiveTrips += 1;
      const waitMs = this.computeCooldownMs(entry.consecutiveTrips, {
        retryAfterMs: extra?.retryAfterMs,
        isAuthError,
      });
      entry.openedUntil = now + waitMs;
      entry.halfOpenProbesInFlight = 0;
      entry.failureTimestamps = [now];
      entry.totalTrippedCount += 1;
      if (entry.opossumBreaker && !entry.opossumBreaker.opened) {
        entry.opossumBreaker.open();
      }
      return entry.state;
    }

    const cutoff = now - this.failureWindowMs;
    entry.failureTimestamps = entry.failureTimestamps.filter((ts) => ts >= cutoff);
    entry.failureTimestamps.push(now);

    if (entry.failureTimestamps.length >= this.failureThreshold) {
      entry.state = 'OPEN';
      entry.consecutiveTrips += 1;
      const waitMs = this.computeCooldownMs(entry.consecutiveTrips, {
        retryAfterMs: extra?.retryAfterMs,
      });
      entry.openedUntil = now + waitMs;
      entry.halfOpenProbesInFlight = 0;
      entry.totalTrippedCount += 1;
      if (entry.opossumBreaker && !entry.opossumBreaker.opened) {
        entry.opossumBreaker.open();
      }
    }

    return entry.state;
  }

  public getSnapshot(provider: string, now: number = Date.now()): ProviderCircuitSnapshot {
    const key = String(provider || 'unknown').toLowerCase().trim() || 'unknown';
    const state = this.getState(key, now);
    const entry = this.getOrCreate(key, false);
    const cutoff = now - this.failureWindowMs;
    const recentFailures = entry.failureTimestamps.filter((ts) => ts >= cutoff).length;
    const stats = entry.opossumBreaker?.stats;
    return {
      provider: key,
      engine: 'opossum',
      state,
      recentFailures,
      openedUntil: state === 'OPEN' ? entry.openedUntil : null,
      remainingCooldownMs: state === 'OPEN' ? Math.max(0, entry.openedUntil - now) : 0,
      totalTrippedCount: entry.totalTrippedCount,
      consecutiveTrips: entry.consecutiveTrips,
      lastError: entry.lastError,
      halfOpenProbesInFlight: entry.halfOpenProbesInFlight,
      halfOpenMaxProbes: this.halfOpenMaxProbes,
      ...(stats
        ? {
            opossumStats: {
              fires: stats.fires,
              failures: stats.failures,
              rejects: stats.rejects,
              timeouts: stats.timeouts,
              successes: stats.successes,
            },
          }
        : {}),
    };
  }

  public getAllSnapshots(now: number = Date.now()): ProviderCircuitSnapshot[] {
    const out: ProviderCircuitSnapshot[] = [];
    for (const key of this.circuits.keys()) {
      out.push(this.getSnapshot(key, now));
    }
    return out;
  }

  public reset(provider?: string): void {
    if (provider) {
      const key = String(provider).toLowerCase().trim();
      const entry = this.circuits.get(key);
      if (entry?.opossumBreaker) {
        entry.opossumBreaker.shutdown();
      }
      this.circuits.delete(key);
      return;
    }
    for (const entry of this.circuits.values()) {
      if (entry.opossumBreaker) {
        entry.opossumBreaker.shutdown();
      }
    }
    this.circuits.clear();
  }

  public resetByPrefix(prefix: string): number {
    const cleanPrefix = String(prefix || '').toLowerCase().trim();
    if (!cleanPrefix) return 0;
    let removed = 0;
    for (const [key, entry] of Array.from(this.circuits.entries())) {
      if (key === cleanPrefix || key.startsWith(`${cleanPrefix}:`)) {
        if (entry.opossumBreaker) {
          entry.opossumBreaker.shutdown();
        }
        this.circuits.delete(key);
        removed++;
      }
    }
    return removed;
  }
}

export const providerCircuitBreaker = new ProviderCircuitBreaker({
  failureThreshold: 12,
  failureWindowMs: 30_000,
  cooldownMs: 15_000,
  maxCooldownMs: 300_000,
  exponentialBackoff: true,
  jitterRatio: 0.2,
  authCooldownMs: 120_000,
  timeoutMs: 60_000,
  halfOpenMaxProbes: 3,
});

/**
 * Safely parses JSON without throwing on malformed input and strips prototype pollution keys.
 */
export function safeJsonParse<T = unknown>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      stripPrototypePollutionKeys(parsed);
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

/**
 * Safely extracts and parses a JSON object from potentially noisy LLM output
 * (markdown fences, <think> tags, trailing prose).
 */
export function safeExtractJsonObject<T = Record<string, unknown>>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) {
    return fallback;
  }
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const direct = safeJsonParse<T | null>(cleaned, null);
  if (direct !== null && typeof direct === 'object') {
    return direct;
  }

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    const slice = cleaned.slice(start, end + 1);
    const extracted = safeJsonParse<T | null>(slice, null);
    if (extracted !== null && typeof extracted === 'object') {
      return extracted;
    }
  }
  return fallback;
}
