import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderCircuitBreaker,
  safeJsonParse,
  safeExtractJsonObject,
  isCircuitTripWorthyFailure,
} from '../src/lib/circuitBreaker.ts';

describe('Provider Circuit Breaker & Safe JSON Parsing Suite', () => {
  it('1. Trips CLOSED -> OPEN after 3 consecutive 429/5xx failures in 30s and blocks during 60s cooldown', () => {
    const breaker = new ProviderCircuitBreaker({
      failureThreshold: 3,
      failureWindowMs: 30_000,
      cooldownMs: 60_000,
    });

    const t0 = 1_700_000_000_000;
    assert.equal(breaker.getState('groq', t0), 'CLOSED');
    assert.equal(breaker.canAttempt('groq', t0), true);

    assert.equal(breaker.recordFailure('groq', 429, 'rate limit', t0 + 1000), 'CLOSED');
    assert.equal(breaker.recordFailure('groq', 503, 'upstream unavailable', t0 + 2000), 'CLOSED');
    assert.equal(breaker.recordFailure('groq', 500, 'server error', t0 + 3000), 'OPEN');

    // During 60s cooldown, attempts are blocked with zero upstream latency
    assert.equal(breaker.canAttempt('groq', t0 + 30_000), false);
    const snap = breaker.getSnapshot('groq', t0 + 30_000);
    assert.equal(snap.state, 'OPEN');
    assert.equal(snap.totalTrippedCount, 1);
    assert.ok(snap.remainingCooldownMs > 0 && snap.remainingCooldownMs <= 33_000);
  });

  it('2. Transitions OPEN -> HALF_OPEN after cooldown, permits up to halfOpenMaxProbes (3) probes, and recovers to CLOSED on success', () => {
    const breaker = new ProviderCircuitBreaker({
      failureThreshold: 3,
      failureWindowMs: 30_000,
      cooldownMs: 60_000,
    });

    const t0 = 1_700_000_100_000;
    breaker.recordFailure('nvidia', 503, 'overloaded', t0);
    breaker.recordFailure('nvidia', 503, 'overloaded', t0 + 100);
    breaker.recordFailure('nvidia', 503, 'overloaded', t0 + 200);
    assert.equal(breaker.getState('nvidia', t0 + 500), 'OPEN');

    // After 60s cooldown passes -> HALF_OPEN allows up to default halfOpenMaxProbes (3) concurrent probes
    const afterCooldown = t0 + 200 + 60_000;
    assert.equal(breaker.getState('nvidia', afterCooldown), 'HALF_OPEN');
    assert.equal(breaker.canAttempt('nvidia', afterCooldown), true);
    assert.equal(breaker.canAttempt('nvidia', afterCooldown), true);
    assert.equal(breaker.canAttempt('nvidia', afterCooldown), true);
    assert.equal(breaker.canAttempt('nvidia', afterCooldown), false, 'Fourth concurrent probe must wait');

    // Probe succeeds -> CLOSED
    breaker.recordSuccess('nvidia');
    assert.equal(breaker.getState('nvidia', afterCooldown + 100), 'CLOSED');
    assert.equal(breaker.canAttempt('nvidia', afterCooldown + 100), true);
  });

  it('3. Re-opens circuit immediately if HALF_OPEN probe fails, and ignores client 400/404 validation errors', () => {
    const breaker = new ProviderCircuitBreaker({
      failureThreshold: 3,
      failureWindowMs: 30_000,
      cooldownMs: 60_000,
    });

    const t0 = 1_700_000_200_000;
    // 400 and 404 client errors must NOT trip circuit breaker
    assert.equal(isCircuitTripWorthyFailure(400, 'Bad Request'), false);
    assert.equal(isCircuitTripWorthyFailure(404, 'Not Found'), false);
    for (let i = 0; i < 5; i++) {
      assert.equal(breaker.recordFailure('gemini', 400, 'Invalid argument', t0 + i * 100), 'CLOSED');
    }

    // 3 transient timeouts -> OPEN
    breaker.recordFailure('gemini', undefined, new Error('Request timeout'), t0 + 1000);
    breaker.recordFailure('gemini', undefined, new Error('ECONNRESET'), t0 + 1100);
    assert.equal(breaker.recordFailure('gemini', 504, 'Gateway Timeout', t0 + 1200), 'OPEN');

    // HALF_OPEN probe fails -> re-opens immediately without needing 3 failures
    const tProbe = t0 + 1200 + 60_000;
    assert.equal(breaker.canAttempt('gemini', tProbe), true);
    assert.equal(breaker.recordFailure('gemini', 429, 'Quota exceeded', tProbe + 50), 'OPEN');
    assert.equal(breaker.canAttempt('gemini', tProbe + 100), false);
  });

  it('4. safeJsonParse returns fallback cleanly on malformed payloads and strips prototype pollution keys', () => {
    const fallback = { safe: true };
    assert.deepEqual(safeJsonParse('{bad-json', fallback), fallback);
    assert.deepEqual(safeJsonParse('', fallback), fallback);
    assert.deepEqual(safeJsonParse(null, fallback), fallback);

    const pollutedJson = '{"name":"Tattva","__proto__":{"isAdmin":true},"constructor":{"prototype":{"pwn":1}}}';
    const parsed = safeJsonParse<Record<string, any>>(pollutedJson, {});
    assert.equal(parsed.name, 'Tattva');
    assert.equal(({} as any).isAdmin, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(parsed, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'constructor'), false);
  });

  it('5. safeExtractJsonObject extracts valid JSON from noisy LLM markdown/<think> responses and falls back cleanly', () => {
    const noisy = `<think>Evaluating user prompt carefully...</think>
Here is the structured output:
\`\`\`json
{"intent":"CODING","confidence":0.97}
\`\`\`
Hope this helps!`;

    const extracted = safeExtractJsonObject<{ intent: string; confidence: number } | null>(noisy, null);
    assert.deepEqual(extracted, { intent: 'CODING', confidence: 0.97 });

    const broken = '<think>oops</think> ```json {"intent": broken ```';
    assert.deepEqual(safeExtractJsonObject(broken, { intent: 'FALLBACK' }), { intent: 'FALLBACK' });
  });

  it('6. Wraps opossum CircuitBreaker via fire(), trips on upstream failures, and shuts down cleanly on reset()', async () => {
    const breaker = new ProviderCircuitBreaker({
      failureThreshold: 2,
      failureWindowMs: 30_000,
      cooldownMs: 60_000,
    });

    try {
      const ok = await breaker.fire('groq', async () => 'healthy-reply');
      assert.equal(ok, 'healthy-reply');

      for (let i = 0; i < 2; i++) {
        await assert.rejects(
          () =>
            breaker.fire('groq', async () => {
              const err: any = new Error('Upstream 503 overloaded');
              err.status = 503;
              throw err;
            }),
          /503|overloaded/i
        );
      }

      const snap = breaker.getSnapshot('groq');
      assert.equal(snap.engine, 'opossum');
      assert.equal(snap.state, 'OPEN');

      await assert.rejects(
        () => breaker.fire('groq', async () => 'should-fast-fail'),
        (err: any) => err?.code === 'EOPENBREAKER' || /OPEN/i.test(String(err?.message))
      );
    } finally {
      breaker.reset();
    }
  });
});
