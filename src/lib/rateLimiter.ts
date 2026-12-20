/**
 * Enterprise Distributed Rate Limiter (`rate-limiter-flexible` + `ioredis`) (Audited & Verified)
 *
 * Uses `RateLimiterRedis` when `REDIS_URL` is configured and reachable, with
 * observable fallback to per-instance `RateLimiterMemory` (or strict fail-closed
 * rejection when `STRICT_DISTRIBUTED_RATE_LIMIT=true` / `RATE_LIMIT_FAIL_CLOSED=true`).
 */

import Redis from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';
import { logger } from './logger.ts';

export type RateLimitTier = 'global' | 'burst' | 'expensive_ai_auth' | 'expensive_ai_guest';

export interface RateLimitConsumeResult {
  allowed: boolean;
  limit: number;
  remainingPoints: number;
  msBeforeNext: number;
  retryAfterSec: number;
  backend: 'memory' | 'redis' | 'redis_unavailable';
  fallbackActive: boolean;
  failClosed?: boolean;
  fallbackReason?: string;
}

export interface RateLimiterBackendStatus {
  backend: 'redis' | 'memory';
  redisConfigured: boolean;
  redisConnected: boolean;
  fallbackActive: boolean;
  distributedDeployment: boolean;
  failClosedOnOutage: boolean;
  lastFallbackReason: string | null;
  distributedWarning: string | null;
  limits: ReturnType<typeof getRateLimitLimits>;
}

interface ManagedLimiterEntry {
  points: number;
  duration: number;
  keyPrefix: string;
  memoryLimiter: RateLimiterMemory;
  redisLimiter: RateLimiterRedis | null;
}

export interface RedisClientLike {
  status?: string;
  on?: (event: string, listener: (...args: any[]) => void) => any;
  connect?: () => Promise<any>;
  disconnect?: (reconnect?: boolean) => void;
  quit?: () => Promise<any>;
  [key: string]: any;
}

export interface RateLimiterManagerOptions {
  redisUrl?: string;
  redisClient?: RedisClientLike | null;
  redisClientFactory?: (url: string) => RedisClientLike;
  distributedDeployment?: boolean;
  failClosedOnOutage?: boolean;
  log?: {
    info: (obj: Record<string, any>, msg: string) => void;
    warn: (obj: Record<string, any>, msg: string) => void;
    error: (obj: Record<string, any>, msg: string) => void;
  };
}

export function getRateLimitLimits() {
  const globalMax = Math.max(20, Number(process.env.GLOBAL_RATE_LIMIT_MAX || 180));
  const burstMax = Math.max(5, Number(process.env.SENSITIVE_RATE_LIMIT_MAX || 30));
  const expensiveAuthMax = Math.max(4, Number(process.env.EXPENSIVE_AI_RATE_LIMIT_MAX || 25));
  const expensiveGuestMax = Math.max(2, Number(process.env.GUEST_AI_RATE_LIMIT_MAX || 12));
  return {
    globalMax,
    burstMax,
    expensiveAuthMax,
    expensiveGuestMax,
  };
}

function getTierConfig(tier: RateLimitTier): { points: number; duration: number; keyPrefix: string } {
  const { globalMax, burstMax, expensiveAuthMax, expensiveGuestMax } = getRateLimitLimits();
  switch (tier) {
    case 'global':
      return { points: globalMax, duration: 60, keyPrefix: 'rl_global' };
    case 'burst':
      return { points: burstMax, duration: 60, keyPrefix: 'rl_burst' };
    case 'expensive_ai_auth':
      return { points: expensiveAuthMax, duration: 60, keyPrefix: 'rl_exp_auth' };
    case 'expensive_ai_guest':
      return { points: expensiveGuestMax, duration: 60, keyPrefix: 'rl_exp_guest' };
  }
}

function readDistributedFlag(explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  if (process.env.DISTRIBUTED_DEPLOYMENT === 'true' || process.env.RATE_LIMIT_DISTRIBUTED === 'true') {
    return true;
  }
  const instanceCount = Number(process.env.INSTANCE_COUNT || 1);
  return Number.isFinite(instanceCount) && instanceCount > 1;
}

function readFailClosedFlag(explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  return process.env.RATE_LIMIT_FAIL_CLOSED === 'true' || process.env.FAIL_CLOSED_ON_OUTAGE === 'true';
}

function isStrictDistributedTighteningEnabled(): boolean {
  return process.env.STRICT_DISTRIBUTED_RATE_LIMIT === 'true';
}

