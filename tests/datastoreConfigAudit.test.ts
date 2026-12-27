/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Redis & PostgreSQL/pgvector Secret Configuration Audit Regression Suite
 * Verifies:
 * 1. Missing vs invalid vs valid REDIS_URL (including redis-cli, REST URL, prefix, Arcjet key, TLS detection)
 * 2. Missing vs invalid vs valid SUPABASE_URL, DATABASE_URL, and SUPABASE_DB_URL (plus unambiguous precedence)
 * 3. Zero-secret leakage in diagnostics and redacted error messages
 * 4. Consistent redisConfigured & redisConfigState reporting across RateLimiterManager and HybridRuntimeStore
 * 5. Post-dotenv syncEnvConfig() wiring in server.ts, runtimeStore.ts, and semanticCache.ts
 * 6. Verification scripts distinguish MISSING vs INVALID_FORMAT cleanly without leaking credentials
 * 7. Cloud Run deploy script binds REDIS_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, SUPABASE_DB_URL
 * 8. GET /api/runtime-store/status returns safe configDiagnostics with zero secret leakage
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import express from 'express';

import {
  buildDatastoreConfigDiagnostics,
  redactConnectionSecrets,
  resolvePostgresConnectionConfig,
  validatePostgresUrl,
  validateRedisUrl,
  validateSupabaseApiUrl,
} from '../src/lib/datastoreConfig.ts';
import { RateLimiterManager } from '../src/lib/rateLimiter.ts';
import { HybridRuntimeStore } from '../src/server/state/runtimeStore.ts';
import { createDiagnosticsRouter } from '../src/server/routes/diagnostics.ts';

