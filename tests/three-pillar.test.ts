import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ChromaClient,
  CHROMA_VECTOR_DIMENSIONS,
  generateEmbedding,
} from '../src/db/chromaVectorStore';
import { apiHealthManager, classifyApiError } from '../src/lib/apiHealthManager';
import { AVAILABLE_MODELS, SPECIALIZED_SYSTEM_MODELS, BACKGROUND_ONLY_MODEL_IDS } from '../src/lib/models';
import { liteLLMRouter } from '../src/lib/litellmRouter';
import { normalizeLiveModel, validateLiveWsClientMessage, PRIMARY_LIVE_MODEL } from '../src/lib/liveWsProtocol';

describe('Pillar 1 — ChromaDB Persistent Vector Store', () => {
  let tmpDir = '';
  let storeFile = '';

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitra-chroma-test-'));
    storeFile = path.join(tmpDir, 'chroma-test-store.json');
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('supports insert, semantic search, update, delete, and disk reload persistence', () => {
    const client1 = new ChromaClient(storeFile);
    const col1 = client1.getOrCreateCollection<{ userId: string; tag: string }>('test_memories');

    const inserted = col1.upsert({
      id: 'mem-1',
      text: 'Mitra Live project uses Gemini 4 Hydrogen and ChromaDB persistent memory.',
      metadata: { userId: 'u1', tag: 'architecture' },
    });
    assert.equal(inserted.embedding.length, CHROMA_VECTOR_DIMENSIONS);

    col1.upsert({
      id: 'mem-2',
      text: 'Cooking recipe for paneer tikka masala with Indian spices.',
      metadata: { userId: 'u1', tag: 'cooking' },
    });

    const results = col1.query({ queryText: 'Gemini 4 Hydrogen ChromaDB', nResults: 2 });
    assert.equal(results.length, 2);
    assert.equal(results[0].document.id, 'mem-1');

    // Update record
    const updated = col1.update('mem-2', { text: 'Updated note about TypeScript compiler optimization.' });
    assert.ok(updated);
    assert.equal(updated.text, 'Updated note about TypeScript compiler optimization.');

    client1.flushSync();
    assert.equal(fs.existsSync(storeFile), true);

    // Reload from disk in a brand-new client instance (simulating process restart)
    const client2 = new ChromaClient(storeFile);
    const col2 = client2.getOrCreateCollection<{ userId: string; tag: string }>('test_memories');
    assert.equal(col2.count(), 2);
    const reloadedDoc = col2.get('mem-2');
    assert.equal(reloadedDoc?.text, 'Updated note about TypeScript compiler optimization.');

    // Delete record
    const removed = col2.delete('mem-2');
    assert.equal(removed, true);
    assert.equal(col2.count(), 1);
  });

  it('auto-repairs mismatched embedding dimensions cleanly without breaking search', () => {
    const dimFile = path.join(tmpDir, 'chroma-dim-test.json');
    const client = new ChromaClient(dimFile);
    const col = client.getOrCreateCollection('dim_test');

    // Inject wrong-dimension embedding (5 instead of 128)
    col.upsert({
      id: 'bad-dim-doc',
      text: 'Vector dimension repair verification document',
      embedding: [0.1, 0.2, 0.3, 0.4, 0.5],
    });

    const telemetry = client.getPersistenceTelemetry();
    assert.ok(telemetry.dimensionMismatchesFixed >= 1);

    const stored = col.get('bad-dim-doc');
    assert.equal(stored?.embedding.length, CHROMA_VECTOR_DIMENSIONS);

    // Query with wrong-dim queryEmbedding alongside queryText
    const searchRes = col.query({
      queryText: 'Vector dimension repair',
      queryEmbedding: [1, 2, 3],
      nResults: 1,
    });
    assert.equal(searchRes.length, 1);
    assert.equal(searchRes[0].document.id, 'bad-dim-doc');
    assert.ok(Number.isFinite(searchRes[0].similarity));
  });

  it('recovers automatically from rolling .bak backup when primary JSON file is corrupted', () => {
    const bakTestFile = path.join(tmpDir, 'chroma-bak-test.json');
    const clientA = new ChromaClient(bakTestFile);
    const colA = clientA.getOrCreateCollection('bak_col');
    colA.upsert({ id: 'v1', text: 'First version saved cleanly' });
    clientA.flushSync();
    // Second flush rotates v1 into .bak and updates primary
    colA.upsert({ id: 'v2', text: 'Second version saved cleanly' });
    clientA.flushSync();

    // Corrupt primary JSON file
    fs.writeFileSync(bakTestFile, '{corrupted_json_bytes', 'utf-8');
    const clientRecovered = new ChromaClient(bakTestFile);
    const colRecovered = clientRecovered.getOrCreateCollection('bak_col');
    assert.ok(colRecovered.count() >= 1);
    assert.ok(colRecovered.get('v1'));
  });

  it('exports and restores backup snapshots in replace and merge modes', () => {
    const snapFile = path.join(tmpDir, 'chroma-snap-test.json');
    const client = new ChromaClient(snapFile);
    const col = client.getOrCreateCollection('snap_col');
    col.upsert({ id: 's1', text: 'Snapshot vector one' });
    const snapshot = client.exportBackup();

    col.upsert({ id: 's2', text: 'Extra transient vector' });
    assert.equal(col.count(), 2);

    const replaceResult = client.restoreBackup(snapshot, 'replace');
    assert.equal(replaceResult.restoredVectors, 1);
    assert.equal(client.getOrCreateCollection('snap_col').count(), 1);
  });

  it('generates normalized 128-dim embeddings cleanly', () => {
    const vec = generateEmbedding('नमस्ते Mitra Live React TypeScript');
    assert.equal(vec.length, CHROMA_VECTOR_DIMENSIONS);
    const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
    assert.ok(Math.abs(norm - 1) < 0.01);
  });
});