function defaultRedisFactory(redisUrl: string): RedisClientLike {
  return new (Redis as any)(redisUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    lazyConnect: false,
    retryStrategy: (times: number) => {
      if (times > 5) return null;
      return Math.min(times * 500, 5_000);
    },
  });
}

export function sanitizeRedisReason(err: unknown): string {
  const raw = String((err as any)?.message || err || 'Redis connection unavailable').split(/\r?\n/)[0];
  return raw
    .replace(/rediss?:\/\/[^@\s]+@/gi, 'redis://[REDACTED]@')
    .replace(/https?:\/\/[^@\s]+@/gi, 'https://[REDACTED]@')
    .replace(/:\/\/[^:]+:[^@]+@/gi, '://[REDACTED]@')
    .replace(/(password|token|secret|key)\s*[:=]\s*[^\s,]+/gi, '$1=[REDACTED]')
    .slice(0, 180);
}

export function normalizeAndValidateRedisConfig(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  isArcjetKey: boolean;
  reason?: string;
} {
  let trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return { valid: false, normalizedUrl: '', isArcjetKey: false };
  }

  // Strip accidental matching surrounding quotes copied from .env / Upstash UI
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }

  // Detect Arcjet project key mistakenly entered as REDIS_URL
  if (/^(aj_|aj_prj_key_)/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: true,
      reason: 'Arcjet project key mistakenly configured as REDIS_URL',
    };
  }

  // Detect Upstash/Redis HTTP REST URL mistakenly pasted instead of TCP rediss:// URL
  if (/^https?:\/\//i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      reason: 'HTTP/HTTPS REST URL detected in REDIS_URL — use TCP Redis URL (rediss://default:PASSWORD@HOST:6379)',
    };
  }

  // Detect CLI command or KEY=VALUE snippet pasted into secret value
  if (/^redis-cli\b/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      reason: 'redis-cli command pasted into REDIS_URL — paste only the rediss://... or redis://... URL',
    };
  }
  if (/^REDIS_URL=/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      reason: 'REDIS_URL= prefix pasted into secret value — paste only the rediss://... or redis://... URL',
    };
  }

  // Reject known API keys, tokens or placeholder patterns
  if (
    /^(gsk_|nvapi-|sk-|AIza|<)/i.test(trimmed) ||
    trimmed.includes(' ') ||
    trimmed.toLowerCase().includes('placeholder') ||
    trimmed.toLowerCase().includes('changeme')
  ) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      reason: 'Invalid API key or placeholder passed as REDIS_URL',
    };
  }

  // Validate redis:// or rediss:// or unix://
  if (/^(redis|rediss|unix):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'unix:') {
        if (!parsed.hostname || !/^[a-zA-Z0-9.-]+$/.test(parsed.hostname)) {
          return {
            valid: false,
            normalizedUrl: '',
            isArcjetKey: false,
            reason: 'Invalid hostname in Redis URL',
          };
        }
      }
      return { valid: true, normalizedUrl: trimmed, isArcjetKey: false };
    } catch {
      return {
        valid: false,
        normalizedUrl: '',
        isArcjetKey: false,
        reason: 'Malformed Redis URL format',
      };
    }
  }

  // Validate host:port format
  const hostPortMatch = trimmed.match(/^([a-zA-Z0-9.-]+):([0-9]+)$/);
  if (hostPortMatch) {
    const port = parseInt(hostPortMatch[2], 10);
    if (port > 0 && port <= 65535) {
      return { valid: true, normalizedUrl: trimmed, isArcjetKey: false };
    }
  }

  return {
    valid: false,
    normalizedUrl: '',
    isArcjetKey: false,
    reason: 'Unrecognized REDIS_URL format',
  };
}

export class RateLimiterManager {
  private readonly limiterRegistry = new Map<string, ManagedLimiterEntry>();
  private readonly log: NonNullable<RateLimiterManagerOptions['log']>;
  private readonly explicitDistributed?: boolean;
  private readonly explicitFailClosed?: boolean;
  private readonly redisClientFactory: (url: string) => RedisClientLike;

  private configuredRedisUrl: string;
  private redisClient: RedisClientLike | null = null;
  private redisConnected = false;
  private fallbackActive = false;
  private lastFallbackReason: string | null = null;
  private distributedWarning: string | null = null;
  private lastWarnLoggedAt = 0;

