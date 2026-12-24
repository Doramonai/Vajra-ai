/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent Distributed Runtime State Adapter
 * - Primary backing: Redis (ioredis) when REDIS_URL is configured and healthy
 * - Secondary backing: Supabase table (RUNTIME_STORE_SUPABASE_TABLE or 'runtime_store' when configured)
 * - Fallback: bounded in-memory L1 Map with automatic TTL pruning (explicitly reported as ephemeral!)
 *
 * Key Guarantees:
 * - Supabase fallback remains active even when REDIS_URL is configured but Redis is down/unreachable.
 * - Automatic Redis reconnection/recovery probe restores Redis as primary when it returns.
 * - Never reports local memory writes as durable distributed writes.
 * - Provides atomic setIfNotExists / compareAndSwap / deleteIfEquals / atomic increment primitives.
 */

import Redis from 'ioredis';
import { getSupabaseAdmin } from '../../lib/supabaseAdmin.ts';
import { sanitizeRedisReason } from '../../lib/rateLimiter.ts';
import { validateRedisUrl, type DatastoreVarState } from '../../lib/datastoreConfig.ts';

export type RuntimeStoreBackendKind = 'redis' | 'supabase' | 'memory';
export type RuntimeStoreDurability =
  | 'distributed_redis'
  | 'distributed_supabase'
  | 'ephemeral_memory'
  | 'none';

export interface RuntimeStoreWriteResult {
  ok: boolean;
  durable: boolean;
  distributed: boolean;
  backend: RuntimeStoreBackendKind;
  durability: RuntimeStoreDurability;
  error?: string;
}

export interface RuntimeStoreAtomicAcquireResult<T = unknown> {
  acquired: boolean;
  durable: boolean;
  distributed: boolean;
  backend: RuntimeStoreBackendKind;
  durability: RuntimeStoreDurability;
  existing?: T | null;
  error?: string;
}

export interface RuntimeStoreStats {
  backend: RuntimeStoreBackendKind;
  durability: RuntimeStoreDurability;
  degraded: boolean;
  l1Size: number;
  l1MaxEntries: number;
  externalConnected: boolean;
  redisConfigured: boolean;
  redisConfigState?: DatastoreVarState;
  redisConnected: boolean;
  supabaseConfigured: boolean;
  supabaseHealthy: boolean;
  supabaseTable: string | null;
  lastError: string | null;
  lastRecoveryAt: string | null;
  lastWriteDurability: RuntimeStoreDurability;
}

export interface RuntimeStore {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void>;
  setWithStatus<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<RuntimeStoreWriteResult>;
  setIfNotExists<T = unknown>(
    key: string,
    value: T,
    ttlSeconds: number
  ): Promise<RuntimeStoreAtomicAcquireResult<T>>;
  compareAndSwap<T = unknown>(
    key: string,
    predicate: (current: T | null) => boolean,
    nextValue: T,
    ttlSeconds: number
  ): Promise<{ swapped: boolean; durability: RuntimeStoreDurability; backend: RuntimeStoreBackendKind }>;
  delete(key: string): Promise<void>;
  deleteIfMatch<T = unknown>(key: string, predicate: (current: T | null) => boolean): Promise<boolean>;
  has(key: string): Promise<boolean>;
  increment(key: string, ttlSeconds: number, by?: number): Promise<number>;
  checkHealth(): Promise<RuntimeStoreStats>;
  getStats(): RuntimeStoreStats;
  close(): Promise<void>;
}

interface L1Entry {
  raw: string;
  expiresAt: number;
}

const DEFAULT_MAX_L1_ENTRIES = 5000;
const KEY_PREFIX = 'tattva:rt:';
const REDIS_RECOVERY_BASE_MS = 5_000;
const REDIS_RECOVERY_MAX_MS = 60_000;

let lastMonotonicWriteMs = 0;
function nextMonotonicIsoTimestamp(prevIso?: string | null): string {
  const prevMs = prevIso ? Date.parse(String(prevIso)) : 0;
  const floorMs = Number.isFinite(prevMs) && prevMs > 0 ? Math.max(lastMonotonicWriteMs, prevMs) : lastMonotonicWriteMs;
  const nextMs = Math.max(Date.now(), floorMs + 1);
  lastMonotonicWriteMs = nextMs;
  return new Date(nextMs).toISOString();
}

