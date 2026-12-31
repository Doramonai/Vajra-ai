/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tenant-Isolated High-Speed Semantic Cache Engine for Tattva AI / OmniAgent
 * Keys entries strictly by userId + workspaceId + searchEnabled + model + normalized query
 * to eliminate cross-tenant cache poisoning and data leaks across users and workspaces.
 */

import crypto from 'node:crypto';
import Redis from 'ioredis';
import { validateRedisUrl } from './datastoreConfig.ts';

export interface SemanticCacheScope {
  userId?: string;
  workspaceId?: string;
  searchEnabled?: boolean;
  searchSignature?: string;
}

export interface SemanticCacheEntry {
  query: string;
  normalizedQuery: string;
  tokens: string[];
  model: string;
  userId: string;
  workspaceId: string;
  searchEnabled: boolean;
  scopeKey: string;
  response: string;
  createdAt: number;
  ttlMs: number;
}

function resolveTenantScope(scope?: SemanticCacheScope): {
  allowed: boolean;
  userId: string;
  workspaceId: string;
  searchEnabled: boolean;
  scopeKey: string;
} {
  if (!scope) {
    // Explicit legacy fallback for isolated unscoped library tests;
    // never intersects with any authenticated tenant scope (`u:...`).
    return {
      allowed: true,
      userId: '__legacy_unscoped__',
      workspaceId: 'personal',
      searchEnabled: false,
      scopeKey: '__legacy_unscoped__',
    };
  }
  const userId = String(scope.userId || '').trim();
  if (!userId || userId === 'anonymous' || userId === 'usr-default') {
    return {
      allowed: false,
      userId: '',
      workspaceId: 'personal',
      searchEnabled: false,
      scopeKey: '',
    };
  }
  const workspaceId = String(scope.workspaceId || 'personal').trim() || 'personal';
  const searchEnabled = Boolean(scope.searchEnabled);
  const searchSig = typeof scope.searchSignature === 'string' && scope.searchSignature.trim()
    ? `:${scope.searchSignature.trim()}`
    : '';
  return {
    allowed: true,
    userId,
    workspaceId,
    searchEnabled,
    scopeKey: `u:${userId}|w:${workspaceId}|s:${searchEnabled ? '1' : '0'}${searchSig}`,
  };
}

export class SemanticCacheManager {
  private static instance: SemanticCacheManager;
  private redis: Redis | null = null;
  private redisReady = false;
  private lastRedisRetryAt = 0;
  private memoryCache: Map<string, SemanticCacheEntry> = new Map();
  private stats = { hits: 0, misses: 0, totalStored: 0 };
  private maxMemoryEntries = 1000;

  public static getInstance(): SemanticCacheManager {
    if (!SemanticCacheManager.instance) {
      SemanticCacheManager.instance = new SemanticCacheManager();
    }
    return SemanticCacheManager.instance;
  }

  private configuredRedisUrl = '';

  constructor() {
    this.initRedisIfConfigured();
  }

  public syncEnvConfig(): void {
    this.initRedisIfConfigured();
  }

  private initRedisIfConfigured(): void {
    const check = validateRedisUrl(String(process.env.REDIS_URL || ''));
    const nextUrl = check.valid && /^(redis|rediss|unix):\/\//i.test(check.normalizedUrl)
      ? check.normalizedUrl
      : '';
    if (nextUrl === this.configuredRedisUrl) return;

    if (this.redis) {
      try {
        this.redis.disconnect();
      } catch {
        // ignore
      }
      this.redis = null;
      this.redisReady = false;
    }
    this.configuredRedisUrl = nextUrl;

    if (nextUrl) {
      try {
        const client = new Redis(nextUrl, {
          lazyConnect: true,
          connectTimeout: 3000,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          retryStrategy: (times) => Math.min(times * 1000, 15_000),
        });
        client.on('ready', () => {
          this.redisReady = true;
        });
        client.on('error', () => {
          this.redisReady = false;
        });
        client.on('close', () => {
          this.redisReady = false;
        });
        client.on('end', () => {
          this.redisReady = false;
        });
        void client.connect().catch(() => {
          this.redisReady = false;
        });
        this.redis = client;
      } catch {
        this.redis = null;
        this.redisReady = false;
      }
    }
  }

  private maybeRecoverRedis(): void {
    if (!this.redis || this.redisReady) return;
    const now = Date.now();
    if (now - this.lastRedisRetryAt < 15_000) return;
    this.lastRedisRetryAt = now;
    const status = (this.redis as { status?: string }).status;
    if (status === 'end' || status === 'wait' || status === 'close') {
      void this.redis.connect().catch(() => {
        this.redisReady = false;
      });
    }
  }