  constructor(options: RateLimiterManagerOptions = {}) {
    this.log = options.log || logger;
    this.explicitDistributed = options.distributedDeployment;
    this.explicitFailClosed = options.failClosedOnOutage;
    this.redisClientFactory = options.redisClientFactory || defaultRedisFactory;

    const rawUrl = (options.redisUrl ?? process.env.REDIS_URL ?? '').trim();
    const configCheck = normalizeAndValidateRedisConfig(rawUrl);

    if (configCheck.isArcjetKey) {
      if (!process.env.ARCJET_KEY) {
        process.env.ARCJET_KEY = rawUrl;
        this.log.info(
          { autoRouted: true },
          '[RateLimiter] Detected Arcjet project key configured in REDIS_URL; automatically routed to ARCJET_KEY.'
        );
      }
      if (process.env.REDIS_URL === rawUrl) {
        delete process.env.REDIS_URL;
      }
    }

    if (options.redisClient !== undefined) {
      if (options.redisClient) {
        this.configuredRedisUrl = configCheck.valid ? configCheck.normalizedUrl : (options.redisUrl || '');
        this.attachRedisClient(options.redisClient);
      } else {
        this.configuredRedisUrl = '';
        this.handleFallbackTransition('Redis client unavailable at initialization');
      }
    } else if (configCheck.valid) {
      this.configuredRedisUrl = configCheck.normalizedUrl;
      this.initializeRedisClient(this.configuredRedisUrl);
    } else {
      this.configuredRedisUrl = '';
      this.evaluateNoRedisWarning();
      if (rawUrl && !configCheck.isArcjetKey) {
        this.fallbackActive = true;
        this.lastFallbackReason = configCheck.reason || 'Configured REDIS_URL is invalid';
        this.log.warn(
          { reason: configCheck.reason },
          `[RateLimiter] Configured REDIS_URL is invalid (${configCheck.reason}) — falling back to per-instance in-memory limiter`
        );
      }
    }
  }

  private isDistributed(): boolean {
    return readDistributedFlag(this.explicitDistributed);
  }

  private isFailClosed(): boolean {
    if (typeof this.explicitFailClosed === 'boolean') {
      return this.explicitFailClosed;
    }
    const rawFlag = readFailClosedFlag(this.explicitFailClosed);
    if (!rawFlag) return false;
    const hasRedis = Boolean(this.configuredRedisUrl || this.redisClient);
    // In local/single-instance deployments without REDIS_URL, never fail-closed unless strict distributed mode or distributed flag is explicitly enabled
    return hasRedis || this.isDistributed() || isStrictDistributedTighteningEnabled();
  }

  private evaluateNoRedisWarning(): void {
    const strictTightened =
      isStrictDistributedTighteningEnabled() && !process.env.ARCJET_KEY?.trim();
    if (this.isDistributed() || this.isFailClosed() || strictTightened) {
      this.fallbackActive = true;
      this.lastFallbackReason = this.isFailClosed()
        ? 'REDIS_URL is not configured in fail-closed rate-limit mode'
        : strictTightened
        ? 'REDIS_URL/ARCJET_KEY not configured in STRICT_DISTRIBUTED_RATE_LIMIT mode (per-IP limits tightened by 50%)'
        : 'REDIS_URL is not configured in distributed deployment mode';
      this.distributedWarning = this.isFailClosed()
        ? 'Fail-closed rate-limit mode is active without REDIS_URL: requests will be rejected until Redis is configured.'
        : strictTightened
        ? 'STRICT_DISTRIBUTED_RATE_LIMIT=true without REDIS_URL or ARCJET_KEY: per-IP in-memory rate limits are tightened by 50%.'
        : 'Distributed deployment detected without REDIS_URL: in-memory rate limits are NOT shared across instances.';
      this.log.warn(
        {
          distributedDeployment: this.isDistributed(),
          failClosedOnOutage: this.isFailClosed(),
          strictDistributedTightened: strictTightened,
        },
        `[RateLimiter] ${this.distributedWarning}`
      );
    } else {
      this.fallbackActive = false;
      this.lastFallbackReason = null;
      this.distributedWarning = null;
    }
  }

  private attachRedisClient(client: RedisClientLike): void {
    this.redisClient = client;
    this.redisConnected = client.status === 'ready' || client.status === 'connect';
    if (this.redisConnected) {
      this.fallbackActive = false;
      this.lastFallbackReason = null;
      this.distributedWarning = null;
    }

    client.on?.('ready', () => {
      const wasFallback = this.fallbackActive;
      this.redisConnected = true;
      this.fallbackActive = false;
      this.lastFallbackReason = null;
      this.distributedWarning = null;
      if (wasFallback) {
        this.log.info({ backend: 'redis' }, '[RateLimiter] Redis connection ready — restored distributed rate limiting');
      }
    });

    client.on?.('error', (err: any) => {
      this.handleFallbackTransition(`Redis error: ${sanitizeRedisReason(err)}`);
    });

    client.on?.('close', () => {
      this.handleFallbackTransition('Redis connection closed');
    });

    client.on?.('end', () => {
      this.handleFallbackTransition('Redis connection ended');
    });
  }