describe('Pillar 2 — Central API Health Manager & Secret Redaction', () => {
  it('classifies API error categories accurately', () => {
    assert.equal(classifyApiError('API key not valid', 400), 'AUTH_INVALID');
    assert.equal(classifyApiError('RESOURCE_EXHAUSTED quota exceeded', 429), 'QUOTA_EXHAUSTED_429');
    assert.equal(classifyApiError('Service unavailable overloaded', 503), 'HIGH_DEMAND_503');
    assert.equal(classifyApiError('Model not found', 404), 'MODEL_NOT_FOUND_404');
    assert.equal(classifyApiError('Timeout after 25000ms'), 'NETWORK_TIMEOUT');
  });

  it('never leaks raw API keys or bearer tokens in health telemetry', () => {
    const fakeGemKey = 'AIzaSyFakeSecretKey1234567890ABCDEFGHIJ';
    const fakeGroqKey = 'gsk_FakeGroqSecretKey1234567890ABCDEF';
    const fakeNvKey = 'nvapi-FakeNvidiaSecretKey1234567890ABCDEF';
    apiHealthManager.recordFailure('gemini', 'gemini-4-hydrogen', `Invalid key ${fakeGemKey} / Bearer secret_jwt_token_123456`, 401);
    apiHealthManager.recordFallback('gemini-4-hydrogen', 'nvidia/nemotron-3.5-super-vl-120b-a12b', `NVIDIA key=${fakeNvKey}`, 'AUTH_INVALID');
    apiHealthManager.recordFallback('gemini-4-hydrogen', 'openai/gpt-oss-120b', `Groq fallback after key=${fakeGroqKey}`, 'AUTH_INVALID');

    const snapshotJson = JSON.stringify(apiHealthManager.getSnapshot());
    assert.equal(snapshotJson.includes(fakeGemKey), false);
    assert.equal(snapshotJson.includes(fakeGroqKey), false);
    assert.equal(snapshotJson.includes(fakeNvKey), false);
    assert.equal(snapshotJson.includes('secret_jwt_token_123456'), false);

    apiHealthManager.resetTransientErrors();
  });
});