function computeBackoffWithJitterMs(attempt: number, baseMs = REDIS_RECOVERY_BASE_MS, maxMs = REDIS_RECOVERY_MAX_MS): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  const jitterFactor = 0.7 + Math.random() * 0.6;
  return Math.round(Math.min(maxMs, Math.max(baseMs, exp * jitterFactor)));
}

const LUA_INCRBY_EXPIRE = `
local val = redis.call('INCRBY', KEYS[1], ARGV[1])
if val == tonumber(ARGV[1]) then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return val
`;

const LUA_COMPARE_AND_SET = `
local cur = redis.call('GET', KEYS[1])
if cur == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  return 1
end
return 0
`;

const LUA_COMPARE_AND_DEL = `
local cur = redis.call('GET', KEYS[1])
if cur == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
return 0
`;

function isSafeKey(key: string): boolean {
  return typeof key === 'string' && key.length > 0 && key.length <= 256 && !key.includes('\0');
}

function getSupabaseStoreTable(): string {
  const configured = String(process.env.RUNTIME_STORE_SUPABASE_TABLE || '').trim();
  if (configured) {
    return /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(configured) ? configured : '';
  }
  // Safe default when Supabase Admin is explicitly configured
  return getSupabaseAdmin() ? 'runtime_store' : '';
}

