/**
 * Live Redis Multi-Instance & Failover Verification Script
 *
 * Usage:
 *   REDIS_URL="redis://127.0.0.1:6379" npm run verify:live-redis
 *   REDIS_URL="..." npm run verify:live-redis -- --require-live
 *
 * Validates against a real Redis server:
 *   1. Health reports `redisConnected: true` and `activeDurability: 'distributed_redis'`
 *   2. Atomic `setIfNotExists` mutual exclusion across 2 independent HybridRuntimeStore instances
 *   3. Optimistic `compareAndSwap` + fenced `deleteIfMatch`
 *   4. Cross-instance HMAC tool confirmation token replay blocking
 *   5. Outage / unreachable Redis fallback reports degraded non-Redis durability honestly
 */

import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Redis from 'ioredis';
import { HybridRuntimeStore } from '../src/server/state/runtimeStore.ts';
import {
  issueToolConfirmationToken,
  verifyToolConfirmationTokenDistributed,
} from '../src/lib/toolSecurity.ts';
import { redactConnectionSecrets, validateRedisUrl } from '../src/lib/datastoreConfig.ts';

const requireLive = process.argv.includes('--require-live');
const rawRedisUrl = String(process.env.REDIS_URL || '');
const redisCheck = validateRedisUrl(rawRedisUrl);
const redisUrl = redisCheck.normalizedUrl;

async function waitForRedisHealth(store: HybridRuntimeStore, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = await store.checkHealth();
    if (h.redisConnected) return h;
    await new Promise((r) => setTimeout(r, 200));
  }
  return await store.checkHealth();
}

async function main() {
  if (!redisCheck.present && redisCheck.state !== 'arcjet_redirected') {
    const msg = '[redis-failover-verify] MISSING — REDIS_URL is not configured in this environment.';
    if (requireLive) {
      console.error(`${msg} (--require-live set)`);
      process.exit(1);
    }
    console.log(msg);
    process.exit(0);
  }

  if (!redisCheck.valid) {
    const msg = `[redis-failover-verify] INVALID_FORMAT — ${redisCheck.reason || 'REDIS_URL is invalid'} (state=${redisCheck.state}).`;
    console.error(msg);
    process.exit(1);
  }

  const runId = crypto.randomBytes(6).toString('hex');
  const redisA = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 4000,
    lazyConnect: false,
  });
  const redisB = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 4000,
    lazyConnect: false,
  });
  const deadRedis = new Redis('redis://127.0.0.1:6399', {
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    connectTimeout: 1000,
    retryStrategy: () => null,
    lazyConnect: false,
  });
  // Suppress expected connection errors on the intentional outage probe
  deadRedis.on('error', () => {});

  const storeA = new HybridRuntimeStore({ redisClient: redisA });
  const storeB = new HybridRuntimeStore({ redisClient: redisB });
  const degradedStore = new HybridRuntimeStore({ redisClient: deadRedis });
  const lockKey = `verify:lock:${runId}`;

  try {
    console.log('[redis-failover-verify] 1/5 Checking live Redis health on two instances...');
    const healthA = await waitForRedisHealth(storeA);
    const healthB = await waitForRedisHealth(storeB);
    assert.equal(healthA.redisConnected, true, 'Instance A failed to connect to live Redis');
    assert.equal(healthB.redisConnected, true, 'Instance B failed to connect to live Redis');
    assert.equal(healthA.backend, 'redis');

    console.log('[redis-failover-verify] 2/5 Verifying atomic setIfNotExists mutual exclusion across instances...');
    const [acqA, acqB] = await Promise.all([
      storeA.setIfNotExists<string>(lockKey, 'owner-A', 30),
      storeB.setIfNotExists<string>(lockKey, 'owner-B', 30),
    ]);
    assert.equal(
      Number(acqA.acquired) + Number(acqB.acquired),
      1,
      `Expected exactly 1 winner under concurrent SET NX, got A=${acqA.acquired} B=${acqB.acquired}`
    );
    const winnerStore = acqA.acquired ? storeA : storeB;
    const winnerVal = acqA.acquired ? 'owner-A' : 'owner-B';

    console.log('[redis-failover-verify] 3/5 Verifying CAS and fenced deleteIfMatch...');
    const casBad = await winnerStore.compareAndSwap<string>(
      lockKey,
      (cur) => cur === 'wrong-owner',
      'owner-C',
      30
    );
    assert.equal(casBad.swapped, false, 'CAS must reject mismatched owner value');
    const casGood = await winnerStore.compareAndSwap<string>(
      lockKey,
      (cur) => cur === winnerVal,
      'owner-C',
      30
    );
    assert.equal(casGood.swapped, true, 'CAS must succeed when expected value matches');
    const delBad = await winnerStore.deleteIfMatch<string>(lockKey, (cur) => cur === winnerVal);
    assert.equal(delBad, false, 'Fenced delete must reject stale owner value');
    const delGood = await winnerStore.deleteIfMatch<string>(lockKey, (cur) => cur === 'owner-C');
    assert.equal(delGood, true, 'Fenced delete must remove matching owner value');

    console.log('[redis-failover-verify] 4/5 Verifying cross-instance HMAC tool confirmation replay block...');
    process.env.TOOL_CONFIRMATION_SECRET =
      process.env.TOOL_CONFIRMATION_SECRET || `verify-hmac-secret-${runId}-${crypto.randomBytes(16).toString('hex')}`;
    const issued = issueToolConfirmationToken({
      uid: 'verify-user-1',
      toolName: 'sensitive_system_action',
      args: { action: 'reboot_preview' },
      ttlMs: 60_000,
    });
    const firstCheck = await verifyToolConfirmationTokenDistributed(
      issued,
      {
        uid: 'verify-user-1',
        toolName: 'sensitive_system_action',
        args: { action: 'reboot_preview' },
      },
      storeA
    );
    assert.equal(firstCheck.valid, true, 'First redemption on instance A must succeed');
    const replayCheck = await verifyToolConfirmationTokenDistributed(
      issued,
      {
        uid: 'verify-user-1',
        toolName: 'sensitive_system_action',
        args: { action: 'reboot_preview' },
      },
      storeB
    );
    assert.equal(replayCheck.valid, false, 'Replay on instance B must be blocked via shared Redis');

    console.log('[redis-failover-verify] 5/5 Verifying degraded failover reports non-Redis durability honestly...');
    const writeRes = await degradedStore.setWithStatus(`verify:failover:${runId}`, 'val', 10);
    assert.notEqual(
      writeRes.durability,
      'distributed_redis',
      'Degraded store MUST NEVER report distributed_redis durability when Redis is unreachable'
    );
    assert.equal(writeRes.distributed, false, 'Degraded write must report distributed=false when Redis is unreachable');
    assert.equal(degradedStore.getStats().degraded, true, 'Degraded store must set degraded=true when Redis is unreachable');

    console.log('[redis-failover-verify] PASS:', JSON.stringify({
      ok: true,
      redisConnected: true,
      atomicLockSingleWinner: true,
      casAndFencedDelete: true,
      crossInstanceReplayBlocked: true,
      degradedFallbackDurability: writeRes.durability,
    }));
  } finally {
    await storeA.delete(lockKey).catch(() => {});
    await Promise.allSettled([storeA.close(), storeB.close(), degradedStore.close()]);
  }
}

main().catch((err) => {
  console.error('[redis-failover-verify] CONNECTION_FAILED:', redactConnectionSecrets(err?.message || err));
  process.exit(1);
});