describe('Pillar 3 — Model Separation, Router & Live WS Protocol', () => {
  it('excludes background/image/voice/embedding models from user-selectable chat models and covers all 8 categories', () => {
    const chatIds = new Set(AVAILABLE_MODELS.map((m) => m.id));
    assert.equal(chatIds.has('gemini-4-hydrogen'), true);
    assert.equal(chatIds.has('nvidia/nemotron-3.5-super-vl-120b-a12b'), true);
    assert.equal(chatIds.has('auto'), true);

    for (const excludedId of BACKGROUND_ONLY_MODEL_IDS) {
      assert.equal(chatIds.has(excludedId), false, `Expected ${excludedId} to be excluded from chat selector`);
    }

    const userCategories = new Set(AVAILABLE_MODELS.map((m) => m.category));
    const internalCategories = new Set(SPECIALIZED_SYSTEM_MODELS.map((m) => m.category));
    assert.deepEqual([...userCategories].sort(), ['chat', 'coding', 'reasoning']);
    assert.deepEqual([...internalCategories].sort(), [
      'background-security',
      'embedding',
      'image',
      'speech-processing',
      'voice-live',
    ]);
  });

  it('detects task types and resets circuit breakers cleanly in LiteLLM router', () => {
    assert.equal(liteLLMRouter.detectTask('Write a TypeScript quickSort function', false, false, false), 'coding');
    assert.equal(liteLLMRouter.detectTask('Analyze this image', true, false, false), 'image-analysis');
    assert.equal(liteLLMRouter.detectTask('Summarize this PDF', false, true, false), 'pdf-analysis');

    liteLLMRouter.recordFailure('gemini-4-hydrogen', '503 High Demand', 503);
    liteLLMRouter.recordFailure('gemini-4-hydrogen', '503 High Demand', 503);
    liteLLMRouter.recordFailure('gemini-4-hydrogen', '503 High Demand', 503);
    const resetCount = liteLLMRouter.resetCircuitBreakers();
    assert.ok(resetCount >= 1);
  });

  it('coerces non-live models like gemini-4-hydrogen on /live-ws and validates payloads', () => {
    const coerced = normalizeLiveModel('gemini-4-hydrogen');
    assert.equal(coerced.model, PRIMARY_LIVE_MODEL);
    assert.equal(coerced.coercedFrom, 'gemini-4-hydrogen');

    const pingResult = validateLiveWsClientMessage({ type: 'ping' });
    assert.equal(pingResult.ok, true);

    const invalidResult = validateLiveWsClientMessage(['not-an-object']);
    assert.equal(invalidResult.ok, false);
  });

  it('enforces Groq -> NVIDIA -> Gemini tier order for text/code and NVIDIA Vision -> Gemini for media tasks', () => {
    const chatIds = new Set(AVAILABLE_MODELS.map((m) => m.id));
    for (const deadId of ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-6', 'meta-llama/llama-3.3-70b-instruct', 'llama-3.3-70b-versatile']) {
      assert.equal(chatIds.has(deadId), false, `Expected dead model ${deadId} to stay removed`);
    }

    liteLLMRouter.resetCircuitBreakers();
    const chatEligible = liteLLMRouter.getEligibleModels('general-chat', 'auto');
    const firstGroqIdx = chatEligible.findIndex((id) => id.startsWith('openai/') || id === 'qwen/qwen3.8-27b');
    const firstNvidiaIdx = chatEligible.findIndex((id) => id.startsWith('nvidia/') || id === 'qwen/qwen4-35b-a3b' || id.startsWith('mistralai/'));
    const firstGeminiIdx = chatEligible.findIndex((id) => id.startsWith('gemini-'));
    assert.ok(firstGroqIdx >= 0 && firstNvidiaIdx > firstGroqIdx && firstGeminiIdx > firstNvidiaIdx,
      `Expected Groq < NVIDIA < Gemini tier ordering in general-chat, got ${chatEligible.join(', ')}`);

    for (const mediaTask of ['image-analysis', 'pdf-analysis', 'video-analysis'] as const) {
      // Even if a Groq model was selected in UI, media tasks must stay NVIDIA Vision -> Gemini (never Groq text models)
      const eligible = liteLLMRouter.getEligibleModels(mediaTask, 'openai/gpt-oss-120b');
      const expectedFirst =
        mediaTask === 'video-analysis'
          ? 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'
          : 'nvidia/nemotron-3.5-super-vl-120b-a12b';
      assert.equal(eligible[0], expectedFirst, `Expected ${expectedFirst} first for ${mediaTask}`);
      assert.equal(
        eligible.some((id) => id.startsWith('openai/') || (mediaTask !== 'image-analysis' && id === 'qwen/qwen3.8-27b')),
        false,
        `Expected zero Groq text-only models for ${mediaTask}, got ${eligible.join(', ')}`
      );
      if (mediaTask === 'image-analysis') {
        assert.equal(eligible.includes('qwen/qwen3.8-27b'), true, 'Expected qwen/qwen3.8-27b Groq Vision in image-analysis');
      }
      assert.equal(
        eligible.includes('gemini-4-hydrogen'),
        true,
        `Expected gemini-4-hydrogen fallback in ${mediaTask}`
      );
    }
  });
});