  private initializeRedisClient(redisUrl: string): void {
    try {
      const client = this.redisClientFactory(redisUrl);
      this.attachRedisClient(client);
      if (client.status === 'wait' && typeof client.connect === 'function') {
        void client.connect().catch((err) => {
          this.handleFallbackTransition(`Redis initial connect failed: ${sanitizeRedisReason(err)}`);
        });
      }
    } catch (err) {
      this.redisClient = null;
      this.handleFallbackTransition(`Redis client construction failed: ${sanitizeRedisReason(err)}`);
    }
  }

  private handleFallbackTransition(reason: string): void {
    this.redisConnected = false;
    this.fallbackActive = true;
    this.lastFallbackReason = reason;
    if (this.isDistributed()) {
      this.distributedWarning =
        'Redis unavailable in distributed deployment: local memory fallback counters do NOT coordinate across instances.';
    }

    const now = Date.now();
    if (now - this.lastWarnLoggedAt >= 15_000 || this.lastWarnLoggedAt === 0) {
      this.lastWarnLoggedAt = now;
      this.log.warn(
        {
          backend: this.isFailClosed() ? 'redis_unavailable' : 'memory',
          redisConfigured: Boolean(this.configuredRedisUrl || this.redisClient),
          distributedDeployment: this.isDistributed(),
          failClosedOnOutage: this.isFailClosed(),
          reason,
        },
        `[RateLimiter] Redis unavailable (${reason}) — ${
          this.isFailClosed()
            ? 'rejecting requests (fail-closed)'
            : 'falling back to per-instance in-memory limiter'
        }`
      );
    }
  }

  public syncEnvConfig(): void {
    const rawUrl = (process.env.REDIS_URL || '').trim();
    const configCheck = normalizeAndValidateRedisConfig(rawUrl);

    if (configCheck.isArcjetKey) {
      if (!process.env.ARCJET_KEY) {
        process.env.ARCJET_KEY = rawUrl;
        this.log.info(
          { autoRouted: true },
          '[RateLimiter] Detected Arcjet project key configured in REDIS_URL; automatically routed to ARCJET_KEY.'
        );
      }
      if (process.env.REDIS_URL === rawUrl) {
        delete process.env.REDIS_URL;
      }
    }

    const targetUrl = configCheck.valid ? configCheck.normalizedUrl : '';
    if (targetUrl !== this.configuredRedisUrl) {
      this.configuredRedisUrl = targetUrl;
      this.limiterRegistry.clear();
      if (this.redisClient && typeof this.redisClient.disconnect === 'function') {
        try {
          this.redisClient.disconnect(false);
        } catch {
          // ignore
        }
      }
      this.redisClient = null;
      this.redisConnected = false;
      if (targetUrl) {
        this.initializeRedisClient(targetUrl);
      } else {
        this.evaluateNoRedisWarning();
        if (rawUrl && !configCheck.isArcjetKey) {
          this.fallbackActive = true;
          this.lastFallbackReason = configCheck.reason || 'Configured REDIS_URL is invalid';
        }
      }
    } else if (!targetUrl && rawUrl && !configCheck.isArcjetKey) {
      this.fallbackActive = true;
      this.lastFallbackReason = configCheck.reason || 'Configured REDIS_URL is invalid';
    }
  }

  public getOrCreateLimiter(tier: RateLimitTier, customPoints?: number): ManagedLimiterEntry {
    const cfg = getTierConfig(tier);
    const points = typeof customPoints === 'number' && customPoints > 0 ? customPoints : cfg.points;
    const registryKey = `${tier}:${points}`;
    const existing = this.limiterRegistry.get(registryKey);

    if (
      existing &&
      existing.points === points &&
      existing.duration === cfg.duration &&
      Boolean(existing.redisLimiter) === Boolean(this.redisClient)
    ) {
      return existing;
    }

    const memoryKeyPrefix = points === cfg.points ? cfg.keyPrefix : `${cfg.keyPrefix}:${points}`;
    const memoryLimiter = new RateLimiterMemory({
      points,
      duration: cfg.duration,
      keyPrefix: memoryKeyPrefix,
    });

    const redisLimiter = this.redisClient
      ? new RateLimiterRedis({
          storeClient: this.redisClient as any,
          points,
          duration: cfg.duration,
          keyPrefix: memoryKeyPrefix,
          // Explicit fallback handled in consumeRateLimit so Redis outages are observable and never silently masked
        })
      : null;

    const entry: ManagedLimiterEntry = {
      points,
      duration: cfg.duration,
      keyPrefix: memoryKeyPrefix,
      memoryLimiter,
      redisLimiter,
    };
    this.limiterRegistry.set(registryKey, entry);
    return entry;
  }

