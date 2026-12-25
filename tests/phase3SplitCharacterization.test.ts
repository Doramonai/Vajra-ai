/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Characterization tests for Phase 3 module splits:
 * - src/db/chromaVectorStore.ts -> chromaVectorTypes.ts + chromaVectorUtils.ts + chromaSupabaseSync.ts
 * - server.ts -> src/server/chat/chatContinuationHelpers.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHROMA_VECTOR_DIMENSIONS,
  tokenizeText,
  generateEmbedding,
  cosineSimilarity,
  computeSnapshotChecksum,
  verifyBackupSnapshot,
  computeReciprocalRankFusion,
  deduplicateByContentHash,
  extractDocumentUid,
  classifyEmbedderModel,
  getSupabasePersistenceHealth,
  resetSupabaseTelemetryForTests,
} from '../src/db/chromaVectorStore.ts';
import {
  getGroqCodingMaxTokensCap,
  needsAutoCodeContinuation,
  buildCodeContinuationPrompt,
  getNextSteppedDownMaxTokens,
  isOpenRouterReasoningFreeModel,
  buildOpenRouterReasoningPayload,
  isOpenRouterNonRecoverableError,
  stripLeadingContinuationOverlap,
  mergeCodeContinuationText,
} from '../src/server/chat/chatContinuationHelpers.ts';

test('Phase 3 split: chromaVectorStore re-exports preserve vector math & Devanagari tokenization', () => {
  const tokens = tokenizeText('नमस्ते OmniAgent v30 vector search!');
  assert.ok(tokens.includes('नमस्ते'));
  assert.ok(tokens.includes('omniagent'));

  const v1 = generateEmbedding('hello world test');
  const v2 = generateEmbedding('hello world test');
  assert.equal(v1.length, CHROMA_VECTOR_DIMENSIONS);
  assert.ok(Math.abs(cosineSimilarity(v1, v2) - 1) < 1e-6);

  assert.equal(extractDocumentUid({ userId: 'user-123' }), 'user-123');
  assert.equal(extractDocumentUid({ userId: 'anonymous' }), '');
  assert.equal(classifyEmbedderModel('text-embedding-3-large', 3072).embeddingKind, 'neural_dense');
});

test('Phase 3 split: snapshot checksum, verification, RRF, and deduplication intact', () => {
  const payload = {
    schemaVersion: 3,
    vectorDimensions: 128,
    totalVectors: 1,
    collections: {
      memories: [
        {
          id: 'd1',
          text: 'Hello OmniAgent',
          embedding: generateEmbedding('Hello OmniAgent'),
          metadata: { userId: 'u1' },
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    },
  };
  const checksum = computeSnapshotChecksum(payload);
  assert.ok(checksum.startsWith('v2:'));
  assert.deepEqual(verifyBackupSnapshot({ ...payload, checksum }), {
    valid: true,
    checksumVerified: true,
  });
  assert.equal(verifyBackupSnapshot({ ...payload, checksum: 'v2:tampered' }).valid, false);

  const fused = computeReciprocalRankFusion([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]);
  assert.equal(fused[0].item.id, 'b');

  const deduped = deduplicateByContentHash([
    { text: 'Same   content' },
    { text: 'same content' },
    { text: 'Unique text' },
  ]);
  assert.equal(deduped.length, 2);

  resetSupabaseTelemetryForTests();
  const health = getSupabasePersistenceHealth({ uid: 'u1', collectionName: 'memories' });
  assert.equal(health.failureCount, 0);
});

test('Phase 3 split: chatContinuationHelpers preserve exact continuation & OpenRouter behavior', () => {
  assert.equal(getGroqCodingMaxTokensCap('qwen/qwen3.8-27b', false, true), 1536);
  assert.equal(getGroqCodingMaxTokensCap('llama-3.3-70b-versatile', true, false), 16384);
  assert.equal(getGroqCodingMaxTokensCap('llama-3.1-8b-instant', true, false), 8192);

  assert.equal(needsAutoCodeContinuation('```html\n<html><body>', null), true);
  assert.equal(needsAutoCodeContinuation('done', 'length'), true);
  assert.equal(needsAutoCodeContinuation('complete answer', 'stop'), false);

  assert.ok(buildCodeContinuationPrompt('<div>hi</div>').includes('---CONTINUE_HERE---'));
  assert.equal(getNextSteppedDownMaxTokens(24000, 'exceeds context length'), 16384);
  assert.equal(getNextSteppedDownMaxTokens(12000, 'max_tokens exceeded'), 8192);
  assert.equal(getNextSteppedDownMaxTokens(4096, 'other error'), null);

  assert.equal(isOpenRouterReasoningFreeModel('nvidia/nemotron-3-ultra'), true);
  assert.deepEqual(buildOpenRouterReasoningPayload('nvidia/nemotron-3-ultra', true), { effort: 'low' });
  assert.deepEqual(buildOpenRouterReasoningPayload('anthropic/claude', true), { enabled: true });
  assert.equal(isOpenRouterNonRecoverableError(429, ''), true);
  assert.equal(isOpenRouterNonRecoverableError(400, 'invalid json'), false);

  const overlap = stripLeadingContinuationOverlap(
    '```html\n<div>\n  <span>Hello World</span>\n',
    '```html\n  <span>Hello World</span>\n</div>\n```'
  );
  assert.equal(overlap, '</div>\n```');
  const merged = mergeCodeContinuationText('<div>hi</div>', '</body></html>');
  assert.equal(merged, '<div>hi</div>\n</body></html>');
});
