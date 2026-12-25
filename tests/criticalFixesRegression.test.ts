/**
 * Critical Engineering Error Fix Regression Suite
 *
 * Covers deterministic unit & integration regression tests for:
 * 1. SSRF / DNS Rebinding IP pinning, Host/SNI preservation & IPv4/IPv6 blocking
 * 2. WebSocket Auth & Guest Connection Limits / Cleanup / Malformed & Expired Token rejection
 * 3. Redis Rate Limiter Dependency, Observable Fallback, Fail-Closed & Multi-Instance behavior
 * 4. Circuit Breaker HALF_OPEN Recovery, Read-Only isOpen(), Probe Concurrency & opossum Sync
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { io as ioClient } from 'socket.io-client';
import {
  isPrivateOrDisallowedIp,
  safeFetchPublicUrl,
} from '../src/lib/securityShield.ts';
import {
  RateLimiterManager,
  applyRateLimitHeaders,
  type RedisClientLike,
} from '../src/lib/rateLimiter.ts';
import { ProviderCircuitBreaker } from '../src/lib/circuitBreaker.ts';
import { validateLiveWsClientMessage } from '../src/lib/liveWsProtocol.ts';
import {
  server,
  resetRateLimitsForTests,
  getLiveWsSecurityStateForTests,
} from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';

// ---------------------------------------------------------------------------
// 1. SSRF / DNS Rebinding Protection
// ---------------------------------------------------------------------------
describe('1. SSRF & DNS Rebinding Protection Regression Suite', () => {
  it('blocks private, loopback, link-local, metadata, CGNAT, and reserved IPv4 & IPv6 ranges while permitting public IPs', () => {
    const disallowedIps = [
      // IPv4
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '192.0.2.1',
      '198.18.0.1',
      '224.0.0.1',
      // IPv6
      '::1',
      '::',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1ff:fe23:4567:890a',
      'fec0::1',
      'ff02::1',
      '2001:db8::1',
      '2001::1',
      '2002:c0a8:101::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.5',
      '::ffff:7f00:1',
      '::127.0.0.1',
      '64:ff9b::10.0.0.1',
    ];

    for (const ip of disallowedIps) {
      assert.equal(isPrivateOrDisallowedIp(ip), true, `Expected IP "${ip}" to be blocked`);
    }

    const publicIps = ['93.184.216.34', '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2001:4860:4860::8888'];
    for (const ip of publicIps) {
      assert.equal(isPrivateOrDisallowedIp(ip), false, `Expected public IP "${ip}" to be allowed`);
    }
  });

  it('pins outbound TCP socket to validated DNS IP, prevents 2nd-lookup DNS rebinding, and preserves Host + TLS servername', async () => {
    let dnsCalls = 0;
    type MockLookupEntry = { address: string; family: number };
    const capturedHttpRequests: Array<{
      hostname: string;
      hostHeader: string;
      lookupAddresses: Array<MockLookupEntry | MockLookupEntry[]>;
    }> = [];
    const capturedHttpsRequests: Array<{
      hostname: string;
      servername: string;
      hostHeader: string;
      lookupAddresses: Array<MockLookupEntry | MockLookupEntry[]>;
    }> = [];

    // Rebinding mock: 1st call returns safe public IP 93.184.216.34;
    // any unsafe 2nd DNS call would return 127.0.0.1 (rebind attack).
    const rebindingDnsLookupFn = async () => {
      dnsCalls += 1;
      if (dnsCalls === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '127.0.0.1', family: 4 }];
    };

    type MockLookupFn = (
      hostname: string,
      opts: { all?: boolean },
      cb: (err: Error | null, recordsOrAddr: MockLookupEntry[] | string, fam?: number) => void
    ) => void;
    type MockReqOptions = {
      hostname: string;
      servername?: string;
      headers?: { host?: string };
      lookup?: MockLookupFn;
    };
    type MockResponseStream = PassThrough & {
      statusCode: number;
      statusMessage: string;
      headers: Record<string, string>;
    };
    type MockRequestEmitter = EventEmitter & {
      destroy: () => void;
      end: () => void;
    };
    type SafeFetchHttpImpl = NonNullable<NonNullable<Parameters<typeof safeFetchPublicUrl>[2]>['httpRequestImpl']>;
    type SafeFetchHttpsImpl = NonNullable<NonNullable<Parameters<typeof safeFetchPublicUrl>[2]>['httpsRequestImpl']>;

    const makeMockNodeTransport = (isHttps: boolean) => {
      return (reqOptions: MockReqOptions, cb: (res: MockResponseStream) => void) => {
        const lookupAddresses: Array<MockLookupEntry | MockLookupEntry[]> = [];
        const resolveFromPinnedLookup = () =>
          new Promise<void>((resolve, reject) => {
            if (typeof reqOptions.lookup !== 'function') {
              reject(new Error('Expected pinned lookup function on outbound transport'));
              return;
            }
            const lookup = reqOptions.lookup;
            // Test both `{ all: true }` (Node 20+ net.connect) and single-address lookup modes
            lookup(reqOptions.hostname, { all: true }, (err, records) => {
              if (err) return reject(err);
              lookupAddresses.push(records as MockLookupEntry[]);
              lookup(reqOptions.hostname, {}, (err2, addr, fam) => {
                if (err2) return reject(err2);
                lookupAddresses.push({ address: String(addr), family: Number(fam) });
                resolve();
              });
            });
          });

        const emitter = new EventEmitter() as MockRequestEmitter;
        emitter.destroy = () => {};
        emitter.end = () => {
          resolveFromPinnedLookup()
            .then(() => {
              if (isHttps) {
                capturedHttpsRequests.push({
                  hostname: reqOptions.hostname,
                  servername: reqOptions.servername || '',
                  hostHeader: reqOptions.headers?.host || '',
                  lookupAddresses,
                });
              } else {
                capturedHttpRequests.push({
                  hostname: reqOptions.hostname,
                  hostHeader: reqOptions.headers?.host || '',
                  lookupAddresses,
                });
              }

              const mockRes = new PassThrough() as MockResponseStream;
              mockRes.statusCode = 200;
              mockRes.statusMessage = 'OK';
              mockRes.headers = { 'content-type': 'text/plain' };
              cb(mockRes);
              mockRes.end('pinned-ip-ok');
            })
            .catch((err) => emitter.emit('error', err));
        };
        return emitter;
      };
    };

    const httpRes = await safeFetchPublicUrl(
      'http://rebind-target.example.com/resource',
      {},
      {
        dnsLookupFn: rebindingDnsLookupFn,
        httpRequestImpl: makeMockNodeTransport(false) as unknown as SafeFetchHttpImpl,
      }
    );
    assert.equal(await httpRes.text(), 'pinned-ip-ok');
    assert.equal(dnsCalls, 1, 'DNS must be resolved once per hop and socket pinned without re-querying');
    assert.equal(capturedHttpRequests.length, 1);
    assert.equal(capturedHttpRequests[0].hostHeader, 'rebind-target.example.com');
    assert.deepEqual(capturedHttpRequests[0].lookupAddresses[0], [{ address: '93.184.216.34', family: 4 }]);
    assert.deepEqual(capturedHttpRequests[0].lookupAddresses[1], { address: '93.184.216.34', family: 4 });

    // Reset DNS call counter and verify HTTPS preserves SNI servername + Host header with custom port
    dnsCalls = 0;
    const httpsRes = await safeFetchPublicUrl(
      'https://tls-pinned.example.com:8443/secure',
      {},
      {
        dnsLookupFn: rebindingDnsLookupFn,
        httpsRequestImpl: makeMockNodeTransport(true) as unknown as SafeFetchHttpsImpl,
      }
    );
    assert.equal(await httpsRes.text(), 'pinned-ip-ok');
    assert.equal(dnsCalls, 1, 'HTTPS hop must resolve DNS once and pin socket');
    assert.equal(capturedHttpsRequests.length, 1);
    assert.equal(capturedHttpsRequests[0].servername, 'tls-pinned.example.com');
    assert.equal(capturedHttpsRequests[0].hostHeader, 'tls-pinned.example.com:8443');
    assert.deepEqual(capturedHttpsRequests[0].lookupAddresses[1], { address: '93.184.216.34', family: 4 });
  });

  it('never connects to a real loopback trap server on redirect DNS rebinding or direct 127.0.0.1 target', async () => {
    let trapHits = 0;
    const trapServer = http.createServer((_req, res) => {
      trapHits += 1;
      res.writeHead(200);
      res.end('SECRET_INTERNAL_TRAP');
    });
    await new Promise<void>((resolve) => trapServer.listen(0, '127.0.0.1', resolve));
    const trapPort = (trapServer.address() as AddressInfo).port;

    try {
      await assert.rejects(
        () =>
          safeFetchPublicUrl(`http://127.0.0.1:${trapPort}/admin`, {}, {}),
        /private|loopback|disallowed|Blocked/i
      );
      assert.equal(trapHits, 0, 'Loopback trap server must never receive a connection');

      // Hop 0 succeeds against mock public IP -> 302 redirect to hostname that resolves to 127.0.0.1 -> must fail closed
      let hopDns = 0;
      await assert.rejects(
        () =>
          safeFetchPublicUrl(
            'http://hop0.example.com/start',
            {},
            {
              dnsLookupFn: async (host: string) => {
                hopDns += 1;
                if (host === 'hop0.example.com') {
                  return [{ address: '93.184.216.34', family: 4 }];
                }
                return [{ address: '127.0.0.1', family: 4 }];
              },
              httpRequestImpl: ((_opts: unknown, cb: (res: PassThrough & { statusCode?: number; statusMessage?: string; headers?: Record<string, string> }) => void) => {
                const emitter = new EventEmitter() as EventEmitter & { destroy: () => void; end: () => void };
                emitter.destroy = () => {};
                emitter.end = () => {
                  const res = new PassThrough() as PassThrough & {
                    statusCode?: number;
                    statusMessage?: string;
                    headers?: Record<string, string>;
                  };
                  res.statusCode = 302;
                  res.statusMessage = 'Found';
                  res.headers = { location: `http://rebind-internal.example.com:${trapPort}/secret` };
                  cb(res);
                  res.end();
                };
                return emitter;
              }) as unknown as NonNullable<NonNullable<Parameters<typeof safeFetchPublicUrl>[2]>['httpRequestImpl']>,
            }
          ),
        /private|loopback|disallowed|Blocked/i
      );
      assert.ok(hopDns >= 2);
      assert.equal(trapHits, 0, 'Redirect DNS rebind to loopback must never open socket to trap server');
    } finally {
      await new Promise<void>((resolve) => trapServer.close(() => resolve()));
    }
  });
});

// ---------------------------------------------------------------------------
// 2. WebSocket Authentication & Guest Limits
// ---------------------------------------------------------------------------
describe('2. WebSocket Auth, Guest Limits & Cleanup Regression Suite', () => {
  let baseUrl = '';
  let wsBaseUrl = '';

  const TOKENS = {
    valid: 'regression-valid-firebase-token-0001',
    invalid: 'regression-invalid-firebase-token-9999',
    expired: 'regression-expired-firebase-token-0000',
  };

  type WsMessageShape = {
    error?: { errorCategory?: string; message?: string };
    errorCategory?: string;
    [key: string]: unknown;
  };

  async function waitForWsClose(ws: WebSocket): Promise<{ code: number; messages: WsMessageShape[] }> {
    const messages: WsMessageShape[] = [];
    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(data.toString()) as WsMessageShape);
      } catch {
        // ignore non-json
      }
    });
    const code = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), 5000);
      ws.once('close', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
      ws.once('error', () => {
        // close event still fires on failed connections
      });
    });
    return { code, messages };
  }

  async function waitForWsOpenAndReady(ws: WebSocket): Promise<WsMessageShape[]> {
    const messages: WsMessageShape[] = [];
    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(data.toString()) as WsMessageShape);
      } catch {
        // ignore
      }
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS open')), 5000);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    // Wait slightly for liveReady / auth status check
    await new Promise((r) => setTimeout(r, 60));
    return messages;
  }

  before(async () => {
    resetRateLimitsForTests();
    setFirebaseTokenVerifierForTests(async (rawToken: string) => {
      if (rawToken === TOKENS.valid) {
        return {
          uid: 'ws-regression-uid-1',
          email: 'ws-reg@example.com',
          emailVerified: true,
          claims: {},
        };
      }
      if (rawToken === TOKENS.expired) {
        const err = new Error('Firebase ID token has expired.') as Error & { code?: string };
        err.code = 'auth/id-token-expired';
        throw err;
      }
      const err = new Error('Invalid Firebase ID token') as Error & { code?: string };
      err.code = 'auth/invalid-id-token';
      throw err;
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setFirebaseTokenVerifierForTests(null);
    resetRateLimitsForTests();
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  });

  it('rejects malformed start authToken values in protocol validator without silent guest fallback', () => {
    const emptyStr = validateLiveWsClientMessage({ type: 'start', authToken: '   ' });
    assert.equal(emptyStr.ok, true);
    if (emptyStr.ok && emptyStr.message.type === 'start') {
      assert.equal(emptyStr.message.hasMalformedAuthToken, true);
      assert.equal(emptyStr.message.authToken, undefined);
    }

    const numericToken = validateLiveWsClientMessage({ type: 'start', authToken: 12345 });
    assert.equal(numericToken.ok, true);
    if (numericToken.ok && numericToken.message.type === 'start') {
      assert.equal(numericToken.message.hasMalformedAuthToken, true);
    }

    const validGuestStart = validateLiveWsClientMessage({ type: 'start', voice: 'Puck' });
    assert.equal(validGuestStart.ok, true);
    if (validGuestStart.ok && validGuestStart.message.type === 'start') {
      assert.equal(Boolean(validGuestStart.message.hasMalformedAuthToken), false);
    }
  });

  it('immediately rejects invalid, expired, and malformed upgrade tokens with 4001 without consuming guest slots', async () => {
    const badUrls = [
      `${wsBaseUrl}/live-ws?token=${encodeURIComponent(TOKENS.invalid)}`,
      `${wsBaseUrl}/live-ws?token=${encodeURIComponent(TOKENS.expired)}`,
      `${wsBaseUrl}/live-ws?token=`,
      `${wsBaseUrl}/live-ws?token=abc`, // short malformed token
    ];

    for (const url of badUrls) {
      const ws = new WebSocket(url);
      const { code, messages } = await waitForWsClose(ws);
      assert.equal(code, 4001, `Expected 4001 close for URL ${url}, got ${code}`);
      assert.ok(
        messages.some((m) => (m?.error?.errorCategory || m?.errorCategory) === 'FIREBASE_AUTH_ERROR'),
        `Expected FIREBASE_AUTH_ERROR payload for ${url}, got ${JSON.stringify(messages)}`
      );
      const state = getLiveWsSecurityStateForTests();
      assert.equal(Object.keys(state.guestSessionsByIp).length, 0, 'Rejected token must never consume a guest slot');
      assert.equal(Object.keys(state.totalConnectionsByIp).length, 0, 'Connection counters must clean up after 4001 close');
    }
  });

  it('rejects invalid/expired/malformed start-frame authToken without downgrading to guest', async () => {
    for (const startPayload of [
      { type: 'start', authToken: TOKENS.invalid },
      { type: 'start', authToken: TOKENS.expired },
      { type: 'start', authToken: '' },
      { type: 'start', authToken: 99999 },
    ]) {
      const ws = new WebSocket(`${wsBaseUrl}/live-ws`);
      await waitForWsOpenAndReady(ws);
      const closePromise = waitForWsClose(ws);
      ws.send(JSON.stringify(startPayload));
      const { code, messages } = await closePromise;
      assert.equal(code, 4001, `Expected 4001 close for malformed/invalid start authToken: ${JSON.stringify(startPayload)}`);
      assert.ok(messages.some((m) => (m?.error?.errorCategory || m?.errorCategory) === 'FIREBASE_AUTH_ERROR'));

      await new Promise((r) => setTimeout(r, 40));
      const state = getLiveWsSecurityStateForTests();
      assert.equal(Object.keys(state.guestSessionsByIp).length, 0, 'Rejected start authToken must release guest counters cleanly');
    }
  });

  it('enforces valid guest session concurrency limits (2 per IP), blocks 3rd bypass attempt with 4029, and cleans up on close', async () => {
    const stateLimits = getLiveWsSecurityStateForTests();
    const maxGuests = stateLimits.maxGuestPerIp;
    assert.equal(maxGuests, 2);

    const openGuests: WebSocket[] = [];
    try {
      for (let i = 0; i < maxGuests; i++) {
        const ws = new WebSocket(`${wsBaseUrl}/live-ws`);
        await waitForWsOpenAndReady(ws);
        openGuests.push(ws);
      }

      const activeState = getLiveWsSecurityStateForTests();
      assert.equal(activeState.guestSessionsByIp['127.0.0.1'], maxGuests);

      // 3rd concurrent guest connection must be rejected with 4029
      const excessGuest = new WebSocket(`${wsBaseUrl}/live-ws`);
      const { code, messages } = await waitForWsClose(excessGuest);
      assert.equal(code, 4029);
      assert.ok(messages.some((m) => /Too many concurrent guest/i.test(String(m?.error?.message || ''))));

      // Spoofed auth token must STILL fail 4001, never bypassing into guest or remaining open
      const spoofedAtLimit = new WebSocket(`${wsBaseUrl}/live-ws?token=${encodeURIComponent(TOKENS.invalid)}`);
      const spoofResult = await waitForWsClose(spoofedAtLimit);
      assert.equal(spoofResult.code, 4001);
    } finally {
      for (const ws of openGuests) {
        const closed = new Promise<void>((resolve) => {
          if (ws.readyState === WebSocket.CLOSED) return resolve();
          ws.once('close', () => resolve());
        });
        ws.close();
        await closed;
      }
    }

    await new Promise((r) => setTimeout(r, 50));
    const afterCleanup = getLiveWsSecurityStateForTests();
    assert.equal(afterCleanup.guestSessionsByIp['127.0.0.1'] || 0, 0, 'All guest counters must clean up to 0 on disconnect');
    assert.equal(afterCleanup.totalConnectionsByIp['127.0.0.1'] || 0, 0, 'All IP connection counters must clean up to 0');
  });

  it('rejects invalid/expired Socket.IO tokens in handshake middleware and cleans up valid user sessions on disconnect', async () => {
    const invalidSocket = ioClient(baseUrl, {
      auth: { token: TOKENS.expired },
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
    });
    const authErr = await new Promise<Error>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Expected Socket.IO connect_error')), 4000);
      invalidSocket.once('connect', () => {
        clearTimeout(timer);
        reject(new Error('Expired Socket.IO token should not connect'));
      });
      invalidSocket.once('connect_error', (err) => {
        clearTimeout(timer);
        resolve(err);
      });
    });
    invalidSocket.disconnect();
    assert.match(authErr.message, /Authentication|expired/i);

    const validSocket = ioClient(baseUrl, {
      auth: { token: TOKENS.valid },
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for valid Socket.IO connect')), 4000);
      validSocket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      validSocket.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(getLiveWsSecurityStateForTests().sioSessionsByUser['ws-regression-uid-1'], 1);
    validSocket.disconnect();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(getLiveWsSecurityStateForTests().sioSessionsByUser['ws-regression-uid-1'] || 0, 0);
  });
});

// ---------------------------------------------------------------------------
// 3. Redis Rate Limiter Reliability & Observability
// ---------------------------------------------------------------------------
class SharedMockRedisClient extends EventEmitter implements RedisClientLike {
  public status: string = 'ready';
  public failAllCommands = false;
  private readonly store = new Map<string, { count: number; expiresAt: number }>();

  public defineCommand(name: string): void {
    if (name === 'rlflxIncr') {
      (this as unknown as { rlflxIncr: (arg0: unknown, ...rest: unknown[]) => Promise<[number, number]> }).rlflxIncr = async (
        arg0: unknown,
        ...rest: unknown[]
      ) => {
        if (this.failAllCommands || this.status !== 'ready') {
          throw new Error('ECONNREFUSED Redis unreachable');
        }
        const params = Array.isArray(arg0) ? arg0 : [arg0, ...rest];
        const [key, deltaStr, durationSecStr] = params;
        const now = Date.now();
        const delta = Math.max(1, Number(deltaStr) || 1);
        const durationMs = Math.max(1000, (Number(durationSecStr) || 60) * 1000);
        const existing = this.store.get(String(key));
        if (!existing || existing.expiresAt <= now) {
          const entry = { count: delta, expiresAt: now + durationMs };
          this.store.set(String(key), entry);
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

describe('3. Redis Rate Limiter Reliability & Observability Regression Suite', () => {
  it('coordinates distributed rate-limit counters across two instances when Redis is available', async () => {
    const sharedRedis = new SharedMockRedisClient();
    const logs: Array<{ level: string; msg: string; obj: unknown }> = [];
    const mockLog = {
      info: (obj: unknown, msg: string) => logs.push({ level: 'info', msg, obj }),
      warn: (obj: unknown, msg: string) => logs.push({ level: 'warn', msg, obj }),
      error: (obj: unknown, msg: string) => logs.push({ level: 'error', msg, obj }),
    };

    const instanceA = new RateLimiterManager({
      redisUrl: 'redis://shared-redis:6379',
      redisClient: sharedRedis,
      distributedDeployment: true,
      log: mockLog,
    });
    const instanceB = new RateLimiterManager({
      redisUrl: 'redis://shared-redis:6379',
      redisClient: sharedRedis,
      distributedDeployment: true,
      log: mockLog,
    });

    assert.equal(instanceA.getStatus().backend, 'redis');
    assert.equal(instanceA.getStatus().fallbackActive, false);

    // Limit = 3 across BOTH instances combined
    const r1 = await instanceA.consume('burst', 'user:shared-ip', 3);
    const r2 = await instanceB.consume('burst', 'user:shared-ip', 3);
    const r3 = await instanceA.consume('burst', 'user:shared-ip', 3);
    const r4 = await instanceB.consume('burst', 'user:shared-ip', 3);

    assert.equal(r1.allowed, true);
    assert.equal(r1.backend, 'redis');
    assert.equal(r2.allowed, true);
    assert.equal(r2.backend, 'redis');
    assert.equal(r3.allowed, true);
    assert.equal(r4.allowed, false, '4th request on instanceB must be blocked by shared Redis counter');
    assert.equal(r4.backend, 'redis');
    assert.equal(r4.remainingPoints, 0);
  });

  it('logs observable warnings, sets fallback headers, and recovers cleanly on Redis outage + restore; fails closed when strict mode is active', async () => {
    const redis = new SharedMockRedisClient();
    const logs: Array<{ level: string; msg: string; obj: unknown }> = [];
    const mockLog = {
      info: (obj: unknown, msg: string) => logs.push({ level: 'info', msg, obj }),
      warn: (obj: unknown, msg: string) => logs.push({ level: 'warn', msg, obj }),
      error: (obj: unknown, msg: string) => logs.push({ level: 'error', msg, obj }),
    };

    const mgr = new RateLimiterManager({
      redisUrl: 'redis://flaky-redis:6379',
      redisClient: redis,
      distributedDeployment: true,
      failClosedOnOutage: false,
      log: mockLog,
    });

    const okBeforeOutage = await mgr.consume('global', 'client-1', 5);
    assert.equal(okBeforeOutage.backend, 'redis');
    assert.equal(okBeforeOutage.fallbackActive, false);

    // Simulate Redis outage
    redis.failAllCommands = true;
    redis.status = 'reconnecting';
    const duringOutage = await mgr.consume('global', 'client-1', 5);
    assert.equal(duringOutage.allowed, true);
    assert.equal(duringOutage.backend, 'memory');
    assert.equal(duringOutage.fallbackActive, true, 'Outage fallback MUST be observable, never silently masked as redis');
    assert.match(duringOutage.fallbackReason || '', /ECONNREFUSED|unreachable/i);

    const headers: Record<string, string> = {};
    applyRateLimitHeaders({ setHeader: (k: string, v: string) => (headers[k] = v) }, duringOutage);
    assert.equal(headers['X-RateLimit-Backend'], 'memory-fallback');

    const statusDuringOutage = mgr.getStatus();
    assert.equal(statusDuringOutage.fallbackActive, true);
    assert.equal(statusDuringOutage.redisConnected, false);
    assert.ok(statusDuringOutage.distributedWarning, 'Distributed outage warning must be surfaced in status');
    assert.ok(logs.some((l) => l.level === 'warn' && /Redis unavailable/i.test(l.msg)));

    // Simulate Redis reconnect recovery
    redis.failAllCommands = false;
    redis.status = 'ready';
    redis.emit('ready');
    const afterRestore = await mgr.consume('global', 'client-1', 5);
    assert.equal(afterRestore.backend, 'redis');
    assert.equal(afterRestore.fallbackActive, false);
    assert.ok(logs.some((l) => l.level === 'info' && /restored distributed rate limiting/i.test(l.msg)));

    // Verify strict distributed fail-closed behavior during Redis outage
    const strictMgr = new RateLimiterManager({
      redisUrl: 'redis://strict-redis:6379',
      redisClient: new SharedMockRedisClient(),
      distributedDeployment: true,
      failClosedOnOutage: true,
      log: mockLog,
    });
    (strictMgr as unknown as { redisClient: { failAllCommands: boolean } }).redisClient.failAllCommands = true;
    const failClosedRes = await strictMgr.consume('burst', 'strict-user', 5);
    assert.equal(failClosedRes.allowed, false);
    assert.equal(failClosedRes.failClosed, true);
    assert.equal(failClosedRes.backend, 'redis_unavailable');
  });

  it('surfaces distributed deployment warnings when multiple instances lack Redis and highlights split-counter limits', async () => {
    const logsA: Array<{ level: string; msg: string }> = [];
    const logsB: Array<{ level: string; msg: string }> = [];

    const nodeA = new RateLimiterManager({
      redisUrl: '',
      distributedDeployment: true,
      failClosedOnOutage: false,
      log: {
        info: (_o, msg) => logsA.push({ level: 'info', msg }),
        warn: (_o, msg) => logsA.push({ level: 'warn', msg }),
        error: (_o, msg) => logsA.push({ level: 'error', msg }),
      },
    });
    const nodeB = new RateLimiterManager({
      redisUrl: '',
      distributedDeployment: true,
      failClosedOnOutage: false,
      log: {
        info: (_o, msg) => logsB.push({ level: 'info', msg }),
        warn: (_o, msg) => logsB.push({ level: 'warn', msg }),
        error: (_o, msg) => logsB.push({ level: 'error', msg }),
      },
    });

    assert.equal(nodeA.getStatus().fallbackActive, true);
    assert.ok(nodeA.getStatus().distributedWarning?.includes('NOT shared across instances'));
    assert.ok(logsA.some((l) => (l.level === 'warn' || l.level === 'error') && /Distributed deployment detected without REDIS_URL/i.test(l.msg)));

    // Without shared Redis, two independent instances allow 2 * limit (known multi-instance limitation)
    for (let i = 0; i < 2; i++) {
      assert.equal((await nodeA.consume('burst', 'same-ip', 2)).allowed, true);
      assert.equal((await nodeB.consume('burst', 'same-ip', 2)).allowed, true);
    }
    assert.equal((await nodeA.consume('burst', 'same-ip', 2)).allowed, false);
    assert.equal((await nodeB.consume('burst', 'same-ip', 2)).allowed, false);
  });
});

// ---------------------------------------------------------------------------
// 4. Circuit Breaker Recovery
// ---------------------------------------------------------------------------
describe('4. Circuit Breaker Recovery Regression Suite', () => {
  it('makes isOpen() strictly read-only so diagnostics never steal HALF_OPEN probe slots', () => {
    const cb = new ProviderCircuitBreaker({
      failureThreshold: 2,
      failureWindowMs: 30_000,
      cooldownMs: 10_000,
      halfOpenMaxProbes: 1,
    });

    const t0 = 1_700_100_000_000;
    cb.recordFailure('nvidia', 503, 'down', t0);
    cb.recordFailure('nvidia', 503, 'down', t0 + 50);
    assert.equal(cb.isOpen('nvidia', t0 + 100), true);

    const tHalf = t0 + 50 + 10_000;
    // Repeated isOpen() probes after cooldown MUST return false and MUST NOT consume the HALF_OPEN probe slot!
    for (let i = 0; i < 5; i++) {
      assert.equal(cb.isOpen('nvidia', tHalf), false, `isOpen check #${i} must remain read-only`);
    }
    assert.equal(cb.getSnapshot('nvidia', tHalf).halfOpenProbesInFlight, 0);

    // Real request can now run the probe; 2nd concurrent probe is denied; isOpen now reads true while probe is in-flight
    assert.equal(cb.canAttempt('nvidia', tHalf), true);
    assert.equal(cb.canAttempt('nvidia', tHalf), false);
    assert.equal(cb.isOpen('nvidia', tHalf), true);
  });

  it('recovers CLOSED -> OPEN -> HALF_OPEN -> CLOSED via async fire() even when opossum internal timer differs, and handles probe failures', async () => {
    const cb = new ProviderCircuitBreaker({
      failureThreshold: 2,
      failureWindowMs: 30_000,
      cooldownMs: 5_000,
      timeoutMs: 2_000,
      halfOpenMaxProbes: 1,
    });

    try {
      const t0 = 1_800_000_000_000;
      const upstream503 = async () => {
        const err = new Error('503 service unavailable') as Error & { status?: number };
        err.status = 503;
        throw err;
      };

      await assert.rejects(() => cb.fire('groq', upstream503, t0), /503/);
      await assert.rejects(() => cb.fire('groq', upstream503, t0 + 100), /503/);
      assert.equal(cb.getState('groq', t0 + 200), 'OPEN');

      // During cooldown -> EOPENBREAKER fast-fail without calling upstream
      let ranDuringCooldown = false;
      await assert.rejects(
        () =>
          cb.fire(
            'groq',
            async () => {
              ranDuringCooldown = true;
              return 'should-not-run';
            },
            t0 + 1000
          ),
        (err: unknown) => (err as { code?: string })?.code === 'EOPENBREAKER'
      );
      assert.equal(ranDuringCooldown, false);

      // Cooldown elapses -> HALF_OPEN probe runs (not blocked by opossum!) and fails -> immediately re-opens OPEN
      const tHalf1 = t0 + 100 + 5_000;
      await assert.rejects(() => cb.fire('groq', upstream503, tHalf1), /503/);
      const snapAfterFailedProbe = cb.getSnapshot('groq', tHalf1 + 10);
      assert.equal(snapAfterFailedProbe.state, 'OPEN');
      assert.equal(snapAfterFailedProbe.totalTrippedCount, 2);
      assert.equal(snapAfterFailedProbe.halfOpenProbesInFlight, 0);

      // Next cooldown elapses -> 400 validation error during HALF_OPEN must NOT trip or lock probe slots
      const tHalf2 = tHalf1 + 5_000;
      await assert.rejects(
        () =>
          cb.fire(
            'groq',
            async () => {
              const err = new Error('Bad prompt argument') as Error & { status?: number };
              err.status = 400;
              throw err;
            },
            tHalf2
          ),
        /Bad prompt/
      );
      assert.equal(cb.getState('groq', tHalf2 + 5), 'HALF_OPEN');
      assert.equal(cb.getSnapshot('groq', tHalf2 + 5).halfOpenProbesInFlight, 0);

      // Successful HALF_OPEN probe restores service to CLOSED
      const recovered = await cb.fire('groq', async () => 'service-restored', tHalf2 + 10);
      assert.equal(recovered, 'service-restored');
      const finalSnap = cb.getSnapshot('groq', tHalf2 + 20);
      assert.equal(finalSnap.state, 'CLOSED');
      assert.equal(finalSnap.recentFailures, 0);
      assert.equal(finalSnap.halfOpenProbesInFlight, 0);
    } finally {
      cb.reset();
    }
  });

  it('enforces configurable halfOpenMaxProbes concurrency limit cleanly', () => {
    const cb = new ProviderCircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 1_000,
      halfOpenMaxProbes: 2,
    });
    const t0 = 1_850_000_000_000;
    assert.equal(cb.recordFailure('openrouter', 502, 'Bad gateway', t0), 'OPEN');

    const tHalf = t0 + 1_000;
    assert.equal(cb.canAttempt('openrouter', tHalf), true, 'Probe 1 allowed');
    assert.equal(cb.canAttempt('openrouter', tHalf), true, 'Probe 2 allowed');
    assert.equal(cb.canAttempt('openrouter', tHalf), false, 'Probe 3 exceeds halfOpenMaxProbes=2');

    cb.recordSuccess('openrouter');
    assert.equal(cb.getState('openrouter', tHalf + 10), 'CLOSED');
  });
});