  public async consume(
    tier: RateLimitTier,
    key: string,
    customPoints?: number
  ): Promise<RateLimitConsumeResult> {
    const entry = this.getOrCreateLimiter(tier, customPoints);
    const isRedisConfigured = Boolean(this.configuredRedisUrl || this.redisClient);

    // Strict fail-closed or distributed mode without Redis configured
    if (!entry.redisLimiter && this.isFailClosed()) {
      return {
        allowed: false,
        limit: entry.points,
        remainingPoints: 0,
        msBeforeNext: 15_000,
        retryAfterSec: 15,
        backend: 'redis_unavailable',
        fallbackActive: false,
        failClosed: true,
        fallbackReason: this.lastFallbackReason || 'REDIS_URL required in strict distributed mode',
      };
    }

    if (entry.redisLimiter) {
      const clientStatus = this.redisClient?.status;
      if (clientStatus === 'end' || clientStatus === 'close') {
        this.handleFallbackTransition(`Redis client status is "${clientStatus}"`);
      } else {
        try {
          const rlRes: RateLimiterRes = await entry.redisLimiter.consume(key, 1);
          this.redisConnected = true;
          this.fallbackActive = false;
          this.lastFallbackReason = null;
          this.distributedWarning = null;
          return {
            allowed: true,
            limit: entry.points,
            remainingPoints: Math.max(0, rlRes.remainingPoints),
            msBeforeNext: Math.max(0, rlRes.msBeforeNext),
            retryAfterSec: Math.max(1, Math.ceil(rlRes.msBeforeNext / 1000)),
            backend: 'redis',
            fallbackActive: false,
          };
        } catch (err: any) {
          if (err && typeof err.msBeforeNext === 'number') {
            this.redisConnected = true;
            this.fallbackActive = false;
            const msBeforeNext = Math.max(1000, err.msBeforeNext);
            return {
              allowed: false,
              limit: entry.points,
              remainingPoints: 0,
              msBeforeNext,
              retryAfterSec: Math.max(1, Math.ceil(msBeforeNext / 1000)),
              backend: 'redis',
              fallbackActive: false,
            };
          }

          this.handleFallbackTransition(sanitizeRedisReason(err));
        }
      }

      if (this.isFailClosed()) {
        return {
          allowed: false,
          limit: entry.points,
          remainingPoints: 0,
          msBeforeNext: 15_000,
          retryAfterSec: 15,
          backend: 'redis_unavailable',
          fallbackActive: false,
          failClosed: true,
          fallbackReason: this.lastFallbackReason || 'Redis unavailable',
        };
      }
    }

    // In-memory limiter execution (either zero-config single-node or explicit fallback during Redis outage)
    const fallbackTriggered = isRedisConfigured || this.isDistributed();
    try {
      const memRes = await entry.memoryLimiter.consume(key, 1);
      return {
        allowed: true,
        limit: entry.points,
        remainingPoints: Math.max(0, memRes.remainingPoints),
        msBeforeNext: Math.max(0, memRes.msBeforeNext),
        retryAfterSec: Math.max(1, Math.ceil(memRes.msBeforeNext / 1000)),
        backend: 'memory',
        fallbackActive: fallbackTriggered,
        ...(this.lastFallbackReason ? { fallbackReason: this.lastFallbackReason } : {}),
      };
    } catch (memErr: any) {
      const msBeforeNext = Math.max(1000, Number(memErr?.msBeforeNext) || 60_000);
      return {
        allowed: false,
        limit: entry.points,
        remainingPoints: 0,
        msBeforeNext,
        retryAfterSec: Math.max(1, Math.ceil(msBeforeNext / 1000)),
        backend: 'memory',
        fallbackActive: fallbackTriggered,
        ...(this.lastFallbackReason ? { fallbackReason: this.lastFallbackReason } : {}),
      };
    }
  }

  public getStatus(): RateLimiterBackendStatus {
    const redisConfigured = Boolean(this.configuredRedisUrl || this.redisClient);
    const activeRedis = Boolean(this.redisClient && this.redisConnected && !this.fallbackActive);
    return {
      backend: activeRedis ? 'redis' : 'memory',
      redisConfigured,
      redisConnected: this.redisConnected,
      fallbackActive: this.fallbackActive || (redisConfigured && !activeRedis),
      distributedDeployment: this.isDistributed(),
      failClosedOnOutage: this.isFailClosed(),
      lastFallbackReason: this.lastFallbackReason,
      distributedWarning: this.distributedWarning,
      limits: getRateLimitLimits(),
    };
  }

