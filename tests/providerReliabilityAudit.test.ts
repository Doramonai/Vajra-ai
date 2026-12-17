import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  NVIDIA_CHAT_MODELS,
  NVIDIA_VISION_MODELS,
  NVIDIA_NO_TOOLS_MODELS,
  resolveNvidiaApiKey,
} from '../src/lib/nvidiaGateway.ts';
import { resolveSarvamApiKey } from '../src/lib/sarvamGateway.ts';
import { toSafeCredentialHeader } from '../src/lib/firebase.ts';
import { RateLimiterManager } from '../src/lib/rateLimiter.ts';
import { ProviderCircuitBreaker } from '../src/lib/circuitBreaker.ts';
import { SSEParser } from '../src/lib/sseParser.ts';
import { AVAILABLE_MODELS } from '../src/lib/models.ts';
import { LITELLM_MODEL_LIST } from '../src/lib/litellmRouter.ts';

describe('Provider Reliability & Playground Parity Audit', () => {
  it('1. Rejects masked, placeholder, bullet, and sanitizes non-ISO-8859 credential headers cleanly', () => {
    const invalidInputs = ['', '   ', 'undefined', 'null', '[REDACTED]', '• • • •', '********', 'nvapi-***masked'];
    for (const val of invalidInputs) {
      assert.equal(toSafeCredentialHeader(val), '', `Should reject invalid header value: ${JSON.stringify(val)}`);
    }
    assert.equal(toSafeCredentialHeader('sk-हिंदी-123'), 'sk--123');
    assert.equal(toSafeCredentialHeader('  AIzaSyRealKeyValue1234567890  '), 'AIzaSyRealKeyValue1234567890');
    assert.equal(toSafeCredentialHeader('nvapi-real-key-1234567890'), 'nvapi-real-key-1234567890');

    const prevNv = process.env.NVIDIA_API_KEY;
    const prevSr = process.env.SARVAM_API_KEY;
    try {
      process.env.NVIDIA_API_KEY = 'nvapi-env-fallback-key-123456';
      process.env.SARVAM_API_KEY = 'sk_env_fallback_sarvam_123456';
      assert.equal(resolveNvidiaApiKey('[REDACTED]'), 'nvapi-env-fallback-key-123456');
      assert.equal(resolveNvidiaApiKey('••••••••'), 'nvapi-env-fallback-key-123456');
      assert.equal(resolveSarvamApiKey('[REDACTED]'), 'sk_env_fallback_sarvam_123456');
      assert.equal(resolveSarvamApiKey('undefined'), 'sk_env_fallback_sarvam_123456');
    } finally {
      if (prevNv === undefined) delete process.env.NVIDIA_API_KEY;
      else process.env.NVIDIA_API_KEY = prevNv;
      if (prevSr === undefined) delete process.env.SARVAM_API_KEY;
      else process.env.SARVAM_API_KEY = prevSr;
    }
  });

  it('2. RateLimiterManager never fails-closed when REDIS_URL is unset in local/single-instance mode', async () => {
    const prevFailClosed = process.env.RATE_LIMIT_FAIL_CLOSED;
    const prevStrict = process.env.STRICT_DISTRIBUTED_RATE_LIMIT;
    const prevDistributed = process.env.DISTRIBUTED_DEPLOYMENT;
    try {
      process.env.RATE_LIMIT_FAIL_CLOSED = 'true';
      delete process.env.STRICT_DISTRIBUTED_RATE_LIMIT;
      delete process.env.DISTRIBUTED_DEPLOYMENT;

      const mgr = new RateLimiterManager({
        redisUrl: '',
        distributedDeployment: false,
      });
      const status = mgr.getStatus();
      assert.equal(status.failClosedOnOutage, false);
      const res = await mgr.consume('burst', 'audit-local-user');
      assert.equal(res.allowed, true);
      assert.equal(res.backend, 'memory');
      await mgr.shutdown();
    } finally {
      if (prevFailClosed === undefined) delete process.env.RATE_LIMIT_FAIL_CLOSED;
      else process.env.RATE_LIMIT_FAIL_CLOSED = prevFailClosed;
      if (prevStrict === undefined) delete process.env.STRICT_DISTRIBUTED_RATE_LIMIT;
      else process.env.STRICT_DISTRIBUTED_RATE_LIMIT = prevStrict;
      if (prevDistributed === undefined) delete process.env.DISTRIBUTED_DEPLOYMENT;
      else process.env.DISTRIBUTED_DEPLOYMENT = prevDistributed;
    }
  });

  it('3. NVIDIA gateway routes Nemotron 3.5 Bolt E4B without tools and syncs Qwen 4 35B A3B across catalog/router', () => {
    assert.equal(NVIDIA_NO_TOOLS_MODELS.has('nvidia/nemotron-3.5-bolt-e4b'), true);
    assert.equal((NVIDIA_CHAT_MODELS as readonly string[]).includes('qwen/qwen4-35b-a3b'), true);
    assert.equal((NVIDIA_VISION_MODELS as readonly string[]).includes('qwen/qwen4-35b-a3b'), true);
    assert.equal((NVIDIA_CHAT_MODELS as readonly string[]).includes('mistralai/mistral-large-4-1t-a52b'), false);

    const catalogIds = new Set(AVAILABLE_MODELS.map((m) => m.id));
    assert.equal(catalogIds.has('qwen/qwen4-35b-a3b'), true);
    assert.equal(catalogIds.has('z-ai/glm-5.3:free'), true);
    assert.equal(catalogIds.has('mistralai/mistral-large-4-1t-a52b'), false);
    assert.equal(catalogIds.has('meta/muse-ember-1.1:free'), false);
    assert.equal(catalogIds.has('recursive/flint-latest:free'), false);
    assert.equal(catalogIds.has('scaledown/toolcall:free'), false);

    const routerIds = new Set(LITELLM_MODEL_LIST.map((m) => m.litellm_params.model));
    assert.equal(routerIds.has('qwen/qwen4-35b-a3b'), true);
    assert.equal(routerIds.has('z-ai/glm-5.3:free'), true);
    assert.equal(routerIds.has('mistralai/mistral-large-4-1t-a52b'), false);
    assert.equal(routerIds.has('meta/muse-ember-1.1:free'), false);
  });

  it('4. ProviderCircuitBreaker defaults avoid aggressive global lockouts', () => {
    const breaker = new ProviderCircuitBreaker();
    for (let i = 0; i < 11; i++) {
      breaker.recordFailure('nvidia', 503, new Error('upstream 503'), 1_000_000 + i);
    }
    assert.equal(breaker.getState('nvidia', 1_000_020), 'CLOSED');
    breaker.recordFailure('nvidia', 503, new Error('upstream 503'), 1_000_025);
    assert.equal(breaker.getState('nvidia', 1_000_030), 'OPEN');
    assert.equal(breaker.getState('nvidia', 1_016_000), 'HALF_OPEN');
    assert.equal(breaker.canAttempt('nvidia', 1_016_001), true);
    assert.equal(breaker.canAttempt('nvidia', 1_016_002), true);
    assert.equal(breaker.canAttempt('nvidia', 1_016_003), true);
  });

  it('5. SSEParser extracts split chunks and flushes trailing frame without dropping text', () => {
    const parser = new SSEParser();
    const part1 = parser.push('data: {"choices":[{"delta":{"content":"Hel');
    assert.equal(part1.length, 0);
    const part2 = parser.push('lo"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"!"}}]}');
    assert.equal(part2.length, 1);
    assert.equal(part2[0].data, '{"choices":[{"delta":{"content":"Hello"}}]}');
    const tail = parser.finish();
    assert.equal(tail.length, 1);
    assert.equal(tail[0].data, '{"choices":[{"delta":{"content":"!"}}]}');
  });
});
