import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NVIDIA_EMBED_MODELS,
  NVIDIA_RERANK_MODELS,
  embedWithNvidiaNim,
  rerankWithNvidiaNim,
  resetNvidiaRetrievalCooldowns,
} from '../src/lib/nvidiaGateway.ts';

test('NVIDIA_EMBED_MODELS prioritizes fast 1b model with bounded timeouts <= 10s', () => {
  assert.equal(NVIDIA_EMBED_MODELS[0].id, 'nvidia/nemotron-3.5-embed-1b');
  for (const m of NVIDIA_EMBED_MODELS) {
    assert.ok(m.timeoutMs <= 10000, `Expected ${m.id} timeout <= 10000ms, got ${m.timeoutMs}`);
  }
  for (const m of NVIDIA_RERANK_MODELS) {
    assert.ok(m.timeoutMs <= 10000, `Expected ${m.id} timeout <= 10000ms, got ${m.timeoutMs}`);
  }
});

test('embedWithNvidiaNim falls back cleanly on timeout and skips cooled-down model on subsequent calls', async () => {
  resetNvidiaRetrievalCooldowns();
  const originalFetch = globalThis.fetch;
  const calledModels: string[] = [];

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    calledModels.push(body.model);
    if (body.model === 'nvidia/nemotron-3.5-embed-1b') {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    return new Response(
      JSON.stringify({
        data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const first = await embedWithNvidiaNim(['hello world'], 'nvapi-test-key');
    assert.ok(first);
    assert.equal(first.modelId, 'nvidia/nemotron-3.5-embed-8b');
    assert.equal(first.dimensions, 4);
    assert.deepEqual(calledModels, ['nvidia/nemotron-3.5-embed-1b', 'nvidia/nemotron-3.5-embed-8b']);

    // Second call must skip 1b immediately because it entered cooldown
    const second = await embedWithNvidiaNim(['second query'], 'nvapi-test-key');
    assert.ok(second);
    assert.equal(second.modelId, 'nvidia/nemotron-3.5-embed-8b');
    assert.deepEqual(calledModels, [
      'nvidia/nemotron-3.5-embed-1b',
      'nvidia/nemotron-3.5-embed-8b',
      'nvidia/nemotron-3.5-embed-8b',
    ]);

    // strictPreferredOnly must not fall back to another dimension-incompatible model
    const strictRes = await embedWithNvidiaNim(['strict query'], 'nvapi-test-key', {
      preferredModel: 'nvidia/nemotron-3.5-embed-1b',
      strictPreferredOnly: true,
    });
    assert.equal(strictRes, null);
    assert.equal(calledModels.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
    resetNvidiaRetrievalCooldowns();
  }
});

test('rerankWithNvidiaNim skips cooled-down model and falls back cleanly', async () => {
  resetNvidiaRetrievalCooldowns();
  const originalFetch = globalThis.fetch;
  const calledModels: string[] = [];

  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    calledModels.push(body.model);
    if (body.model === 'nvidia/llama-nemotron-rerank-1b-v2') {
      return new Response('Gateway Timeout', { status: 504 });
    }
    return new Response(
      JSON.stringify({
        rankings: [
          { index: 1, logit: 2.5 },
          { index: 0, logit: -0.4 },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const first = await rerankWithNvidiaNim('test query', ['doc a', 'doc b'], 'nvapi-test-key');
    assert.ok(first);
    assert.equal(first.modelId, 'nvidia/nemotron-3.5-rerank-8b');
    assert.equal(first.rankings[0].index, 1);

    const second = await rerankWithNvidiaNim('test query 2', ['doc a', 'doc b'], 'nvapi-test-key');
    assert.ok(second);
    assert.deepEqual(calledModels, [
      'nvidia/llama-nemotron-rerank-1b-v2',
      'nvidia/nemotron-3.5-rerank-8b',
      'nvidia/nemotron-3.5-rerank-8b',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    resetNvidiaRetrievalCooldowns();
  }
});