  public normalizeQuery(text: string): { normalized: string; tokens: string[] } {
    const clean = (text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const tokens = clean
      .split(' ')
      .filter((t) => t.length > 1)
      .sort();

    return { normalized: clean, tokens };
  }

  private computeJaccardSimilarity(tokensA: string[], tokensB: string[]): number {
    if (tokensA.length === 0 || tokensB.length === 0) return 0.0;
    const setA = new Set(tokensA);
    const setB = new Set(tokensB);
    let intersection = 0;

    for (const t of setA) {
      if (setB.has(t)) intersection++;
    }

    const union = setA.size + setB.size - intersection;
    return union > 0 ? intersection / union : 0.0;
  }

  private extractPolaritySignature(text: string): string {
    const clean = (text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const polarityTokens = [
      'not', 'no', 'never', 'without', 'neither', 'nor', 'dont', "don't", 'cant', "can't",
      'wont', "won't", 'isnt', "isn't", 'arent', "aren't", 'shouldnt', "shouldn't",
      'disable', 'enable', 'stop', 'avoid', 'exclude', 'except', 'delete', 'keep', 'preserve',
      'नहीं', 'मत', 'बिना',
    ];
    const found = clean
      .split(' ')
      .filter((tok) => polarityTokens.includes(tok))
      .sort();
    return found.join('|');
  }

  private extractNumericSignature(text: string): string {
    const matches = (text || '').match(/\b(?:\d+\.\d+|\d+)\b/g) || [];
    return [...matches].sort().join('|');
  }

  private isVolatileLiveQuery(text: string): boolean {
    return /\b(?:today|right\s+now|current\s+(?:weather|price|rate|time|score)|live\s+(?:price|score|news|rate)|latest\s+news|weather\s+forecast)\b/i.test(
      text || ''
    );
  }

  /**
   * Looks up a cached response with semantic similarity >= threshold (default 0.92),
   * strictly isolated by tenant scope (userId + workspaceId + searchEnabled + model).
   */
  public async get(
    query: string,
    model: string,
    thresholdOrScope: number | ({ similarityThreshold?: number } & SemanticCacheScope) = 0.92,
    explicitScope?: SemanticCacheScope
  ): Promise<{ hit: boolean; response?: string; latencyMs: number; similarity?: number }> {
    const t0 = Date.now();
    const similarityThreshold =
      typeof thresholdOrScope === 'number'
        ? thresholdOrScope
        : (thresholdOrScope?.similarityThreshold ?? 0.92);
    const scopeInput =
      typeof thresholdOrScope === 'object' && thresholdOrScope !== null
        ? thresholdOrScope
        : explicitScope;

    const resolved = resolveTenantScope(scopeInput);
    if (!resolved.allowed) {
      this.stats.misses++;
      return { hit: false, latencyMs: Date.now() - t0 };
    }

    const { normalized, tokens } = this.normalizeQuery(query);
    if (!normalized || tokens.length === 0) {
      return { hit: false, latencyMs: Date.now() - t0 };
    }

    const exactKey = crypto
      .createHash('sha256')
      .update(`${resolved.scopeKey}::${model}::${normalized}`)
      .digest('hex');

    // 1. Check exact hash in memory (strictly matching scopeKey)
    const exactMatch = this.memoryCache.get(exactKey);
    if (
      exactMatch &&
      exactMatch.scopeKey === resolved.scopeKey &&
      exactMatch.model === model &&
      Date.now() - exactMatch.createdAt <= exactMatch.ttlMs
    ) {
      this.stats.hits++;
      return { hit: true, response: exactMatch.response, latencyMs: Date.now() - t0, similarity: 1.0 };
    }

    const queryPolarity = this.extractPolaritySignature(query);
    const queryNumbers = this.extractNumericSignature(query);
    const isVolatile = this.isVolatileLiveQuery(query);

    // 2. Scan memory cache for semantic similarity STRICTLY within same tenant scopeKey & model
    if (!isVolatile) {
      for (const entry of this.memoryCache.values()) {
        if (entry.scopeKey !== resolved.scopeKey) continue;
        if (entry.model !== model) continue;
        if (Date.now() - entry.createdAt > entry.ttlMs) continue;

        // Guard against opposite polarity ("do NOT delete" vs "do delete") or altered numeric constraints ("v14" vs "v16")
        if (this.extractPolaritySignature(entry.query) !== queryPolarity) continue;
        if (this.extractNumericSignature(entry.query) !== queryNumbers) continue;

        const sim = this.computeJaccardSimilarity(tokens, entry.tokens);
        if (sim >= similarityThreshold) {
          this.stats.hits++;
          return { hit: true, response: entry.response, latencyMs: Date.now() - t0, similarity: sim };
        }
      }
    }

    // 3. Check Redis if active (strictly scoped exactKey)
    this.maybeRecoverRedis();
    if (this.redis && this.redisReady) {
      try {
        const val = await this.redis.get(`sem_cache:${exactKey}`);
        if (val) {
          this.stats.hits++;
          return { hit: true, response: val, latencyMs: Date.now() - t0, similarity: 1.0 };
        }
      } catch {
        // fail-safe to memory
      }
    }

    this.stats.misses++;
    return { hit: false, latencyMs: Date.now() - t0 };
  }

  /**
   * Stores a query and response in the semantic cache strictly partitioned by tenant scope.
   */
  public async set(
    query: string,
    model: string,
    response: string,
    ttlOrOptions: number | ({ ttlSeconds?: number } & SemanticCacheScope) = 86400,
    explicitScope?: SemanticCacheScope
  ): Promise<void> {
    const ttlSeconds =
      typeof ttlOrOptions === 'number'
        ? ttlOrOptions
        : (ttlOrOptions?.ttlSeconds ?? 86400);
    const scopeInput =
      typeof ttlOrOptions === 'object' && ttlOrOptions !== null
        ? ttlOrOptions
        : explicitScope;

    const resolved = resolveTenantScope(scopeInput);
    if (!resolved.allowed) {
      return;
    }

    const { normalized, tokens } = this.normalizeQuery(query);
    if (!normalized || !response) return;

    const key = crypto
      .createHash('sha256')
      .update(`${resolved.scopeKey}::${model}::${normalized}`)
      .digest('hex');
    const ttlMs = ttlSeconds * 1000;

    if (this.memoryCache.size >= this.maxMemoryEntries) {
      const oldestKey = this.memoryCache.keys().next().value;
      if (oldestKey) this.memoryCache.delete(oldestKey);
    }

    this.memoryCache.set(key, {
      query,
      normalizedQuery: normalized,
      tokens,
      model,
      userId: resolved.userId,
      workspaceId: resolved.workspaceId,
      searchEnabled: resolved.searchEnabled,
      scopeKey: resolved.scopeKey,
      response,
      createdAt: Date.now(),
      ttlMs,
    });

    this.stats.totalStored++;

    this.maybeRecoverRedis();
    if (this.redis && this.redisReady) {
      try {
        await this.redis.set(`sem_cache:${key}`, response, 'EX', ttlSeconds);
      } catch {
        // fail-safe
      }
    }
  }

  public getStats(scope?: { userId?: string; workspaceId?: string }): {
    hits: number;
    misses: number;
    hitRate: string;
    totalStored: number;
    backend: 'redis' | 'memory';
  } {
    const total = this.stats.hits + this.stats.misses;
    const hitRate = total > 0 ? ((this.stats.hits / total) * 100).toFixed(1) + '%' : '0.0%';
    let totalStored = this.memoryCache.size;
    if (scope?.userId || scope?.workspaceId) {
      totalStored = 0;
      for (const entry of this.memoryCache.values()) {
        if (scope.workspaceId && entry.workspaceId !== scope.workspaceId) continue;
        if (!scope.workspaceId && scope.userId && entry.userId !== scope.userId) continue;
        totalStored++;
      }
    }
    return {
      hits: this.stats.hits,
      misses: this.stats.misses,
      hitRate,
      totalStored,
      backend: this.redis && this.redisReady ? 'redis' : 'memory',
    };
  }

  public clear(scope?: { userId?: string; workspaceId?: string }): void {
    if (!scope || (!scope.userId && !scope.workspaceId)) {
      this.memoryCache.clear();
      this.stats = { hits: 0, misses: 0, totalStored: 0 };
      return;
    }
    for (const [k, entry] of this.memoryCache.entries()) {
      if (scope.workspaceId && entry.workspaceId === scope.workspaceId) {
        this.memoryCache.delete(k);
      } else if (!scope.workspaceId && scope.userId && entry.userId === scope.userId) {
        this.memoryCache.delete(k);
      }
    }
  }
}

export const semanticCacheManager = SemanticCacheManager.getInstance();