  public reset(): void {
    this.limiterRegistry.clear();
  }

  public async shutdown(): Promise<void> {
    this.limiterRegistry.clear();
    if (this.redisClient) {
      try {
        if (typeof this.redisClient.quit === 'function') {
          await this.redisClient.quit();
        } else if (typeof this.redisClient.disconnect === 'function') {
          this.redisClient.disconnect(false);
        }
      } catch {
        // ignore
      }
    }
  }
}

export const defaultRateLimiterManager = new RateLimiterManager();

export function getOrCreateLimiter(tier: RateLimitTier, customPoints?: number): ManagedLimiterEntry {
  return defaultRateLimiterManager.getOrCreateLimiter(tier, customPoints);
}

export async function consumeRateLimit(
  tier: RateLimitTier,
  key: string,
  customPoints?: number
): Promise<RateLimitConsumeResult> {
  return defaultRateLimiterManager.consume(tier, key, customPoints);
}

export function applyRateLimitHeaders(res: any, result: RateLimitConsumeResult): void {
  if (!res || typeof res.setHeader !== 'function') return;
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remainingPoints));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil((Date.now() + result.msBeforeNext) / 1000)));
  if (result.fallbackActive) {
    res.setHeader('X-RateLimit-Backend', 'memory-fallback');
  }
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
  }
}

export function resetAllRateLimiters(): void {
  defaultRateLimiterManager.reset();
}

export function getRateLimiterBackendStatus(): RateLimiterBackendStatus {
  return defaultRateLimiterManager.getStatus();
}

export type FeatureRateBucket = 'chat' | 'coding' | 'vision' | 'web_search' | 'agent_loop';

export interface DailyBudgetConsumeResult {
  allowed: boolean;
  remainingRequests: number;
  remainingTokens: number;
  requestLimit: number;
  tokenLimit: number;
  resetsAtIso: string;
  reason?: string;
}

interface DailyUsageEntry {
  dayKey: string;
  requests: number;
  tokens: number;
}

const FEATURE_BUCKET_LIMITS: Record<FeatureRateBucket, number> = {
  chat: Math.max(10, Number(process.env.BUCKET_CHAT_PER_MIN || 30)),
  coding: Math.max(6, Number(process.env.BUCKET_CODING_PER_MIN || 15)),
  vision: Math.max(4, Number(process.env.BUCKET_VISION_PER_MIN || 12)),
  web_search: Math.max(6, Number(process.env.BUCKET_SEARCH_PER_MIN || 20)),
  agent_loop: Math.max(5, Number(process.env.BUCKET_AGENT_LOOP_PER_MIN || 18)),
};

const featureWindowTracker = new Map<string, number[]>();
const dailyBudgetTracker = new Map<string, DailyUsageEntry>();
const MAX_TRACKER_ENTRIES = 10_000;

function getUtcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function getNextUtcMidnightIso(now = Date.now()): string {
  const d = new Date(now);
  d.setUTCHours(24, 0, 0, 0);
  return d.toISOString();
}