class BoundedMemoryL1 {
  private readonly map = new Map<string, L1Entry>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_L1_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  public getRaw(key: string): string | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    return entry.raw;
  }

  public get<T = unknown>(key: string): T | null {
    const raw = this.getRaw(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      this.map.delete(key);
      return null;
    }
  }

  public setUntil<T = unknown>(key: string, value: T, expiresAtMs: number): void {
    const now = Date.now();
    this.prune(now);
    if (expiresAtMs <= now) {
      this.map.delete(key);
      return;
    }
    if (this.map.size >= this.maxEntries && !this.map.has(key)) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    const clampedExp = Math.min(expiresAtMs, now + 30 * 24 * 60 * 60 * 1000);
    this.map.set(key, {
      raw: JSON.stringify(value),
      expiresAt: clampedExp,
    });
  }

  public set<T = unknown>(key: string, value: T, ttlSeconds: number): void {
    const now = Date.now();
    const safeTtlMs = Math.max(1000, Math.min(ttlSeconds * 1000, 30 * 24 * 60 * 60 * 1000));
    this.setUntil(key, value, now + safeTtlMs);
  }

  public setIfNotExists<T = unknown>(key: string, value: T, ttlSeconds: number): { acquired: boolean; existing: T | null } {
    const existing = this.get<T>(key);
    if (existing !== null) {
      return { acquired: false, existing };
    }
    this.set(key, value, ttlSeconds);
    return { acquired: true, existing: null };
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

export interface HybridRuntimeStoreOptions {
  maxL1Entries?: number;
  disableExternal?: boolean;
  /** Optional dependency injection hooks for deterministic multi-instance & failover testing */
  redisClient?: Redis | null;
  supabaseTable?: string;
  supabaseClientProvider?: () => ReturnType<typeof getSupabaseAdmin>;
}

export class HybridRuntimeStore implements RuntimeStore {
  private readonly l1: BoundedMemoryL1;
  private redisClient: Redis | null = null;
  private redisConfigured = false;
  private redisConfigState: DatastoreVarState = 'missing';
  private configuredRedisUrl = '';
  private readonly injectedRedisClient: boolean;
  private redisReady = false;
  private lastRedisRecoveryAttemptAt = 0;
  private nextRedisRecoveryAt = 0;
  private redisRecoveryAttempts = 0;
  private supabaseTable = '';
  private readonly disableExternal: boolean;
  private readonly supabaseClientProvider: () => ReturnType<typeof getSupabaseAdmin>;
  private supabaseHealthy = false;
  private supabaseChecked = false;
  private lastError: string | null = null;
  private lastRecoveryAt: string | null = null;
  private lastWriteDurability: RuntimeStoreDurability = 'none';
  private readonly maxL1Entries: number;

  constructor(options?: HybridRuntimeStoreOptions) {
    this.maxL1Entries = options?.maxL1Entries ?? DEFAULT_MAX_L1_ENTRIES;
    this.disableExternal = Boolean(options?.disableExternal);
    this.supabaseClientProvider = options?.supabaseClientProvider ?? getSupabaseAdmin;
    this.l1 = new BoundedMemoryL1(this.maxL1Entries);
    this.injectedRedisClient = options?.redisClient !== undefined;

    if (options?.redisClient !== undefined) {
      this.redisClient = options.redisClient;
      this.redisConfigured = Boolean(options.redisClient);
      this.redisConfigState = options.redisClient ? 'valid' : 'missing';
      this.redisReady = Boolean(options.redisClient);
    }

    if (options?.supabaseTable !== undefined) {
      this.supabaseTable = options.supabaseTable;
    }

    if (!this.disableExternal) {
      this.syncEnvConfig();
    }
  }

  /**
   * Re-reads REDIS_URL and Supabase runtime configuration after dotenv.config()
   * or environment updates (fixes ESM module-import-before-dotenv ordering).
   */
  public syncEnvConfig(): void {
    if (this.disableExternal) return;

    if (!this.injectedRedisClient) {
      const redisUrl = String(process.env.REDIS_URL || '').trim();
      const cfg = validateRedisUrl(redisUrl);
      this.redisConfigState = cfg.state;

      if (cfg.isArcjetKey) {
        this.redisConfigured = false;
        this.configuredRedisUrl = '';
      } else if (cfg.valid) {
        this.redisConfigured = true;
        if (cfg.normalizedUrl !== this.configuredRedisUrl || !this.redisClient) {
          if (this.redisClient) {
            try {
              this.redisClient.disconnect();
            } catch {
              // ignore
            }
            this.redisClient = null;
          }
          this.configuredRedisUrl = cfg.normalizedUrl;
          this.redisReady = false;
          this.lastError = null;
          this.initRedisClient(cfg.normalizedUrl);
        }
      } else if (cfg.present) {
        if (this.redisClient) {
          try {
            this.redisClient.disconnect();
          } catch {
            // ignore
          }
          this.redisClient = null;
        }
        this.configuredRedisUrl = '';
        this.redisConfigured = true;
        this.redisReady = false;
        this.lastError = cfg.reason || 'Configured REDIS_URL is invalid';
      } else {
        if (this.redisClient) {
          try {
            this.redisClient.disconnect();
          } catch {
            // ignore
          }
          this.redisClient = null;
        }
        this.configuredRedisUrl = '';
        this.redisConfigured = false;
        this.redisReady = false;
      }
    }

    // Always configure Supabase fallback even when REDIS_URL is set
    if (!this.supabaseTable) {
      this.supabaseTable = getSupabaseStoreTable();
    }
  }

  private initRedisClient(redisUrl: string): void {
    try {
      const client = new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        connectTimeout: 5000,
        retryStrategy: (times) => computeBackoffWithJitterMs(times - 1, 500, 15_000),
      });
      client.on('ready', () => {
        const wasDown = !this.redisReady;
        this.redisReady = true;
        this.redisRecoveryAttempts = 0;
        this.nextRedisRecoveryAt = 0;
        this.lastError = null;
        if (wasDown) {
          this.lastRecoveryAt = new Date().toISOString();
        }
      });
      client.on('error', (err) => {
        this.redisReady = false;
        this.lastError = sanitizeRedisReason(err);
      });
      client.on('close', () => {
        this.redisReady = false;
      });
      client.on('end', () => {
        this.redisReady = false;
      });
      void client.connect().catch((err) => {
        this.redisReady = false;
        this.lastError = sanitizeRedisReason(err);
      });
      this.redisClient = client;
    } catch (err: unknown) {
      this.lastError = sanitizeRedisReason(err);
      this.redisClient = null;
      this.redisReady = false;
    }
  }

  private maybeRecoverRedis(): void {
    if (this.disableExternal || !this.redisClient || this.redisReady) return;
    const now = Date.now();
    if (now < this.nextRedisRecoveryAt) return;
    this.lastRedisRecoveryAttemptAt = now;
    const delayMs = computeBackoffWithJitterMs(this.redisRecoveryAttempts);
    this.redisRecoveryAttempts = Math.min(this.redisRecoveryAttempts + 1, 10);
    this.nextRedisRecoveryAt = now + delayMs;
    const client = this.redisClient;
    if (typeof client.connect === 'function') {
      const status = client.status;
      if (status === 'end' || status === 'wait' || status === 'close') {
        void client.connect().catch((err: unknown) => {
          this.redisReady = false;
          this.lastError = err instanceof Error ? err.message : 'Redis reconnect failed';
        });
      }
    }
  }

  private getActiveSupabase(): { client: NonNullable<ReturnType<typeof getSupabaseAdmin>>; table: string } | null {
    const client = this.supabaseClientProvider();
    if (!client) return null;
    const table = this.supabaseTable || getSupabaseStoreTable();
    if (!table) return null;
    this.supabaseTable = table;
    return { client, table };
  }

  private getBackendKind(): RuntimeStoreBackendKind {
    if (this.redisClient && this.redisReady) return 'redis';
    if (this.getActiveSupabase() && (this.supabaseHealthy || !this.supabaseChecked)) return 'supabase';
    return 'memory';
  }

  private durabilityForBackend(backend: RuntimeStoreBackendKind): RuntimeStoreDurability {
    if (backend === 'redis') return 'distributed_redis';
    if (backend === 'supabase') return 'distributed_supabase';
    return 'ephemeral_memory';
  }

  public async get<T = unknown>(key: string): Promise<T | null> {
    if (!isSafeKey(key)) return null;
    const namespaced = KEY_PREFIX + key;
    this.maybeRecoverRedis();

    // 1. Redis primary
    if (this.redisClient && this.redisReady) {
      try {
        const raw = await this.redisClient.get(namespaced);
        if (raw === null) {
          this.l1.delete(namespaced);
          return null;
        }
        const parsed = JSON.parse(raw) as T;
        this.l1.set(namespaced, parsed, 60);
        return parsed;
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis GET failed';
      }
    }

    // 2. Supabase secondary (ALWAYS attempted when Redis is down/absent)
    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const { data, error } = await sbRef.client
          .from(sbRef.table)
          .select('value, expires_at')
          .eq('key', namespaced)
          .maybeSingle();
        this.supabaseChecked = true;
        if (!error) {
          this.supabaseHealthy = true;
          if (!data) {
            this.l1.delete(namespaced);
            return null;
          }
          const expMs = data.expires_at ? Date.parse(String(data.expires_at)) : 0;
          const nowMs = Date.now();
          if (!expMs || nowMs < expMs) {
            const val = data.value as T;
            const cappedExpMs = expMs ? Math.min(expMs, nowMs + 60_000) : nowMs + 60_000;
            this.l1.setUntil(namespaced, val, cappedExpMs);
            return val;
          }
          this.l1.delete(namespaced);
          void Promise.resolve(sbRef.client.from(sbRef.table).delete().eq('key', namespaced)).catch(() => {});
          return null;
        }
        this.supabaseHealthy = false;
        this.lastError = error.message || 'Supabase runtime store GET failed';
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase runtime store GET failed';
      }
    }

    // 3. Bounded L1 memory fallback (explicitly ephemeral)
    return this.l1.get<T>(namespaced);
  }

  public async setWithStatus<T = unknown>(
    key: string,
    value: T,
    ttlSeconds: number
  ): Promise<RuntimeStoreWriteResult> {
    if (!isSafeKey(key)) {
      return {
        ok: false,
        durable: false,
        distributed: false,
        backend: 'memory',
        durability: 'none',
        error: 'Invalid runtime store key',
      };
    }
    const namespaced = KEY_PREFIX + key;
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    const serialized = JSON.stringify(value);
    this.maybeRecoverRedis();

    // 1. Redis primary (only update L1 after external backing confirms write)
    if (this.redisClient && this.redisReady) {
      try {
        await this.redisClient.set(namespaced, serialized, 'EX', safeTtl);
        this.l1.set(namespaced, value, safeTtl);
        this.lastWriteDurability = 'distributed_redis';
        return {
          ok: true,
          durable: true,
          distributed: true,
          backend: 'redis',
          durability: 'distributed_redis',
        };
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis SET failed';
      }
    }

    // 2. Supabase secondary fallback
    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const expiresAt = new Date(Date.now() + safeTtl * 1000).toISOString();
        const { error } = await sbRef.client.from(sbRef.table).upsert(
          { key: namespaced, value, expires_at: expiresAt, updated_at: nextMonotonicIsoTimestamp() },
          { onConflict: 'key' }
        );
        this.supabaseChecked = true;
        if (!error) {
          this.supabaseHealthy = true;
          this.l1.set(namespaced, value, safeTtl);
          this.lastWriteDurability = 'distributed_supabase';
          return {
            ok: true,
            durable: true,
            distributed: true,
            backend: 'supabase',
            durability: 'distributed_supabase',
          };
        }
        this.supabaseHealthy = false;
        this.lastError = error.message || 'Supabase runtime store SET failed';
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase runtime store SET failed';
      }
    }

    // 3. Ephemeral memory fallback — NEVER report as durable distributed write!
    this.l1.set(namespaced, value, safeTtl);
    this.lastWriteDurability = 'ephemeral_memory';
    return {
      ok: true,
      durable: false,
      distributed: false,
      backend: 'memory',
      durability: 'ephemeral_memory',
      error: this.lastError || undefined,
    };
  }

  public async set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<void> {
    await this.setWithStatus(key, value, ttlSeconds);
  }

  public async setIfNotExists<T = unknown>(
    key: string,
    value: T,
    ttlSeconds: number
  ): Promise<RuntimeStoreAtomicAcquireResult<T>> {
    if (!isSafeKey(key)) {
      return {
        acquired: false,
        durable: false,
        distributed: false,
        backend: 'memory',
        durability: 'none',
        error: 'Invalid runtime store key',
      };
    }
    const namespaced = KEY_PREFIX + key;
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    const serialized = JSON.stringify(value);
    this.maybeRecoverRedis();

    // 1. Atomic Redis SET key value EX ttl NX
    if (this.redisClient && this.redisReady) {
      try {
        const result = await this.redisClient.set(namespaced, serialized, 'EX', safeTtl, 'NX');
        if (result === 'OK') {
          this.l1.set(namespaced, value, safeTtl);
          this.lastWriteDurability = 'distributed_redis';
          return {
            acquired: true,
            durable: true,
            distributed: true,
            backend: 'redis',
            durability: 'distributed_redis',
          };
        }
        const rawExisting = await this.redisClient.get(namespaced);
        const existing = rawExisting ? (JSON.parse(rawExisting) as T) : null;
        return {
          acquired: false,
          durable: true,
          distributed: true,
          backend: 'redis',
          durability: 'distributed_redis',
          existing,
        };
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis SET NX failed';
      }
    }

    // 2. Atomic Supabase INSERT (relies on PRIMARY KEY UNIQUE constraint on `key`)
    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const expiresAt = new Date(Date.now() + safeTtl * 1000).toISOString();
        const { error } = await sbRef.client.from(sbRef.table).insert({
          key: namespaced,
          value,
          expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        });
        this.supabaseChecked = true;
        if (!error) {
          this.supabaseHealthy = true;
          this.l1.set(namespaced, value, safeTtl);
          this.lastWriteDurability = 'distributed_supabase';
          return {
            acquired: true,
            durable: true,
            distributed: true,
            backend: 'supabase',
            durability: 'distributed_supabase',
          };
        }
        const code = String((error as { code?: unknown }).code || '');
        const msg = String(error.message || '');
        const isUniqueViolation = code === '23505' || /duplicate key|already exists|unique constraint/i.test(msg);
        if (isUniqueViolation) {
          this.supabaseHealthy = true;
          // Fetch existing row once; atomically replace if expired
          const { data: rowData } = await sbRef.client
            .from(sbRef.table)
            .select('value, expires_at')
            .eq('key', namespaced)
            .maybeSingle();
          const expMs = rowData?.expires_at ? Date.parse(String(rowData.expires_at)) : 0;
          if (expMs && Date.now() >= expMs) {
            const { data: replaced, error: repErr } = await sbRef.client
              .from(sbRef.table)
              .update({ value, expires_at: expiresAt, updated_at: new Date().toISOString() })
              .eq('key', namespaced)
              .eq('expires_at', rowData!.expires_at)
              .select('key');
            if (!repErr && Array.isArray(replaced) && replaced.length > 0) {
              this.l1.set(namespaced, value, safeTtl);
              this.lastWriteDurability = 'distributed_supabase';
              return {
                acquired: true,
                durable: true,
                distributed: true,
                backend: 'supabase',
                durability: 'distributed_supabase',
              };
            }
          }
          const existing = rowData ? (rowData.value as T) : null;
          return {
            acquired: false,
            durable: true,
            distributed: true,
            backend: 'supabase',
            durability: 'distributed_supabase',
            existing,
          };
        }
        this.supabaseHealthy = false;
        this.lastError = msg || 'Supabase SET NX insert failed';
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase SET NX insert failed';
      }
    }

    // 3. Synchronous single-process L1 atomic check-and-set (ephemeral only!)
    const localRes = this.l1.setIfNotExists<T>(namespaced, value, safeTtl);
    if (localRes.acquired) {
      this.lastWriteDurability = 'ephemeral_memory';
    }
    return {
      acquired: localRes.acquired,
      durable: false,
      distributed: false,
      backend: 'memory',
      durability: 'ephemeral_memory',
      existing: localRes.existing,
    };
  }

  public async compareAndSwap<T = unknown>(
    key: string,
    predicate: (current: T | null) => boolean,
    nextValue: T,
    ttlSeconds: number
  ): Promise<{ swapped: boolean; durability: RuntimeStoreDurability; backend: RuntimeStoreBackendKind }> {
    if (!isSafeKey(key)) {
      return { swapped: false, durability: 'none', backend: 'memory' };
    }
    const namespaced = KEY_PREFIX + key;
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    const nextRaw = JSON.stringify(nextValue);
    this.maybeRecoverRedis();

    // 1. Redis atomic Lua CAS
    if (this.redisClient && this.redisReady) {
      try {
        const currentRaw = await this.redisClient.get(namespaced);
        const currentParsed = currentRaw ? (JSON.parse(currentRaw) as T) : null;
        if (!predicate(currentParsed)) {
          return { swapped: false, durability: 'distributed_redis', backend: 'redis' };
        }
        if (currentRaw === null) {
          const ok = await this.redisClient.set(namespaced, nextRaw, 'EX', safeTtl, 'NX');
          if (ok === 'OK') {
            this.l1.set(namespaced, nextValue, safeTtl);
            this.lastWriteDurability = 'distributed_redis';
            return { swapped: true, durability: 'distributed_redis', backend: 'redis' };
          }
          return { swapped: false, durability: 'distributed_redis', backend: 'redis' };
        }
        const swappedNum = await this.redisClient.eval(
          LUA_COMPARE_AND_SET,
          1,
          namespaced,
          currentRaw,
          nextRaw,
          String(safeTtl)
        );
        if (Number(swappedNum) === 1) {
          this.l1.set(namespaced, nextValue, safeTtl);
          this.lastWriteDurability = 'distributed_redis';
          return { swapped: true, durability: 'distributed_redis', backend: 'redis' };
        }
        return { swapped: false, durability: 'distributed_redis', backend: 'redis' };
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis CAS failed';
      }
    }

    // 2. Supabase optimistic CAS via monotonic updated_at equality check & expired-row awareness
    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const { data: rowData, error: selErr } = await sbRef.client
          .from(sbRef.table)
          .select('value, updated_at, expires_at')
          .eq('key', namespaced)
          .maybeSingle();
        this.supabaseChecked = true;
        if (!selErr) {
          this.supabaseHealthy = true;
          const expMs = rowData?.expires_at ? Date.parse(String(rowData.expires_at)) : 0;
          const isExpired = Boolean(rowData && expMs && Date.now() >= expMs);
          if (isExpired) {
            this.l1.delete(namespaced);
          }
          const currentVal = rowData && !isExpired ? (rowData.value as T) : null;
          if (!predicate(currentVal)) {
            return { swapped: false, durability: 'distributed_supabase', backend: 'supabase' };
          }
          const expiresAt = new Date(Date.now() + safeTtl * 1000).toISOString();
          const newUpdatedAt = nextMonotonicIsoTimestamp(rowData?.updated_at ? String(rowData.updated_at) : null);
          if (!rowData) {
            const { error: insErr } = await sbRef.client.from(sbRef.table).insert({
              key: namespaced,
              value: nextValue,
              expires_at: expiresAt,
              updated_at: newUpdatedAt,
            });
            if (!insErr) {
              this.supabaseChecked = true;
              this.supabaseHealthy = true;
              this.l1.set(namespaced, nextValue, safeTtl);
              this.lastWriteDurability = 'distributed_supabase';
              return { swapped: true, durability: 'distributed_supabase', backend: 'supabase' };
            }
            return { swapped: false, durability: 'distributed_supabase', backend: 'supabase' };
          }
          const { data: updated, error: updErr } = await sbRef.client
            .from(sbRef.table)
            .update({ value: nextValue, expires_at: expiresAt, updated_at: newUpdatedAt })
            .eq('key', namespaced)
            .eq('updated_at', rowData.updated_at)
            .select('key');
          if (!updErr && Array.isArray(updated) && updated.length > 0) {
            this.supabaseChecked = true;
            this.supabaseHealthy = true;
            this.l1.set(namespaced, nextValue, safeTtl);
            this.lastWriteDurability = 'distributed_supabase';
            return { swapped: true, durability: 'distributed_supabase', backend: 'supabase' };
          }
          return { swapped: false, durability: 'distributed_supabase', backend: 'supabase' };
        }
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = selErr.message;
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase CAS failed';
      }
    }

    // 3. Synchronous L1 CAS
    const cur = this.l1.get<T>(namespaced);
    if (!predicate(cur)) {
      return { swapped: false, durability: 'ephemeral_memory', backend: 'memory' };
    }
    this.l1.set(namespaced, nextValue, safeTtl);
    this.lastWriteDurability = 'ephemeral_memory';
    return { swapped: true, durability: 'ephemeral_memory', backend: 'memory' };
  }

  public async delete(key: string): Promise<void> {
    if (!isSafeKey(key)) return;
    const namespaced = KEY_PREFIX + key;
    this.l1.delete(namespaced);
    this.maybeRecoverRedis();

    if (this.redisClient && this.redisReady) {
      try {
        await this.redisClient.del(namespaced);
        return;
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis DEL failed';
      }
    }

    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const { error } = await sbRef.client.from(sbRef.table).delete().eq('key', namespaced);
        this.supabaseChecked = true;
        if (!error) {
          this.supabaseHealthy = true;
        } else {
          this.supabaseHealthy = false;
          this.lastError = error.message;
        }
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase runtime store DEL failed';
      }
    }
  }

  public async deleteIfMatch<T = unknown>(
    key: string,
    predicate: (current: T | null) => boolean
  ): Promise<boolean> {
    if (!isSafeKey(key)) return false;
    const namespaced = KEY_PREFIX + key;
    this.maybeRecoverRedis();

    if (this.redisClient && this.redisReady) {
      try {
        const currentRaw = await this.redisClient.get(namespaced);
        if (currentRaw === null) return false;
        const current = JSON.parse(currentRaw) as T;
        if (!predicate(current)) return false;
        const deleted = await this.redisClient.eval(LUA_COMPARE_AND_DEL, 1, namespaced, currentRaw);
        if (Number(deleted) === 1) {
          this.l1.delete(namespaced);
          return true;
        }
        return false;
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis compare-and-del failed';
      }
    }

    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const { data: rowData, error: selErr } = await sbRef.client
          .from(sbRef.table)
          .select('value, updated_at, expires_at')
          .eq('key', namespaced)
          .maybeSingle();
        if (selErr) {
          this.supabaseChecked = true;
          this.supabaseHealthy = false;
          this.lastError = selErr.message;
          return false;
        }
        if (rowData) {
          const expMs = rowData.expires_at ? Date.parse(String(rowData.expires_at)) : 0;
          if (expMs && Date.now() >= expMs) {
            this.supabaseChecked = true;
            this.supabaseHealthy = true;
            this.l1.delete(namespaced);
            void Promise.resolve(sbRef.client.from(sbRef.table).delete().eq('key', namespaced).eq('updated_at', rowData.updated_at)).catch(() => {});
            return false;
          }
          if (!predicate(rowData.value as T)) {
            this.supabaseChecked = true;
            this.supabaseHealthy = true;
            return false;
          }
          const { data: deleted, error: delErr } = await sbRef.client
            .from(sbRef.table)
            .delete()
            .eq('key', namespaced)
            .eq('updated_at', rowData.updated_at)
            .select('key');
          if (delErr) {
            this.supabaseChecked = true;
            this.supabaseHealthy = false;
            this.lastError = delErr.message;
            return false;
          }
          this.supabaseChecked = true;
          this.supabaseHealthy = true;
          if (Array.isArray(deleted) && deleted.length > 0) {
            this.l1.delete(namespaced);
            return true;
          }
          return false;
        }
        // Authoritative remote store confirmed the key does not exist; clear stale L1 copy only.
        this.supabaseChecked = true;
        this.supabaseHealthy = true;
        this.l1.delete(namespaced);
        return false;
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase compare-and-del failed';
        return false;
      }
    }

    const cur = this.l1.get<T>(namespaced);
    if (!predicate(cur)) return false;
    this.l1.delete(namespaced);
    return true;
  }

  public async has(key: string): Promise<boolean> {
    const val = await this.get(key);
    return val !== null;
  }

  public async increment(key: string, ttlSeconds: number, by = 1): Promise<number> {
    if (!isSafeKey(key)) return 0;
    const namespaced = KEY_PREFIX + key;
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    const safeBy = Math.trunc(by);
    this.maybeRecoverRedis();

    if (this.redisClient && this.redisReady) {
      try {
        const nextVal = Number(
          await this.redisClient.eval(LUA_INCRBY_EXPIRE, 1, namespaced, String(safeBy), String(safeTtl))
        );
        this.l1.set(namespaced, nextVal, safeTtl);
        this.lastWriteDurability = 'distributed_redis';
        return nextVal;
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis INCRBY failed';
      }
    }

    // Retry CAS with small jittered backoff for concurrent increments on Supabase / memory fallback
    // Never silently overwrite with a blind non-atomic SET after CAS contention.
    const maxAttempts = 12;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const current = (await this.get<number>(key)) ?? 0;
      const base = typeof current === 'number' && Number.isFinite(current) ? current : 0;
      const next = base + safeBy;
      const cas = await this.compareAndSwap<number>(
        key,
        (c) => ((typeof c === 'number' && Number.isFinite(c) ? c : 0) === base),
        next,
        safeTtl
      );
      if (cas.swapped) {
        return next;
      }
      if (attempt < maxAttempts - 1) {
        const delayMs = Math.min(40, 2 * (attempt + 1)) + Math.floor(Math.random() * 5);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    throw new Error(`RuntimeStore increment contention limit exceeded for key "${key}"`);
  }

  public async checkHealth(): Promise<RuntimeStoreStats> {
    this.maybeRecoverRedis();
    if (this.redisClient) {
      try {
        const pong = await this.redisClient.ping();
        if (String(pong).toUpperCase() === 'PONG') {
          if (!this.redisReady) {
            this.lastRecoveryAt = new Date().toISOString();
          }
          this.redisReady = true;
        }
      } catch (err: unknown) {
        this.redisReady = false;
        this.lastError = err instanceof Error ? err.message : 'Redis PING failed';
      }
    }

    const sbRef = this.getActiveSupabase();
    if (sbRef) {
      try {
        const { error } = await sbRef.client.from(sbRef.table).select('key').limit(1);
        this.supabaseChecked = true;
        if (!error) {
          this.supabaseHealthy = true;
        } else {
          this.supabaseHealthy = false;
          this.lastError = error.message;
        }
      } catch (err: unknown) {
        this.supabaseChecked = true;
        this.supabaseHealthy = false;
        this.lastError = err instanceof Error ? err.message : 'Supabase health probe failed';
      }
    }

    return this.getStats();
  }

  public getStats(): RuntimeStoreStats {
    const backend = this.getBackendKind();
    const durability = this.durabilityForBackend(backend);
    const supabaseConfigured = Boolean(this.getActiveSupabase());
    const degraded =
      (this.redisConfigured && !this.redisReady) ||
      (supabaseConfigured && this.supabaseChecked && !this.supabaseHealthy) ||
      backend === 'memory';

    return {
      backend,
      durability,
      degraded,
      l1Size: this.l1.size(),
      l1MaxEntries: this.maxL1Entries,
      externalConnected: backend !== 'memory',
      redisConfigured: this.redisConfigured,
      redisConfigState: this.redisConfigState,
      redisConnected: Boolean(this.redisClient && this.redisReady),
      supabaseConfigured,
      supabaseHealthy: Boolean(supabaseConfigured && this.supabaseHealthy),
      supabaseTable: this.supabaseTable || null,
      lastError: this.lastError,
      lastRecoveryAt: this.lastRecoveryAt,
      lastWriteDurability: this.lastWriteDurability,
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
