import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, afterEach } from 'node:test';
import { HybridRuntimeStore } from '../src/server/state/runtimeStore.ts';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
  heartbeatIdempotencyKey,
} from '../src/server/state/idempotency.ts';
import {
  enqueueOfflineMessage,
  getOfflineQueue,
  markOfflineMessageSending,
  markOfflineMessageFailed,
  confirmOfflineMessageDelivered,
  setOfflineQueueAdapterForTests,
  computeOfflineRetryDelayMs,
} from '../src/lib/offlineCache.ts';
import {
  issueToolConfirmationToken,
  verifyToolConfirmationTokenDistributed,
} from '../src/lib/toolSecurity.ts';
import { detectInChatArtifacts, computeArtifactId } from '../src/utils/artifactDetector.ts';
import { validateDevLabProject } from '../src/utils/projectValidator.ts';

function makeMockSupabaseRuntimeDb() {
  type RuntimeRow = { key: string; value: unknown; expires_at: string; updated_at: string };
  type QueryRes = { data: unknown; error: { code?: string; message: string } | null };
  interface MockRuntimeBuilder {
    select: () => MockRuntimeBuilder;
    eq: (col: string, val: unknown) => MockRuntimeBuilder;
    limit: () => Promise<QueryRes>;
    maybeSingle: () => Promise<QueryRes>;
    upsert: (payload: RuntimeRow) => Promise<QueryRes>;
    insert: (payload: RuntimeRow) => Promise<QueryRes>;
    update: (payload: Partial<RuntimeRow>) => MockRuntimeBuilder;
    delete: () => MockRuntimeBuilder;
    then: PromiseLike<QueryRes>['then'];
  }
  const rows = new Map<string, RuntimeRow>();
  let seq = 0;
  let healthy = true;

  const client = {
    from(table: string) {
      assert.equal(table, 'runtime_store');
      const state: { filters: Array<[string, unknown]>; op?: string; payload?: Partial<RuntimeRow> } = { filters: [] };

      const builder: MockRuntimeBuilder = {
        select() {
          if (!state.op) state.op = 'select';
          return builder;
        },
        eq(col: string, val: unknown) {
          state.filters.push([col, val]);
          return builder;
        },
        limit() {
          if (!healthy) return Promise.resolve({ data: null, error: { message: 'supabase down' } });
          return Promise.resolve({ data: Array.from(rows.values()).slice(0, 1), error: null });
        },
        maybeSingle() {
          if (!healthy) return Promise.resolve({ data: null, error: { message: 'supabase down' } });
          const keyFilter = state.filters.find(([c]) => c === 'key')?.[1];
          const row = typeof keyFilter === 'string' ? rows.get(keyFilter) ?? null : null;
          return Promise.resolve({ data: row ? { ...row } : null, error: null });
        },
        upsert(payload: RuntimeRow) {
          if (!healthy) return Promise.resolve({ data: null, error: { message: 'supabase down' } });
          seq++;
          rows.set(payload.key, {
            key: payload.key,
            value: payload.value,
            expires_at: payload.expires_at,
            updated_at: `${payload.updated_at}#${seq}`,
          });
          return Promise.resolve({ data: null, error: null });
        },
        insert(payload: RuntimeRow) {
          if (!healthy) return Promise.resolve({ data: null, error: { message: 'supabase down' } });
          if (rows.has(payload.key)) {
            return Promise.resolve({
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            });
          }
          seq++;
          rows.set(payload.key, {
            key: payload.key,
            value: payload.value,
            expires_at: payload.expires_at,
            updated_at: `${payload.updated_at}#${seq}`,
          });
          return Promise.resolve({ data: [{ key: payload.key }], error: null });
        },
        update(payload: Partial<RuntimeRow>) {
          state.op = 'update';
          state.payload = payload;
          return builder;
        },
        delete() {
          state.op = 'delete';
          return builder;
        },
        then(resolve, reject) {
          try {
            if (!healthy) {
              return Promise.resolve({ data: null, error: { message: 'supabase down' } }).then(resolve, reject);
            }
            const keyFilter = state.filters.find(([c]) => c === 'key')?.[1];
            const updFilter = state.filters.find(([c]) => c === 'updated_at')?.[1];
            const expFilter = state.filters.find(([c]) => c === 'expires_at')?.[1];
            const existing = typeof keyFilter === 'string' ? rows.get(keyFilter) : undefined;
            if (state.op === 'update') {
              if (!existing) return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              if (updFilter !== undefined && existing.updated_at !== updFilter) {
                return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              }
              if (expFilter !== undefined && existing.expires_at !== expFilter) {
                return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              }
              seq++;
              const next: RuntimeRow = {
                ...existing,
                ...state.payload,
                updated_at: `${state.payload?.updated_at || new Date().toISOString()}#${seq}`,
              };
              rows.set(existing.key, next);
              return Promise.resolve({ data: [{ key: existing.key }], error: null }).then(resolve, reject);
            }
            if (state.op === 'delete') {
              if (!existing) return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              if (updFilter !== undefined && existing.updated_at !== updFilter) {
                return Promise.resolve({ data: [], error: null }).then(resolve, reject);
              }
              rows.delete(existing.key);
              return Promise.resolve({ data: [{ key: existing.key }], error: null }).then(resolve, reject);
            }
            return Promise.resolve({ data: existing ? [existing] : [], error: null }).then(resolve, reject);
          } catch (err) {
            return Promise.reject(err).then(resolve, reject);
          }
        },
      };
      return builder;
    },
  };

  type StoreSupabaseArg = ReturnType<NonNullable<NonNullable<ConstructorParameters<typeof HybridRuntimeStore>[0]>['supabaseClientProvider']>>;
  return {
    client: client as unknown as StoreSupabaseArg,
    rows,
    setHealthy(val: boolean) {
      healthy = val;
    },
  };
}

