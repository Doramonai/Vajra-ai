/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R3 Multi-Instance Redis Coordination & Outage Recovery Test Suite
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { RateLimiterManager, type RedisClientLike } from '../src/lib/rateLimiter.ts';

class SharedRedisStoreBackend {
  public failAllCommands = false;
  public readonly store = new Map<string, { count: number; expiresAt: number }>();
}

class InstanceRedisClient extends EventEmitter implements RedisClientLike {
  public status: string = 'ready';
  private readonly shared: SharedRedisStoreBackend;

  constructor(shared: SharedRedisStoreBackend) {
    super();
    this.shared = shared;
  }

  public defineCommand(name: string): void {
    if (name === 'rlflxIncr') {
      (this as any).rlflxIncr = async (arg0: any, ...rest: any[]) => {
        if (this.shared.failAllCommands || this.status !== 'ready') {
          throw new Error('ECONNREFUSED Redis unreachable');
        }
        const params = Array.isArray(arg0) ? arg0 : [arg0, ...rest];
        const [key, deltaStr, durationSecStr] = params;
        const now = Date.now();
        const delta = Math.max(1, Number(deltaStr) || 1);
        const durationMs = Math.max(1000, (Number(durationSecStr) || 60) * 1000);
        const existing = this.shared.store.get(String(key));
        if (!existing || existing.expiresAt <= now) {
          const entry = { count: delta, expiresAt: now + durationMs };
          this.shared.store.set(String(key), entry);
          return [entry.count, durationMs];
        }
        existing.count += delta;
        return [existing.count, Math.max(1, existing.expiresAt - now)];
      };
    }
  }

  public async quit(): Promise<'OK'> {
    this.status = 'end';
    return 'OK';
  }
}

describe('R3: Multi-Instance Redis Distributed Rate Limiting', () => {
  const silentLog = {
    info: () => {},
    warn: () => {},
    error: () => {},
  };

  it('enforces a shared global quota across 3 concurrent instances via Redis', async () => {
    const sharedBackend = new SharedRedisStoreBackend();
    const instances = [0, 1, 2].map(
      () =>
        new RateLimiterManager({
          redisUrl: 'redis://cluster.internal:6379',
          redisClient: new InstanceRedisClient(sharedBackend),
          distributedDeployment: true,
          log: silentLog,
        })
    );

    // Total limit = 6 across 3 independent node instances
    const outcomes = await Promise.all(
      Array.from({ length: 9 }, (_, i) => instances[i % 3].consume('burst', 'ip:203.0.113.9', 6))
    );

    const allowedCount = outcomes.filter((o) => o.allowed).length;
    const blockedCount = outcomes.filter((o) => !o.allowed).length;

    assert.equal(allowedCount, 6, 'Exactly 6 requests should succeed across all 3 instances');
    assert.equal(blockedCount, 3, 'Remaining 3 requests must be rejected globally across instances');
    assert.ok(outcomes.every((o) => o.backend === 'redis'));
  });

  it('keeps distinct key tiers isolated across shared Redis and recovers seamlessly after outage', async () => {
    const sharedBackend = new SharedRedisStoreBackend();
    const clientA = new InstanceRedisClient(sharedBackend);
    const clientB = new InstanceRedisClient(sharedBackend);

    const nodeA = new RateLimiterManager({
      redisUrl: 'redis://cluster.internal:6379',
      redisClient: clientA,
      distributedDeployment: true,
      failClosedOnOutage: false,
      log: silentLog,
    });
    const nodeB = new RateLimiterManager({
      redisUrl: 'redis://cluster.internal:6379',
      redisClient: clientB,
      distributedDeployment: true,
      failClosedOnOutage: false,
      log: silentLog,
    });

    // Exhaust 'burst' limit=2 on user-1 across nodeA + nodeB
    assert.equal((await nodeA.consume('burst', 'user-1', 2)).allowed, true);
    assert.equal((await nodeB.consume('burst', 'user-1', 2)).allowed, true);
    assert.equal((await nodeA.consume('burst', 'user-1', 2)).allowed, false);

    // 'expensive_ai_auth' tier for the same user must remain independent
    const aiRes = await nodeB.consume('expensive_ai_auth', 'user-1', 2);
    assert.equal(aiRes.allowed, true);
    assert.equal(aiRes.backend, 'redis');

    // Simulate transient Redis outage -> observable memory fallback -> restore
    sharedBackend.failAllCommands = true;
    clientA.status = 'reconnecting';
    clientB.status = 'reconnecting';
    const fallbackRes = await nodeA.consume('global', 'user-1', 5);
    assert.equal(fallbackRes.backend, 'memory');
    assert.equal(fallbackRes.fallbackActive, true);

    sharedBackend.failAllCommands = false;
    clientA.status = 'ready';
    clientB.status = 'ready';
    clientA.emit('ready');
    clientB.emit('ready');
    const recoveredRes = await nodeA.consume('global', 'user-1', 5);
    assert.equal(recoveredRes.backend, 'redis');
    assert.equal(recoveredRes.fallbackActive, false);
  });
});
