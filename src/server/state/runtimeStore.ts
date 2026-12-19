/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent Distributed Runtime State Adapter (Section 9)
 * - Primary backing: Redis (ioredis) when REDIS_URL is configured
 * - Secondary backing: Supabase table when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY + RUNTIME_STORE_SUPABASE_TABLE are configured
 * - Fallback: bounded in-memory L1 Map with automatic TTL pruning ONLY when external store credentials are missing
 */

import Redis from 'ioredis';
import { getSupabaseAdmin } from '../../lib/supabaseAdmin.ts';

export type RuntimeStoreBackendKind = 'redis' | 'supabase' | 'memory';

export interface RuntimeStoreStats {
  backend: RuntimeStoreBackendKind;
  l1Size: number;
  l1MaxEntries: number;
  externalConnected: boolean;
  lastError: string | null;
}

export interface RuntimeStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
  increment(key: string, ttlSeconds: number, by?: number): Promise<number>;
  getStats(): RuntimeStoreStats;
  close(): Promise<void>;
}

interface L1Entry {
  raw: string;
  expiresAt: number;
}

const DEFAULT_MAX_L1_ENTRIES = 5000;
const KEY_PREFIX = 'tattva:rt:';

function isSafeKey(key: string): boolean {
  return typeof key === 'string' && key.length > 0 && key.length <= 256 && !key.includes('\0');
}

function getSupabaseStoreTable(): string {
  const table = String(process.env.RUNTIME_STORE_SUPABASE_TABLE || '').trim();
  if (!table) return '';
  return /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(table) ? table : '';
}

class BoundedMemoryL1 {
  private readonly map = new Map<string, L1Entry>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_L1_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  public get<T = unknown>(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    try {
      return JSON.parse(entry.raw) as T;
    } catch {
      this.map.delete(key);
      return null;
    }
  }

  public set<T = unknown>(key: string, value: T, ttlSeconds: number): void {
    const now = Date.now();
    this.prune(now);
    if (this.map.size >= this.maxEntries && !this.map.has(key)) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    const safeTtlMs = Math.max(1000, Math.min(ttlSeconds * 1000, 30 * 24 * 60 * 60 * 1000));
    this.map.set(key, {
      raw: JSON.stringify(value),
      expiresAt: now + safeTtlMs,
    });
  }

  public delete(key: string): void {
    this.map.delete(key);
  }

  public prune(now = Date.now()): void {
    for (const [k, v] of this.map.entries()) {
      if (now >= v.expiresAt) {
        this.map.delete(k);
      }
    }
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.map.delete(oldestKey);
    }
  }

  public size(): number {
    this.prune();
    return this.map.size;
  }

  public clear(): void {
    this.map.clear();
  }
}

export class HybridRuntimeStore implements RuntimeStore {
  private readonly l1: BoundedMemoryL1;
  private redisClient: Redis | null = null;
  private redisReady = false;
  private supabaseTable: string = '';
  private lastError: string | null = null;
  private readonly maxL1Entries: number;