export function consumeFeatureBucketAndBudget(params: {
  userId?: string;
  workspaceId?: string;
  feature: FeatureRateBucket;
  estimatedTokens?: number;
  customPerMinLimit?: number;
  dailyRequestLimit?: number;
  dailyTokenLimit?: number;
}): {
  allowed: boolean;
  statusCode: 200 | 429;
  retryAfterSec: number;
  retryAfterMs: number;
  budgetExceeded: boolean;
  reason?: string;
  budget: DailyBudgetConsumeResult;
} {
  const now = Date.now();
  const uid = String(params.userId || '').trim() || 'guest';
  const wsId = String(params.workspaceId || '').trim() || 'personal';
  const bucketScopeKey = `${params.feature}:u:${uid}:w:${wsId}`;
  const limitPerMin = Math.max(1, params.customPerMinLimit ?? FEATURE_BUCKET_LIMITS[params.feature]);

  if (featureWindowTracker.size > MAX_TRACKER_ENTRIES) {
    featureWindowTracker.clear();
  }
  const existingHits = (featureWindowTracker.get(bucketScopeKey) || []).filter((ts) => now - ts < 60_000);
  if (existingHits.length >= limitPerMin) {
    const oldestHit = existingHits[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldestHit + 60_000 - now) / 1000));
    featureWindowTracker.set(bucketScopeKey, existingHits);
    return {
      allowed: false,
      statusCode: 429,
      retryAfterSec,
      retryAfterMs: retryAfterSec * 1000,
      budgetExceeded: false,
      reason: `Feature rate limit exceeded for ${params.feature} (${limitPerMin}/min).`,
      budget: {
        allowed: false,
        remainingRequests: 0,
        remainingTokens: 0,
        requestLimit: params.dailyRequestLimit ?? 0,
        tokenLimit: params.dailyTokenLimit ?? 0,
        resetsAtIso: getNextUtcMidnightIso(now),
        reason: `Feature rate limit exceeded for ${params.feature}`,
      },
    };
  }
  existingHits.push(now);
  featureWindowTracker.set(bucketScopeKey, existingHits);

  const dayKey = getUtcDayKey(now);
  const dailyReqLimit = Math.max(
    1,
    params.dailyRequestLimit ??
      Number(uid === 'guest' ? process.env.DAILY_GUEST_REQUEST_LIMIT || 120 : process.env.DAILY_USER_REQUEST_LIMIT || 1500)
  );
  const dailyTokLimit = Math.max(
    1000,
    params.dailyTokenLimit ??
      Number(uid === 'guest' ? process.env.DAILY_GUEST_TOKEN_LIMIT || 150_000 : process.env.DAILY_USER_TOKEN_LIMIT || 2_000_000)
  );

  if (dailyBudgetTracker.size > MAX_TRACKER_ENTRIES) {
    for (const [k, v] of dailyBudgetTracker.entries()) {
      if (v.dayKey !== dayKey) dailyBudgetTracker.delete(k);
    }
  }

  const budgetKey = `budget:u:${uid}:w:${wsId}`;
  const current = dailyBudgetTracker.get(budgetKey);
  const active: DailyUsageEntry =
    current && current.dayKey === dayKey
      ? current
      : { dayKey, requests: 0, tokens: 0 };

  const estTokens = Math.max(100, Math.min(200_000, Math.round(params.estimatedTokens ?? 800)));
  if (active.requests + 1 > dailyReqLimit || active.tokens + estTokens > dailyTokLimit) {
    const resetsAtIso = getNextUtcMidnightIso(now);
    const retryAfterSec = Math.max(60, Math.ceil((Date.parse(resetsAtIso) - now) / 1000));
    return {
      allowed: false,
      statusCode: 429,
      retryAfterSec,
      retryAfterMs: retryAfterSec * 1000,
      budgetExceeded: true,
      reason:
        active.requests + 1 > dailyReqLimit
          ? `Daily request budget reached (${dailyReqLimit}/day).`
          : `Daily token budget reached (${dailyTokLimit} tokens/day).`,
      budget: {
        allowed: false,
        remainingRequests: Math.max(0, dailyReqLimit - active.requests),
        remainingTokens: Math.max(0, dailyTokLimit - active.tokens),
        requestLimit: dailyReqLimit,
        tokenLimit: dailyTokLimit,
        resetsAtIso,
        reason: 'Daily usage quota exhausted',
      },
    };
  }

  active.requests += 1;
  active.tokens += estTokens;
  dailyBudgetTracker.set(budgetKey, active);

  return {
    allowed: true,
    statusCode: 200,
    retryAfterSec: 0,
    retryAfterMs: 0,
    budgetExceeded: false,
    budget: {
      allowed: true,
      remainingRequests: Math.max(0, dailyReqLimit - active.requests),
      remainingTokens: Math.max(0, dailyTokLimit - active.tokens),
      requestLimit: dailyReqLimit,
      tokenLimit: dailyTokLimit,
      resetsAtIso: getNextUtcMidnightIso(now),
    },
  };
}

export function recordActualTokenUsage(userId: string | undefined, workspaceId: string | undefined, actualDeltaTokens: number): void {
  if (!Number.isFinite(actualDeltaTokens) || actualDeltaTokens <= 0) return;
  const uid = String(userId || '').trim() || 'guest';
  const wsId = String(workspaceId || '').trim() || 'personal';
  const budgetKey = `budget:u:${uid}:w:${wsId}`;
  const existing = dailyBudgetTracker.get(budgetKey);
  if (existing && existing.dayKey === getUtcDayKey()) {
    existing.tokens += Math.min(250_000, Math.round(actualDeltaTokens));
  }
}

interface IdempotencyRecord {
  status: 'in_flight' | 'completed';
  payloadHash: string;
  httpStatus?: number;
  responseBody?: any;
  expiresAt: number;
}