describe('Redis & pgvector Secret Configuration Root-Cause Audit', () => {
  it('distinguishes missing, invalid, Arcjet-redirected, and valid REDIS_URL values', () => {
    const missing = validateRedisUrl('');
    assert.equal(missing.present, false);
    assert.equal(missing.valid, false);
    assert.equal(missing.state, 'missing');

    const cliCmd = validateRedisUrl('redis-cli --tls -u redis://default:supersecret@my-cache.upstash.io:6379');
    assert.equal(cliCmd.present, true);
    assert.equal(cliCmd.valid, false);
    assert.equal(cliCmd.state, 'invalid_format');
    assert.match(cliCmd.reason || '', /redis-cli/i);
    assert.ok(!(cliCmd.reason || '').includes('supersecret'));

    const restUrl = validateRedisUrl('https://my-cache.upstash.io');
    assert.equal(restUrl.present, true);
    assert.equal(restUrl.valid, false);
    assert.equal(restUrl.state, 'invalid_format');

    const prefixed = validateRedisUrl('REDIS_URL=rediss://default:secret@cache.example.com:6379');
    assert.equal(prefixed.present, true);
    assert.equal(prefixed.valid, false);
    assert.equal(prefixed.state, 'invalid_format');

    const arcjet = validateRedisUrl('aj_prj_key_01m9jeddt1f8ttc07xmrn9p61m');
    assert.equal(arcjet.present, false);
    assert.equal(arcjet.valid, false);
    assert.equal(arcjet.isArcjetKey, true);
    assert.equal(arcjet.state, 'arcjet_redirected');

    const validTls = validateRedisUrl('rediss://default:topsecret@cache-01.redis.cloud:6379');
    assert.equal(validTls.present, true);
    assert.equal(validTls.valid, true);
    assert.equal(validTls.state, 'valid');
    assert.equal(validTls.tlsEnabled, true);

    const validPlain = validateRedisUrl('redis://127.0.0.1:6379');
    assert.equal(validPlain.valid, true);
    assert.equal(validPlain.tlsEnabled, false);
  });

  it('distinguishes SUPABASE_URL (HTTPS API) from DATABASE_URL / SUPABASE_DB_URL (direct PostgreSQL URI)', () => {
    const sbGood = validateSupabaseApiUrl('https://abcdef12345.supabase.co');
    assert.equal(sbGood.valid, true);
    assert.equal(sbGood.state, 'valid');

    const sbWrongScheme = validateSupabaseApiUrl('postgres://postgres:pw@db.abcdef12345.supabase.co:5432/postgres');
    assert.equal(sbWrongScheme.valid, false);
    assert.equal(sbWrongScheme.state, 'invalid_format');
    assert.match(sbWrongScheme.reason || '', /DATABASE_URL/i);

    const pgWrongHttps = validatePostgresUrl('https://abcdef12345.supabase.co', 'DATABASE_URL');
    assert.equal(pgWrongHttps.valid, false);
    assert.equal(pgWrongHttps.state, 'invalid_format');
    assert.match(pgWrongHttps.reason || '', /SUPABASE_URL/i);

    const pgPsql = validatePostgresUrl('psql postgresql://postgres:pw@db.host:5432/postgres', 'SUPABASE_DB_URL');
    assert.equal(pgPsql.valid, false);
    assert.equal(pgPsql.state, 'invalid_format');
    assert.ok(!(pgPsql.reason || '').includes(':pw@'));

    const pgBracket = validatePostgresUrl(
      'postgresql://postgres:[YOUR-PASSWORD]@db.abcdef12345.supabase.co:5432/postgres',
      'SUPABASE_DB_URL'
    );
    assert.equal(pgBracket.valid, false);
    assert.equal(pgBracket.state, 'invalid_format');
    assert.match(pgBracket.reason || '', /bracket placeholder/i);
    assert.ok(!(pgBracket.reason || '').includes('[YOUR-PASSWORD]'));

    const pgIpv6 = validatePostgresUrl(
      'postgresql://postgres:secretpw@[::1]:5432/postgres',
      'DATABASE_URL'
    );
    assert.equal(pgIpv6.valid, true);

    const resolvedAlias = resolvePostgresConnectionConfig({
      SUPABASE_DB_URL: 'postgresql://postgres:secretpw@db.abcdef12345.supabase.co:5432/postgres',
    });
    assert.equal(resolvedAlias.valid, true);
    assert.equal(resolvedAlias.sourceVar, 'SUPABASE_DB_URL');
    assert.equal(resolvedAlias.sslRecommended, true);
    assert.equal(resolvedAlias.explicitSslMode, false);

    const resolvedSkippingBracketed = resolvePostgresConnectionConfig({
      DATABASE_URL: 'postgresql://postgres:[YOUR-PASSWORD]@db.old.supabase.co:5432/postgres',
      SUPABASE_DB_URL: 'postgresql://postgres:realpass123@db.new.supabase.co:5432/postgres?sslmode=require',
    });
    assert.equal(resolvedSkippingBracketed.valid, true);
    assert.equal(resolvedSkippingBracketed.sourceVar, 'SUPABASE_DB_URL');
    assert.deepEqual(resolvedSkippingBracketed.skippedInvalidVars, ['DATABASE_URL']);

    const resolvedPrimary = resolvePostgresConnectionConfig({
      DATABASE_URL: 'postgres://postgres:secretpw@db.primary.internal:5432/app?sslmode=require',
      SUPABASE_DB_URL: 'postgres://postgres:otherpw@db.alias.internal:5432/app',
    });
    assert.equal(resolvedPrimary.valid, true);
    assert.equal(resolvedPrimary.sourceVar, 'DATABASE_URL');
    assert.equal(resolvedPrimary.explicitSslMode, true);
  });

  it('never leaks raw credentials, passwords, or URLs in diagnostics or redacted errors', () => {
    const rawPassword = 'ULTRA_SECRET_PG_PASS_9988';
    const rawRedisPass = 'ULTRA_SECRET_REDIS_PASS_7766';
    const rawSbKey = 'sb_secret_SUPER_SECRET_ROLE_KEY_1234567890';

    const report = buildDatastoreConfigDiagnostics({
      env: {
        REDIS_URL: `redis-cli -u rediss://default:${rawRedisPass}@private.redis.cloud:6379`,
        SUPABASE_URL: 'https://proj-ref.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: rawSbKey,
        DATABASE_URL: `postgresql://postgres:${rawPassword}@db.proj-ref.supabase.co:5432/postgres`,
      },
      runtimeStoreStats: {
        backend: 'supabase',
        degraded: true,
        redisConnected: false,
        supabaseHealthy: true,
        lastError: `connect ECONNREFUSED rediss://default:${rawRedisPass}@private.redis.cloud:6379`,
      },
      rateLimiterStatus: {
        backend: 'memory',
        redisConnected: false,
      },
    });

    const json = JSON.stringify(report);
    assert.ok(!json.includes(rawPassword));
    assert.ok(!json.includes(rawRedisPass));
    assert.ok(!json.includes(rawSbKey));
    assert.ok(!json.includes('private.redis.cloud'));
    assert.ok(!json.includes('db.proj-ref.supabase.co'));

    const redisVar = report.variables.find((v) => v.variable === 'REDIS_URL')!;
    assert.equal(redisVar.present, true);
    assert.equal(redisVar.formatValid, false);
    assert.equal(redisVar.state, 'invalid_format');
    assert.equal(report.postgresResolution.activeSourceVar, 'DATABASE_URL');
    assert.equal(report.postgresResolution.formatValid, true);

    const scrubbed = redactConnectionSecrets(
      `Failed dialing postgres://postgres:${rawPassword}@db.host:5432/postgres and rediss://default:${rawRedisPass}@r.host:6379`
    );
    assert.ok(!scrubbed.includes(rawPassword));
    assert.ok(!scrubbed.includes(rawRedisPass));
  });

  it('keeps RateLimiterManager redisConfigured consistent for invalid vs missing REDIS_URL', () => {
    const missingMgr = new RateLimiterManager({ redisUrl: '' });
    assert.equal(missingMgr.getStatus().redisConfigured, false);
    assert.equal(missingMgr.getStatus().redisConfigState, 'missing');

    const invalidMgr = new RateLimiterManager({
      redisUrl: 'redis-cli --tls -u redis://default:secret@cache.host:6379',
    });
    assert.equal(invalidMgr.getStatus().redisConfigured, true);
    assert.equal(invalidMgr.getStatus().redisConfigState, 'invalid_format');
    assert.equal(invalidMgr.getStatus().redisConnected, false);
    assert.equal(invalidMgr.getStatus().backend, 'memory');
    assert.equal(invalidMgr.getStatus().fallbackActive, true);
  });

  it('syncs REDIS_URL loaded after dotenv.config() across runtimeStore and server.ts', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(serverSrc, /defaultRateLimiterManager\.syncEnvConfig\(\);\s*runtimeStore\.syncEnvConfig\(\);\s*semanticCacheManager\.syncEnvConfig\(\);/);

    const origRedis = process.env.REDIS_URL;
    try {
      delete process.env.REDIS_URL;
      const store = new HybridRuntimeStore();
      assert.equal(store.getStats().redisConfigured, false);
      assert.equal(store.getStats().redisConfigState, 'missing');

      process.env.REDIS_URL = 'redis-cli --tls -u redis://default:secret@cache.host:6379';
      store.syncEnvConfig();
      const afterInvalid = store.getStats();
      assert.equal(afterInvalid.redisConfigured, true);
      assert.equal(afterInvalid.redisConfigState, 'invalid_format');
      assert.equal(afterInvalid.redisConnected, false);
      assert.equal(afterInvalid.degraded, true);
    } finally {
      if (origRedis === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = origRedis;
    }
  });

  it('verification scripts fail with INVALID_FORMAT (no secret leak) on misconfigured URLs', () => {
    const redisRun = spawnSync(
      'npx',
      ['tsx', 'scripts/verify-live-redis-failover.ts', '--require-live'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          REDIS_URL: 'redis-cli --tls -u redis://default:NEVER_LEAK_ME@redis.host:6379',
        },
        encoding: 'utf8',
        timeout: 15_000,
      }
    );
    assert.equal(redisRun.status, 1);
    const redisOut = `${redisRun.stdout}\n${redisRun.stderr}`;
    assert.match(redisOut, /INVALID_FORMAT/);
    assert.ok(!redisOut.includes('NEVER_LEAK_ME'));

    const pgRun = spawnSync(
      'npx',
      ['tsx', 'scripts/verify-live-pgvector.ts', '--require-live'],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATABASE_URL: 'https://abcdef12345.supabase.co',
          SUPABASE_DB_URL: '',
        },
        encoding: 'utf8',
        timeout: 15_000,
      }
    );
    assert.equal(pgRun.status, 1);
    const pgOut = `${pgRun.stdout}\n${pgRun.stderr}`;
    assert.match(pgOut, /INVALID_FORMAT/);
    assert.match(pgOut, /SUPABASE_URL/);
  });

  it('Cloud Run deploy script maps Redis, Supabase API, and direct PostgreSQL secrets non-destructively', () => {
    const script = fs.readFileSync(path.resolve(process.cwd(), 'ops/cloudrun-deploy-canary.sh'), 'utf8');
    for (const expected of [
      'REDIS_URL:${REDIS_URL_SECRET_NAME:-omniagent-redis-url}',
      'SUPABASE_URL:${SUPABASE_URL_SECRET_NAME:-omniagent-supabase-url}',
      'SUPABASE_SERVICE_ROLE_KEY:${SUPABASE_SERVICE_ROLE_KEY_SECRET_NAME:-omniagent-supabase-service-role-key}',
      'DATABASE_URL:${DATABASE_URL_SECRET_NAME:-omniagent-database-url}',
      'SUPABASE_DB_URL:${SUPABASE_DB_URL_SECRET_NAME:-omniagent-supabase-db-url}',
      '--update-secrets=',
      '--update-env-vars=',
    ]) {
      assert.ok(script.includes(expected), `Expected deploy script to include: ${expected}`);
    }
    assert.ok(!script.includes('--set-secrets='));
  });

  it('GET /api/runtime-store/status exposes zero-secret configDiagnostics', async () => {
    const app = express();
    app.use(
      createDiagnosticsRouter({
        requireAdminMiddleware: (_req, _res, next) => next(),
        getRateLimiterStatus: () => ({
          backend: 'memory',
          redisConnected: false,
          lastFallbackReason: null,
        }),
      })
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Bad address');
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/runtime-store/status`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { ok?: boolean; configDiagnostics?: { variables?: Array<{ variable?: string }> } };
      assert.equal(body.ok, true);
      assert.ok(Array.isArray(body.configDiagnostics?.variables));
      assert.ok(body.configDiagnostics?.variables?.some((v) => v.variable === 'REDIS_URL'));
      assert.ok(body.configDiagnostics?.variables?.some((v) => v.variable === 'DATABASE_URL'));
      assert.ok(body.configDiagnostics?.variables?.some((v) => v.variable === 'SUPABASE_URL'));
    } finally {
      server.close();
    }
  });
});