  constructor(options?: { maxL1Entries?: number; disableExternal?: boolean }) {
    this.maxL1Entries = options?.maxL1Entries ?? DEFAULT_MAX_L1_ENTRIES;
    this.l1 = new BoundedMemoryL1(this.maxL1Entries);

    if (!options?.disableExternal) {
      const redisUrl = String(process.env.REDIS_URL || '').trim();
      if (redisUrl) {
        try {
          const client = new Redis(redisUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 2,
            enableOfflineQueue: false,
            connectTimeout: 3000,
          });
          client.on('ready', () => {
            this.redisReady = true;
            this.lastError = null;
          });
          client.on('error', (err) => {
            this.redisReady = false;
            this.lastError = err?.message || 'Redis runtime store error';
          });
          client.on('end', () => {
            this.redisReady = false;
          });
          void client.connect().catch((err) => {
            this.redisReady = false;
            this.lastError = err?.message || 'Redis initial connect failed';
          });
          this.redisClient = client;
        } catch (err: any) {
          this.lastError = err?.message || 'Redis initialization failed';
          this.redisClient = null;
        }
      }

      if (!this.redisClient) {
        this.supabaseTable = getSupabaseStoreTable();
      }
    }
  }

  private getBackendKind(): RuntimeStoreBackendKind {
    if (this.redisClient && this.redisReady) return 'redis';
    if (this.supabaseTable && getSupabaseAdmin()) return 'supabase';
    return 'memory';
  }

  public async get<T = unknown>(key: string): Promise<T | null> {
    if (!isSafeKey(key)) return null;
    const namespaced = KEY_PREFIX + key;

    // 1. Redis primary
    if (this.redisClient && this.redisReady) {
      try {
        const raw = await this.redisClient.get(namespaced);
        if (raw === null) return null;
        const parsed = JSON.parse(raw) as T;
        this.l1.set(namespaced, parsed, 60);
        return parsed;
      } catch (err: any) {
        this.lastError = err?.message || 'Redis GET failed';
      }
    }

    // 2. Supabase table secondary
    const sb = this.supabaseTable ? getSupabaseAdmin() : null;
    if (sb && this.supabaseTable) {
      try {
        const { data, error } = await sb
          .from(this.supabaseTable)
          .select('value, expires_at')
          .eq('key', namespaced)
          .maybeSingle();
        if (!error && data) {
          const expMs = data.expires_at ? Date.parse(String(data.expires_at)) : 0;
          if (!expMs || Date.now() < expMs) {
            const val = data.value as T;
            this.l1.set(namespaced, val, 60);
            return val;
          }
          void sb.from(this.supabaseTable).delete().eq('key', namespaced);
          return null;
        }
      } catch (err: any) {
        this.lastError = err?.message || 'Supabase runtime store GET failed';
      }
    }

    // 3. Bounded L1 memory fallback
    return this.l1.get<T>(namespaced);
  }

  public async set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (!isSafeKey(key)) return;
    const namespaced = KEY_PREFIX + key;
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    this.l1.set(namespaced, value, safeTtl);

    if (this.redisClient && this.redisReady) {
      try {
        await this.redisClient.set(namespaced, JSON.stringify(value), 'EX', safeTtl);
        return;
      } catch (err: any) {
        this.lastError = err?.message || 'Redis SET failed';
      }
    }

    const sb = this.supabaseTable ? getSupabaseAdmin() : null;
    if (sb && this.supabaseTable) {
      try {
        const expiresAt = new Date(Date.now() + safeTtl * 1000).toISOString();
        const { error } = await sb.from(this.supabaseTable).upsert(
          { key: namespaced, value, expires_at: expiresAt, updated_at: new Date().toISOString() },
          { onConflict: 'key' }
        );
        if (error) {
          this.lastError = error.message;
        }
      } catch (err: any) {
        this.lastError = err?.message || 'Supabase runtime store SET failed';
      }
    }
  }

  public async delete(key: string): Promise<void> {
    if (!isSafeKey(key)) return;
    const namespaced = KEY_PREFIX + key;
    this.l1.delete(namespaced);

    if (this.redisClient && this.redisReady) {
      try {
        await this.redisClient.del(namespaced);
        return;
      } catch (err: any) {
        this.lastError = err?.message || 'Redis DEL failed';
      }
    }

    const sb = this.supabaseTable ? getSupabaseAdmin() : null;
    if (sb && this.supabaseTable) {
      try {
        await sb.from(this.supabaseTable).delete().eq('key', namespaced);
      } catch (err: any) {
        this.lastError = err?.message || 'Supabase runtime store DEL failed';
      }
    }
  }

  public async has(key: string): Promise<boolean> {
    const val = await this.get(key);
    return val !== null;
  }

  public async increment(key: string, ttlSeconds: number, by = 1): Promise<number> {
    if (!isSafeKey(key)) return 0;
    const namespaced = KEY_PREFIX + key;
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));

    if (this.redisClient && this.redisReady) {
      try {
        const nextVal = await this.redisClient.incrby(namespaced, by);
        if (nextVal === by) {
          await this.redisClient.expire(namespaced, safeTtl);
        }
        this.l1.set(namespaced, nextVal, safeTtl);
        return nextVal;
      } catch (err: any) {
        this.lastError = err?.message || 'Redis INCRBY failed';
      }
    }

    const current = (await this.get<number>(key)) ?? 0;
    const next = (typeof current === 'number' && Number.isFinite(current) ? current : 0) + by;
    await this.set(key, next, safeTtl);
    return next;
  }

  public getStats(): RuntimeStoreStats {
    const backend = this.getBackendKind();
    return {
      backend,
      l1Size: this.l1.size(),
      l1MaxEntries: this.maxL1Entries,
      externalConnected: backend !== 'memory',
      lastError: this.lastError,
    };
  }

  public async close(): Promise<void> {
    if (this.redisClient) {
      try {
        await this.redisClient.quit();
      } catch {
        this.redisClient.disconnect();
      }
      this.redisClient = null;
      this.redisReady = false;
    }
  }
}

/** Shared singleton runtime state store used by server.ts and modular routers. */
export const runtimeStore = new HybridRuntimeStore();

/**
 * Canonical key builders for critical restart-volatile server state.
 */
export const RUNTIME_KEYS = {
  modelExhaustion: (scopedKey: string) => `model_exhaustion:${scopedKey}`,
  modelExhaustionReason: (scopedKey: string) => `model_exhaustion_reason:${scopedKey}`,
  geminiImageQuota: (fingerprint: string) => `gemini_img_quota:${fingerprint}`,
  idempotency: (scope: string, keyHash: string) => `idem:${scope}:${keyHash}`,
  providerHealth: (provider: string) => `provider_health:${provider}`,
  blockedProbeIp: (ip: string) => `blocked_probe_ip:${ip}`,
  dailyBudget: (scope: string, dayKey: string) => `daily_budget:${dayKey}:${scope}`,
  toolConfirmNonce: (nonce: string) => `tool_confirm_nonce:${nonce}`,
};