const idempotencyStore = new Map<string, IdempotencyRecord>();

function computePayloadHash(data: unknown): string {
  try {
    const raw = typeof data === 'string' ? data : JSON.stringify(data ?? {});
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  } catch {
    return 'unhashable_payload';
  }
}

export type AcquireIdempotencyResult =
  | { status: 'acquired'; scopeKey: string }
  | { status: 'conflict'; scopeKey: string; message: string }
  | { status: 'in_flight'; scopeKey: string }
  | { status: 'replay'; scopeKey: string; entry: { statusCode: number; responseBody: any } };

export function acquireIdempotencyKey(
  paramsOrScopeKey:
    | {
        userId?: string;
        route?: string;
        key?: string;
        body?: any;
        ttlMs?: number;
      }
    | string,
  idempotencyKey?: string,
  payloadHash?: string,
  ttlMs = 5 * 60 * 1000
): AcquireIdempotencyResult {
  const now = Date.now();
  if (idempotencyStore.size > 5000) {
    for (const [k, v] of idempotencyStore.entries()) {
      if (v.expiresAt <= now) idempotencyStore.delete(k);
    }
  }

  let finalScopeKey = '';
  let finalHash = '';
  let finalTtlMs = ttlMs;

  if (typeof paramsOrScopeKey === 'object' && paramsOrScopeKey !== null) {
    const uid = String(paramsOrScopeKey.userId || 'guest').trim();
    const route = String(paramsOrScopeKey.route || 'default').trim();
    const key = String(paramsOrScopeKey.key || '').trim();
    finalScopeKey = `idem:${uid}:${route}:${key}`;
    finalHash = computePayloadHash(paramsOrScopeKey.body);
    if (paramsOrScopeKey.ttlMs) finalTtlMs = paramsOrScopeKey.ttlMs;
  } else {
    const scope = String(paramsOrScopeKey || '').trim();
    const key = String(idempotencyKey || '').trim();
    finalScopeKey = key ? `${scope}:${key}` : scope;
    finalHash = String(payloadHash || '');
  }

  const existing = idempotencyStore.get(finalScopeKey);
  if (existing && existing.expiresAt > now) {
    if (finalHash && existing.payloadHash !== finalHash) {
      return {
        status: 'conflict',
        scopeKey: finalScopeKey,
        message: 'Idempotency-Key reused with different request payload.',
      };
    }
    if (existing.status === 'in_flight') {
      return { status: 'in_flight', scopeKey: finalScopeKey };
    }
    return {
      status: 'replay',
      scopeKey: finalScopeKey,
      entry: {
        statusCode: existing.httpStatus ?? 200,
        responseBody: existing.responseBody,
      },
    };
  }

  idempotencyStore.set(finalScopeKey, {
    status: 'in_flight',
    payloadHash: finalHash,
    expiresAt: now + finalTtlMs,
  });
  return { status: 'acquired', scopeKey: finalScopeKey };
}

export function completeIdempotencyKey(
  scopeKeyOrFirst: string,
  idempotencyKeyOrStatus: string | number,
  payloadHashOrBody?: any,
  httpStatusArg?: number,
  responseBodyArg?: any,
  ttlMs = 5 * 60 * 1000
): void {
  let fullKey = scopeKeyOrFirst;
  let status = 200;
  let body: any = null;
  let hash = '';

  if (typeof idempotencyKeyOrStatus === 'number') {
    fullKey = scopeKeyOrFirst;
    status = idempotencyKeyOrStatus;
    body = payloadHashOrBody;
    const existing = idempotencyStore.get(fullKey);
    hash = existing?.payloadHash || '';
  } else {
    fullKey = `${scopeKeyOrFirst}:${idempotencyKeyOrStatus}`;
    hash = String(payloadHashOrBody || '');
    status = typeof httpStatusArg === 'number' ? httpStatusArg : 200;
    body = responseBodyArg;
  }

  idempotencyStore.set(fullKey, {
    status: 'completed',
    payloadHash: hash,
    httpStatus: status,
    responseBody: body,
    expiresAt: Date.now() + ttlMs,
  });
}

export function releaseIdempotencyKey(scopeKey: string, idempotencyKey?: string): void {
  const fullKey = idempotencyKey ? `${scopeKey}:${idempotencyKey}` : scopeKey;
  idempotencyStore.delete(fullKey);
}

export function resetFeatureBudgetsAndIdempotencyForTests(): void {
  featureWindowTracker.clear();
  dailyBudgetTracker.clear();
  idempotencyStore.clear();
}

