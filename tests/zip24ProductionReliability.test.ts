/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for ZIP24 Production Reliability, Durability, Security & Ops Audit fixes.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { HybridRuntimeStore } from '../src/server/state/runtimeStore.ts';
import { WorkspaceRbacManager } from '../src/lib/workspaceRbac.ts';
import { renderPrometheusMetrics } from '../src/lib/observability.ts';
import { validateDeployConfig } from '../scripts/validate-deploy-config.ts';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('ZIP24 Production Reliability Regression Suite', () => {
  it('runtimeStore.deleteIfMatch never deletes L1 on Supabase read/delete error and reports accurate health', async () => {
    let mode: 'healthy' | 'select_error' | 'delete_error' = 'healthy';
    const rows = new Map<string, { value: unknown; updated_at: string }>();

    const mockSupabase = {
      from() {
        return {
          upsert: async (payload: { key: string; value: unknown; updated_at: string }) => {
            rows.set(payload.key, { value: payload.value, updated_at: payload.updated_at });
            return { error: null };
          },
          select: () => ({
            eq: (_col: string, key: string) => ({
              maybeSingle: async () => {
                if (mode === 'select_error') {
                  return { data: null, error: { message: 'simulated select outage' } };
                }
                const row = rows.get(key) ?? null;
                return { data: row, error: null };
              },
              limit: async () => ({ error: null }),
            }),
          }),
          delete: () => ({
            eq: (_c1: string, key: string) => ({
              eq: (_c2: string, _updatedAt: string) => ({
                select: async () => {
                  if (mode === 'delete_error') {
                    return { data: null, error: { message: 'simulated delete outage' } };
                  }
                  const existed = rows.delete(key);
                  return { data: existed ? [{ key }] : [], error: null };
                },
              }),
            }),
          }),
        };
      },
    };

    const store = new HybridRuntimeStore({
      disableExternal: true,
      supabaseTable: 'runtime_store',
      supabaseClientProvider: () => mockSupabase as any,
    });

    // Before any check/IO, supabaseHealthy must NOT be optimistically true
    assert.equal(store.getStats().supabaseHealthy, false);

    // Seed durable row + L1 entry
    const write = await store.setWithStatus('cas-del-1', { owner: 'a' }, 120);
    assert.equal(write.backend, 'supabase');
    assert.equal(store.getStats().supabaseHealthy, true);

    // On delete error, deleteIfMatch must fail closed and keep L1/remote in sync
    mode = 'delete_error';
    const failedDel = await store.deleteIfMatch<{ owner: string }>(
      'cas-del-1',
      (cur) => cur?.owner === 'a'
    );
    assert.equal(failedDel, false);
    assert.equal(store.getStats().supabaseHealthy, false);
    assert.equal(store.getStats().lastError, 'simulated delete outage');
    assert.equal(rows.size, 1, 'remote row remains intact on delete error');

    // On select error, deleteIfMatch must also fail closed
    mode = 'select_error';
    const failedSel = await store.deleteIfMatch<{ owner: string }>(
      'cas-del-1',
      (cur) => cur?.owner === 'a'
    );
    assert.equal(failedSel, false);
    assert.equal(store.getStats().supabaseHealthy, false);
    assert.equal(rows.size, 1);

    // Once healthy again, compare-and-delete succeeds cleanly and restores health flag
    mode = 'healthy';
    const okDel = await store.deleteIfMatch<{ owner: string }>(
      'cas-del-1',
      (cur) => cur?.owner === 'a'
    );
    assert.equal(okDel, true);
    assert.equal(store.getStats().supabaseHealthy, true);
    assert.equal(rows.size, 0);
  });

  it('setSupabaseAdminForTests enforces test-environment guard outside test runner', () => {
    const src = readText('src/lib/supabaseAdmin.ts');
    assert.equal(
      /function\s+setSupabaseAdminForTests[\s\S]*if\s*\(!isTestEnvironment\(\)\)/.test(src),
      true,
      'setSupabaseAdminForTests must refuse calls outside test execution'
    );

    // Verify in a clean subprocess without NODE_TEST_CONTEXT and non-.test filename
    assert.throws(() => {
      execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '-e',
          `import { setSupabaseAdminForTests } from './src/lib/supabaseAdmin.ts'; setSupabaseAdminForTests({} as any);`,
        ],
        {
          cwd: process.cwd(),
          env: { ...process.env, NODE_TEST_CONTEXT: '' },
          stdio: 'pipe',
        }
      );
    });
  });

  it('002_pgvector_hnsw_hybrid.sql revokes PUBLIC and anon on both RPC and trigger functions', () => {
    const sql = readText('supabase/migrations/002_pgvector_hnsw_hybrid.sql');
    assert.equal(
      /REVOKE ALL ON FUNCTION public\.match_vector_memories\(vector\(1024\),[\s\S]*?\) FROM PUBLIC,\s*anon;/i.test(sql),
      true,
      'match_vector_memories must revoke EXECUTE from PUBLIC and anon'
    );
    assert.equal(
      /REVOKE ALL ON FUNCTION public\.vector_memories_sync_derived\(\) FROM PUBLIC,\s*anon;/i.test(sql),
      true,
      'vector_memories_sync_derived must revoke EXECUTE from PUBLIC and anon'
    );
  });

  it('WorkspaceRbacManager reports honest ephemeral persistence, enforces capacity cap, and round-trips snapshots', () => {
    const mgr = new WorkspaceRbacManager(2);
    assert.deepEqual(mgr.getPersistenceInfo(), {
      backend: 'memory',
      durable: false,
      distributed: false,
      count: 0,
      maxEntries: 2,
    });

    const w1 = mgr.createWorkspace('Alpha', 'u1', 'a@example.com');
    mgr.createWorkspace('Beta', 'u2', 'b@example.com');
    assert.throws(() => mgr.createWorkspace('Gamma', 'u3', 'c@example.com'), /Workspace limit reached/);

    const snapshot = mgr.exportSnapshot();
    const restored = new WorkspaceRbacManager(2);
    assert.equal(restored.importSnapshot(snapshot), 2);
    assert.equal(restored.getWorkspace(w1.id, 'u1').name, 'Alpha');
  });

  it('ops/cloudrun-deploy-canary.sh enforces DISTRIBUTED_DEPLOYMENT and backing-store secrets for multi-instance rollouts', () => {
    const script = readText('ops/cloudrun-deploy-canary.sh');
    assert.equal(
      /DISTRIBUTED_DEPLOYMENT="\$\{DISTRIBUTED_DEPLOYMENT:-true\}"/.test(script),
      true,
      'multi-instance deploy must default DISTRIBUTED_DEPLOYMENT=true'
    );
    assert.equal(
      /--update-env-vars=.*DISTRIBUTED_DEPLOYMENT=\$\{DISTRIBUTED_DEPLOYMENT\}/.test(script),
      true,
      'deploy args must pass DISTRIBUTED_DEPLOYMENT env var'
    );
    assert.equal(
      /HAS_REDIS_SECRET.*HAS_SUPABASE_URL_SECRET.*HAS_SUPABASE_KEY_SECRET/s.test(script),
      true,
      'multi-instance deploy must verify Redis or Supabase secrets exist'
    );
  });

  it('ops/prometheus-alerts.yml alert metrics all match rendered metrics from observability.ts', () => {
    const alertsYml = readText('ops/prometheus-alerts.yml');
    const rendered = renderPrometheusMetrics({
      runtime: {
        degraded: false,
        redisConnected: true,
        supabaseHealthy: true,
        openCircuitBreakers: 1,
        backend: 'redis',
        durability: 'distributed_redis',
      },
    });

    for (const metric of [
      'omniagent_runtime_store_supabase_healthy',
      'omniagent_circuit_breakers_open',
      'omniagent_runtime_store_degraded',
      'omniagent_runtime_store_redis_connected',
      'omniagent_event_loop_lag_seconds',
      'omniagent_process_resident_memory_bytes',
    ]) {
      assert.equal(alertsYml.includes(metric), true, `alerts should reference ${metric}`);
      assert.equal(rendered.includes(metric), true, `observability output should emit ${metric}`);
    }
    assert.equal(alertsYml.includes('omniagent_agent_runs_failed_total'), true);
    assert.equal(alertsYml.includes('omniagent_agent_runs_total'), true);
  });

  it('validateDeployConfig rejects distributed mode without backing stores and never leaks secret values', () => {
    const sentinel = 'super-secret-value-MUST-NOT-APPEAR-987654';
    const failRes = validateDeployConfig({
      NODE_ENV: 'production',
      DISTRIBUTED_DEPLOYMENT: 'true',
      SETTINGS_ENCRYPTION_SECRET: sentinel,
      ADMIN_API_SECRET: sentinel,
      TOOL_CONFIRMATION_SECRET: sentinel,
      GEMINI_API_KEY: sentinel,
    });
    assert.equal(failRes.ok, false);
    assert.equal(
      failRes.findings.some((f) => f.key === 'DISTRIBUTED_DEPLOYMENT' && f.level === 'error'),
      true
    );
    assert.equal(JSON.stringify(failRes).includes(sentinel), false, 'validator must never leak secret values');

    const okRes = validateDeployConfig({
      NODE_ENV: 'production',
      DISTRIBUTED_DEPLOYMENT: 'true',
      TRUST_PROXY: '1',
      ALLOWED_ORIGINS: 'https://app.example.com',
      SETTINGS_ENCRYPTION_SECRET: sentinel,
      ADMIN_API_SECRET: sentinel,
      TOOL_CONFIRMATION_SECRET: sentinel,
      GEMINI_API_KEY: sentinel,
      REDIS_URL: 'rediss://default:pass123@redis.internal.prod:6379',
    });
    assert.equal(okRes.ok, true);
    assert.equal(JSON.stringify(okRes).includes(sentinel), false);
    assert.equal(JSON.stringify(okRes).includes('pass123'), false);
  });

  it('firestore.rules maintains global default-deny and vite.config.ts excludes /api/ from SW caching', () => {
    const rules = readText('firestore.rules');
    assert.equal(/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/.test(rules), true);

    const viteCfg = readText('vite.config.ts');
    assert.equal(viteCfg.includes('NetworkOnly'), true);
    assert.equal(viteCfg.includes('/api/'), true);
    assert.equal(viteCfg.includes('navigateFallbackDenylist'), true);
  });
});