function makeFailingRedisClient() {
  type StoreRedisArg = NonNullable<NonNullable<ConstructorParameters<typeof HybridRuntimeStore>[0]>['redisClient']>;
  return {
    status: 'close',
    async get() {
      throw new Error('ECONNREFUSED Redis down');
    },
    async set() {
      throw new Error('ECONNREFUSED Redis down');
    },
    async del() {
      throw new Error('ECONNREFUSED Redis down');
    },
    async eval() {
      throw new Error('ECONNREFUSED Redis down');
    },
    async ping() {
      throw new Error('ECONNREFUSED Redis down');
    },
    async connect() {
      throw new Error('ECONNREFUSED Redis down');
    },
    async quit() {
      return 'OK';
    },
    disconnect() {},
  } as unknown as StoreRedisArg;
}

describe('OmniAgent ZIP 20 Master Upgrade Regression Suite', () => {
  afterEach(() => {
    setOfflineQueueAdapterForTests(null);
  });

  it('P0-1: pgvector migrations 001 & 002 align uid/collection_name/session_id/text/embedding_vec with strict RLS and non-destructive backfill', () => {
    const sql001 = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/001_omniagent_core_tables.sql'), 'utf8');
    const sql002 = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/002_pgvector_hnsw_hybrid.sql'), 'utf8');

    assert.match(sql001, /CREATE TABLE IF NOT EXISTS public\.runtime_store/i);
    assert.match(sql001, /REVOKE ALL ON TABLE public\.runtime_store FROM authenticated/i);
    assert.match(sql001, /ADD COLUMN IF NOT EXISTS session_id TEXT/i);

    assert.match(sql002, /CREATE EXTENSION IF NOT EXISTS vector/i);
    assert.match(sql002, /ADD COLUMN IF NOT EXISTS embedding_vec vector\(1024\)/i);
    assert.match(sql002, /USING hnsw \(embedding_vec vector_cosine_ops\)/i);
    assert.match(sql002, /WHERE embedding_vec IS NOT NULL/i);
    assert.match(sql002, /SECURITY INVOKER/i);
    assert.match(sql002, /match_uid TEXT/i);
    assert.match(sql002, /vm\.uid = match_uid/i);
    assert.match(sql002, /FORCE ROW LEVEL SECURITY/i);
    assert.match(sql002, /SET uid = user_id/i);
    assert.match(sql002, /SET text = content/i);
    assert.doesNotMatch(sql002, /\bDROP TABLE\b|\bDROP COLUMN\b/i);
  });

  it('P0-2: offline message queue preserves messages on failure, deduplicates, recovers stale sending across reload, and removes only on confirmed delivery', async () => {
    const backing = new Map<string, any>();
    setOfflineQueueAdapterForTests({
      async getItem<T>(key: string): Promise<T | null> {
        return backing.has(key) ? (JSON.parse(JSON.stringify(backing.get(key))) as T) : null;
      },
      async setItem<T>(key: string, value: T) {
        backing.set(key, JSON.parse(JSON.stringify(value)));
      },
      async removeItem(key: string) {
        backing.delete(key);
      },
    });

    const scope = 'user-offline-test';
    const first = await enqueueOfflineMessage(scope, {
      sessionId: 'sess-1',
      prompt: 'Build a portfolio app',
      maxAttempts: 3,
    });
    const dup = await enqueueOfflineMessage(scope, {
      idempotencyKey: first.idempotencyKey,
      sessionId: 'sess-1',
      prompt: 'Build a portfolio app',
    });
    assert.equal(dup.id, first.id, 'Duplicate enqueue must return existing message');

    // Mark sending and simulate transient failure -> message must remain persisted!
    await markOfflineMessageSending(scope, first.id, 1000);
    const afterFail1 = await markOfflineMessageFailed(scope, first.id, 'Network timeout', true, 1000);
    assert.equal(afterFail1.length, 1);
    assert.equal(afterFail1[0].status, 'queued');
    assert.equal(afterFail1[0].attempts, 1);
    assert.equal(afterFail1[0].nextRetryAt, 1000 + computeOfflineRetryDelayMs(1));

    // Simulate reload after tab crashed while status was 'sending'
    await markOfflineMessageSending(scope, first.id, 5000);
    const recovered = await getOfflineQueue(scope, 60_000);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].status, 'queued', 'Stale sending message must recover to queued on reload');

    // Only confirmed delivery removes message
    const afterDelivery = await confirmOfflineMessageDelivered(scope, first.id);
    assert.equal(afterDelivery.length, 0);
  });

  it('P0-3: RuntimeStore falls back from broken Redis to Supabase and never reports memory writes as durable', async () => {
    const mockSb = makeMockSupabaseRuntimeDb();
    const store = new HybridRuntimeStore({
      disableExternal: true,
      redisClient: makeFailingRedisClient(),
      supabaseTable: 'runtime_store',
      supabaseClientProvider: () => mockSb.client,
    });

    const writeRes = await store.setWithStatus('k1', { hello: 'distributed' }, 60);
    assert.equal(writeRes.backend, 'supabase');
    assert.equal(writeRes.durable, true);
    assert.equal(writeRes.distributed, true);
    assert.equal(writeRes.durability, 'distributed_supabase');

    const statsAfterFallback = store.getStats();
    assert.equal(statsAfterFallback.degraded, true, 'Redis outage must flag degraded mode');
    assert.equal(statsAfterFallback.redisConnected, false);
    assert.equal(statsAfterFallback.supabaseHealthy, true);

    const readBack = await store.get<{ hello: string }>('k1');
    assert.equal(readBack?.hello, 'distributed');

    // Now break Supabase too -> must report ephemeral_memory & durable: false
    mockSb.setHealthy(false);
    const memWrite = await store.setWithStatus('k2', { temp: true }, 60);
    assert.equal(memWrite.backend, 'memory');
    assert.equal(memWrite.durable, false, 'Local memory write must NEVER be reported durable');
    assert.equal(memWrite.distributed, false);
    assert.equal(memWrite.durability, 'ephemeral_memory');
  });

  it('P0-4: atomic idempotency allows exactly 1 winner across concurrent multi-worker duplicates, enforces owner fencing, and recovers crashed leases', async () => {
    const mockSb = makeMockSupabaseRuntimeDb();
    const workerA = new HybridRuntimeStore({
      disableExternal: true,
      supabaseTable: 'runtime_store',
      supabaseClientProvider: () => mockSb.client,
    });
    const workerB = new HybridRuntimeStore({
      disableExternal: true,
      supabaseTable: 'runtime_store',
      supabaseClientProvider: () => mockSb.client,
    });

    const payload = { prompt: 'Generate game', target: 'game_3d' };
    const race = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        acquireIdempotencyKey('devlab_build', 'uid-race', 'key-race-1', payload, 30, {
          store: idx % 2 === 0 ? workerA : workerB,
          workerId: idx % 2 === 0 ? 'worker-A' : 'worker-B',
          now: 1000,
        })
      )
    );
    const winners = race.filter((r) => r.action === 'proceed');
    const blocked = race.filter((r) => r.action === 'in_progress');
    assert.equal(winners.length, 1, 'Exactly one concurrent worker may start execution');
    assert.equal(blocked.length, 9, 'All other simultaneous duplicates must be blocked');

    const winner = winners[0];
    // Heartbeat succeeds for owner, fails for stale worker
    assert.equal(await heartbeatIdempotencyKey(winner.storageKey, winner.ownerId, 30, workerA), true);
    assert.equal(await heartbeatIdempotencyKey(winner.storageKey, 'wrong-owner', 30, workerB), false);

    // Payload mismatch returns conflict
    const conflict = await acquireIdempotencyKey('devlab_build', 'uid-race', 'key-race-1', { prompt: 'different' }, 30, {
      store: workerB,
      now: 1500,
    });
    assert.equal(conflict.action, 'conflict');

    // Simulate worker crash (lease expired) -> exactly 1 recovery worker reclaims
    const recovered = await acquireIdempotencyKey('devlab_build', 'uid-race', 'key-race-1', payload, 30, {
      store: workerB,
      workerId: 'worker-recovery',
      now: Date.now() + 120_000,
    });
    assert.equal(recovered.action, 'proceed');
    assert.equal(recovered.recoveredFromCrash, true);

    // Stale original worker finishing late MUST NOT overwrite recovery worker's reservation
    const staleWrite = await completeIdempotencyKey(
      winner.storageKey,
      winner.fingerprint,
      200,
      { stale: true },
      300,
      winner.ownerId,
      workerA
    );
    assert.equal(staleWrite, false);

    // Recovery worker fails -> can be retried cleanly
    assert.equal(
      await failIdempotencyKey(
        recovered.storageKey,
        recovered.fingerprint,
        'transient upstream error',
        60,
        recovered.ownerId,
        workerB
      ),
      true
    );
    const retryAfterFail = await acquireIdempotencyKey('devlab_build', 'uid-race', 'key-race-1', payload, 30, {
      store: workerA,
      workerId: 'worker-retry',
      now: Date.now() + 121_000,
    });
    assert.equal(retryAfterFail.action, 'proceed');
    assert.equal(
      await completeIdempotencyKey(
        retryAfterFail.storageKey,
        retryAfterFail.fingerprint,
        200,
        { ok: true, result: 'built' },
        300,
        retryAfterFail.ownerId,
        workerA
      ),
      true
    );
    const replay = await acquireIdempotencyKey('devlab_build', 'uid-race', 'key-race-1', payload, 30, {
      store: workerB,
      now: Date.now() + 122_000,
    });
    assert.equal(replay.action, 'replay');
    assert.deepEqual(replay.body, { ok: true, result: 'built' });
  });

  it('Security: distributed HMAC confirmation token blocks replay across separate server instances', async () => {
    const mockSb = makeMockSupabaseRuntimeDb();
    const instanceA = new HybridRuntimeStore({
      disableExternal: true,
      supabaseTable: 'runtime_store',
      supabaseClientProvider: () => mockSb.client,
    });
    const instanceB = new HybridRuntimeStore({
      disableExternal: true,
      supabaseTable: 'runtime_store',
      supabaseClientProvider: () => mockSb.client,
    });

    const token = issueToolConfirmationToken({
      uid: 'user-sec-1',
      toolName: 'sensitive_system_action',
      ttlMs: 60_000,
    });

    const firstUse = await verifyToolConfirmationTokenDistributed(
      token,
      { uid: 'user-sec-1', toolName: 'sensitive_system_action', consume: true },
      instanceA
    );
    assert.equal(firstUse.valid, true);
    assert.equal(firstUse.distributed, true);

    const replayOnB = await verifyToolConfirmationTokenDistributed(
      token,
      { uid: 'user-sec-1', toolName: 'sensitive_system_action', consume: true },
      instanceB
    );
    assert.equal(replayOnB.valid, false, 'Replay across instance B must be blocked');
  });

  it('P0-5: CI/CD workflows & Dockerfile enforce npm ci (package-lock.json), Node >=22.18, health probes, and rollback', () => {
    const deployYml = fs.readFileSync(path.join(process.cwd(), '.github/workflows/deploy-canary.yml'), 'utf8');
    const securityYml = fs.readFileSync(path.join(process.cwd(), '.github/workflows/security-ci.yml'), 'utf8');
    const canarySh = fs.readFileSync(path.join(process.cwd(), 'ops/cloudrun-deploy-canary.sh'), 'utf8');
    const dockerfile = fs.readFileSync(path.join(process.cwd(), 'Dockerfile'), 'utf8');

    assert.match(deployYml, /\bnpm ci\b/);
    assert.doesNotMatch(deployYml, /bun install --frozen-lockfile/);
    assert.match(securityYml, /\bnpm ci\b/);
    assert.doesNotMatch(securityYml, /\|\|\s*npm install --legacy-peer-deps/);
    assert.match(canarySh, /rollback\(\)/);
    assert.match(canarySh, /--to-revisions=/);
    assert.match(canarySh, /probe_endpoint/);
    assert.match(dockerfile, /npm ci --omit=dev/);
    assert.match(dockerfile, /FROM node:22-slim/);
    assert.match(dockerfile, /USER node/);
    assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/livez/);
  });

  it('Preview & Validator: artifact IDs are deterministic & content-aware, and validator catches mismatched delimiters', () => {
    const sample = '```html\n<!doctype html><html><body><button onclick="alert(1)">Hi</button><script>console.log(1);</script></body></html>\n```';
    const firstParse = detectInChatArtifacts(sample, false);
    const secondParse = detectInChatArtifacts(sample, false);
    assert.equal(firstParse.artifacts.length, 1);
    assert.equal(firstParse.artifacts[0].id, secondParse.artifacts[0].id);

    const changedId = computeArtifactId('widget', 'T', 'content-b', 0);
    const origId = computeArtifactId('widget', 'T', 'content-a', 0);
    assert.notEqual(changedId, origId);

    const invalid = validateDevLabProject([
      { path: 'src/App.tsx', content: 'export default function App() { return (<div><span>hi</div>; }' },
    ]);
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.some((e) => /Unbalanced|Mismatched/i.test(e.message)));
  });

  it('Gemini Helium & Benchmark summary fixes are present in server.ts', () => {
    const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
    assert.match(serverSrc, /'User-Agent':\s*'aistudio-build'/);
    assert.match(serverSrc, /function resolveAdaptiveHeliumThinkingLevel/);
    assert.match(serverSrc, /providerList\.find\(\(item\) => item\.provider === p\.id\)/);
    assert.match(serverSrc, /circuitList\.find\(\(item\) => item\.provider === p\.id\)/);
  });
});
