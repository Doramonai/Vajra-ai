import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ChromaClient, BASELINE_EMBEDDER_MODEL, BASELINE_EMBEDDER_VERSION } from '../src/db/chromaVectorStore.ts';
import { app, resetRateLimitsForTests } from '../server.ts';
import { setFirebaseTokenVerifierForTests } from '../src/lib/firebase-admin.ts';
import { chromaDb } from '../src/db/chromaVectorStore.ts';
import {
  archiveTurnRecord,
  consolidateUserMemories,
  deleteMemoryRecord,
  deleteUserMemories,
  getChromaBackupSnapshot,
  getLongTermPersistentMemory,
  getSessionFilesPaginated,
  getShortTermConversationMemory,
  inspectMemoryMigrationStatus,
  migrateMemoryStore,
  querySessionArtifactChunks,
  registerSessionFile,
  restoreChromaBackupSnapshot,
  saveLongTermMemory,
  searchMemoryMessages,
  setNeuralEmbedderOverrideForTests,
  splitDocumentIntoSemanticChunks,
} from '../src/db/store.ts';

let httpServer: http.Server;
let baseUrl = '';
let initialBackupSnapshot: ReturnType<typeof getChromaBackupSnapshot>;
let savedAdminSecret: string | undefined;
let tmpDir = '';
const createdSafetyBackups: string[] = [];

const TOKENS = {
  userA: 'mem-upgrade-token-user-a',
  userB: 'mem-upgrade-token-user-b',
  admin: 'mem-upgrade-token-admin',
};

async function apiReq(
  reqPath: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; json: any; text: string }> {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  let bodyPayload: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method: options.method || (bodyPayload !== undefined ? 'POST' : 'GET'),
    headers,
    body: bodyPayload,
  });
  const text = await res.text();
  let json: Record<string, any> | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

/**
 * Deterministic semantic unit vector builder for tests so we can verify genuine neural dense
 * similarity WITHOUT lexical overlap (0 shared words -> ~0.99 cosine similarity in vector space).
 */
function semanticTestVector(text: string, dim = 64): number[] {
  const lower = text.toLowerCase();
  const vec = new Array<number>(dim).fill(0);

  // Concept cluster 0: Solar / Renewable / Photovoltaic energy
  if (/(solar|photovoltaic|sunlight|clean power|panel|renewable)/.test(lower)) {
    vec[0] += 0.92;
    vec[1] += 0.35;
  }
  // Concept cluster 1: Database / Indexing / Vector persistence
  if (/(vector|database|chroma|embedding|index|persistence|atomic)/.test(lower)) {
    vec[2] += 0.92;
    vec[3] += 0.35;
  }
  // Concept cluster 2: Cuisine / Cooking / Masala
  if (/(biryani|saffron|cardamom|recipe|kitchen|spices)/.test(lower)) {
    vec[4] += 0.92;
    vec[5] += 0.35;
  }

  // Fallback subtle tail component so non-empty vectors are always normalized
  let normSq = vec.reduce((s, v) => s + v * v, 0);
  if (normSq === 0) {
    for (let i = 0; i < lower.length; i++) {
      vec[10 + (lower.charCodeAt(i) % (dim - 10))] += 0.25;
    }
    normSq = vec.reduce((s, v) => s + v * v, 0) || 1;
  }
  const inv = 1 / Math.sqrt(normSq);
  return vec.map((v) => Number((v * inv).toFixed(6)));
}

describe('Advanced Memory Engine & Vector DB Upgrade Suite', () => {
  before(async () => {
    initialBackupSnapshot = getChromaBackupSnapshot();
    savedAdminSecret = process.env.ADMIN_API_SECRET;
    process.env.ADMIN_API_SECRET = 'mem-upgrade-admin-secret-5511';
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitra-mem-engine-'));

    setFirebaseTokenVerifierForTests(async (rawToken: string) => {
      if (rawToken === TOKENS.userA) {
        return { uid: 'mem-user-a', email: 'mema@example.com', emailVerified: true, claims: {} };
      }
      if (rawToken === TOKENS.userB) {
        return { uid: 'mem-user-b', email: 'memb@example.com', emailVerified: true, claims: {} };
      }
      if (rawToken === TOKENS.admin) {
        return { uid: 'mem-admin-1', email: 'admin@example.com', emailVerified: true, claims: { admin: true } };
      }
      const err = new Error('Invalid token') as Error & { code?: string };
      err.code = 'auth/argument-error';
      throw err;
    });

    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  });

  after(async () => {
    setNeuralEmbedderOverrideForTests(null);
    setFirebaseTokenVerifierForTests(null);
    if (savedAdminSecret === undefined) delete process.env.ADMIN_API_SECRET;
    else process.env.ADMIN_API_SECRET = savedAdminSecret;
    resetRateLimitsForTests();
    restoreChromaBackupSnapshot(initialBackupSnapshot, 'replace');
    chromaDb.flushSync();
    for (const bakPath of createdSafetyBackups) {
      if (bakPath && fs.existsSync(bakPath)) {
        try {
          fs.unlinkSync(bakPath);
        } catch {}
      }
    }
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Persists schemaVersion, embedding provenance, and vectors safely across simulated restarts', () => {
    const storeFile = path.join(tmpDir, 'restart-store.json');
    const client1 = new ChromaClient(storeFile);
    const col1 = client1.getOrCreateCollection<{ userId: string; sessionId: string; contentHash: string }>('memories');

    col1.upsert({
      id: 'persist-1',
      text: 'Persistent rocket propulsion notes for cryogenic engines',
      metadata: { userId: 'u-restart', sessionId: 's-1', contentHash: 'hash-1' },
    });
    const neuralCol1 = client1.getOrCreateCollection<{ userId: string }>('docs_gemini_embed2', {
      allowLocalFallback: false,
      embedderModel: 'gemini-embedding-2-preview',
      embedderVersion: 'v2-preview-3072',
    });
    neuralCol1.upsert({
      id: 'neural-persist-1',
      text: 'Orbital transfer Δv math',
      metadata: { userId: 'u-restart' },
      embedding: semanticTestVector('vector database persistence', 64),
      embeddingModel: 'gemini-embedding-2-preview',
      embeddingVersion: 'v2-preview-3072',
    });

    client1.flushSync();

    // Fresh instance simulates server restart loading strictly from disk
    const client2 = new ChromaClient(storeFile);
    const col2 = client2.getOrCreateCollection<{ userId: string; sessionId: string; contentHash: string }>('memories');
    const restoredDoc = col2.get('persist-1');
    assert.ok(restoredDoc);
    assert.equal(restoredDoc.embeddingModel, BASELINE_EMBEDDER_MODEL);
    assert.equal(restoredDoc.embeddingVersion, BASELINE_EMBEDDER_VERSION);
    assert.equal(restoredDoc.embeddingKind, 'lexical_hash_v2');

    const neuralCol2 = client2.getOrCreateCollection<{ userId: string }>('docs_gemini_embed2', {
      allowLocalFallback: false,
      embedderModel: 'gemini-embedding-2-preview',
    });
    const restoredNeural = neuralCol2.get('neural-persist-1');
    assert.ok(restoredNeural);
    assert.equal(restoredNeural.embeddingKind, 'neural_dense');
    assert.equal(restoredNeural.embeddingDimensions, 64);

    // Secondary userIndex must also hydrate on restart for O(1) lookup
    assert.equal(col2.getByUser('u-restart').length, 1);
    assert.equal(col2.getByUser('other-user').length, 0);
  });

  it('2. Separates short-term vs long-term memory tiers and proves neural semantic accuracy without keyword overlap', async () => {
    // Baseline 128d fallback explicitly declares lexical_hash_v2 (never impersonating neural)
    setNeuralEmbedderOverrideForTests(null);
    const lexicalOnly = await saveLongTermMemory({
      userId: 'mem-user-a',
      sessionId: 'sess-tier-1',
      userQuery: 'Remember photovoltaic efficiency test note',
      aiResponse: 'Baseline hash vector saved cleanly.',
      category: 'energy',
      skipNeuralEmbed: true,
    });
    assert.equal(lexicalOnly.embeddingKind, 'lexical_hash_v2');
    assert.equal(lexicalOnly.embeddingModel, BASELINE_EMBEDDER_MODEL);

    // Enable genuine neural dense embedder override for semantic retrieval test
    setNeuralEmbedderOverrideForTests(async (texts) => ({
      vectors: texts.map((t) => semanticTestVector(t, 64)),
      modelId: 'gemini-embedding-2-preview',
      embeddingVersion: 'v2-preview-3072',
      dimensions: 64,
      provider: 'test-neural',
    }));

    const neuralSolar = await saveLongTermMemory({
      userId: 'mem-user-a',
      sessionId: 'sess-tier-1',
      userQuery: 'Photovoltaic array output metrics',
      aiResponse: 'Clean sunlight generation reached peak efficiency on the south roof.',
      category: 'energy',
      importanceScore: 0.9,
    });
    assert.equal(neuralSolar.embeddingKind, 'neural_dense');
    assert.equal(neuralSolar.embeddingModel, 'gemini-embedding-2-preview');

    await saveLongTermMemory({
      userId: 'mem-user-a',
      sessionId: 'sess-tier-1',
      userQuery: 'Saffron cardamom biryani recipe steps',
      aiResponse: 'Simmer spices in kitchen pot for rich flavor.',
      category: 'cooking',
    });

    // Archive a short-term only conversation turn in another session
    await archiveTurnRecord({
      userId: 'mem-user-a',
      sessionId: 'sess-short-only',
      userPrompt: 'Quick ephemeral greeting hi there',
      modelReply: 'Hello! How can I assist right now?',
      modelName: 'gpt-oss-120b',
      provider: 'groq',
      latencyMs: 22,
      sourceType: 'chat',
    });

    // Semantic query shares ZERO words with "Photovoltaic array output metrics / sunlight generation"
    // ("renewable clean power panels") -> neural dense cosine similarity must rank it #1!
    const ltResult = await getLongTermPersistentMemory('mem-user-a', 'renewable clean power panels', {
      limit: 5,
      category: 'energy',
    });
    assert.equal(ltResult.retrievalMode, 'neural_dense_hybrid');
    assert.ok(ltResult.items.length >= 1);
    assert.equal(ltResult.items[0].id, neuralSolar.id);
    assert.equal(ltResult.items[0].retrievalKind, 'neural_dense');
    assert.ok(ltResult.items.every((m) => m.category === 'energy'));

    // Short-term endpoint & store remain isolated per session
    const stSess = await getShortTermConversationMemory('mem-user-a', 'sess-short-only', { limit: 10 });
    assert.equal(stSess.items.length, 2);
    assert.ok(stSess.items.every((m) => m.memoryTier === 'short_term' && m.sessionId === 'sess-short-only'));

    // HTTP endpoints verify separated short-term vs long-term access + pagination
    const httpLt = await apiReq('/api/memory/long-term?limit=1&offset=0&category=energy', { token: TOKENS.userA });
    assert.equal(httpLt.status, 200);
    assert.equal(httpLt.json.memoryTier, 'long_term');
    assert.equal(httpLt.json.items.length, 1);
    assert.equal(httpLt.json.hasMore, true);

    const httpSt = await apiReq('/api/memory/short-term?sessionId=sess-short-only&limit=1&offset=1', { token: TOKENS.userA });
    assert.equal(httpSt.status, 200);
    assert.equal(httpSt.json.memoryTier, 'short_term');
    assert.equal(httpSt.json.items.length, 1);
    assert.equal(httpSt.json.total, 2);
  });

  it('3. Enforces strict cross-user & anonymous-user fail-closed isolation and cascades complete user deletion', async () => {
    await saveLongTermMemory({
      userId: 'mem-user-b',
      sessionId: 'sess-b',
      userQuery: 'User B strictly private bank vault pin 9944',
      aiResponse: 'Stored privately for User B.',
      category: 'private',
    });

    // Anonymous / placeholder / empty UIDs must FAIL CLOSED across all functions
    for (const anonId of ['', 'anonymous', 'anon', 'guest', 'dev_user', 'default_user', undefined]) {
      const st = await getShortTermConversationMemory(anonId, 'sess-b');
      assert.equal(st.items.length, 0);
      const lt = await getLongTermPersistentMemory(anonId, 'vault');
      assert.equal(lt.items.length, 0);
      const sr = await searchMemoryMessages('vault', anonId);
      assert.equal(sr.items.length, 0);
      const chunks = await querySessionArtifactChunks(anonId ?? '', 'sess-b', 'vault');
      assert.equal(chunks.length, 0);
      await assert.rejects(() => saveLongTermMemory({ userId: anonId, userQuery: 'hi', aiResponse: 'no' }));
      await assert.rejects(() => deleteUserMemories(anonId));
    }

    // User A must NEVER see User B's memory via store or HTTP
    const crossLt = await getLongTermPersistentMemory('mem-user-a', 'bank vault pin 9944');
    assert.equal(crossLt.items.some((m) => m.userId === 'mem-user-b' || m.userQuery.includes('9944')), false);

    const httpCross = await apiReq('/api/memory/long-term?q=9944', { token: TOKENS.userA });
    assert.equal(httpCross.status, 200);
    assert.equal(
      (httpCross.json?.items as Array<{ userId?: string; userQuery?: string }>).some((m) => m.userId === 'mem-user-b' || String(m.userQuery || '').includes('9944')),
      false,
      'User A must never receive User B private records'
    );

    // Complete user deletion removes User A across short-term, long-term, and neural collections WITHOUT harming User B
    const delHttp = await apiReq('/api/memory/user', {
      method: 'DELETE',
      token: TOKENS.userA,
      body: { scope: 'all' },
    });
    assert.equal(delHttp.status, 200);
    assert.equal(delHttp.json.deleted, true);
    assert.ok(delHttp.json.deletedCount > 0);

    const checkUserAAfter = await searchMemoryMessages('', 'mem-user-a', { memoryTier: 'all' });
    assert.equal(checkUserAAfter.total, 0);
    const checkUserBAfter = await getLongTermPersistentMemory('mem-user-b', 'vault');
    assert.ok(checkUserBAfter.items.length >= 1, 'User B memory must remain 100% intact');
  });

  it('4. Detects exact and near-duplicate memories and consolidates without bloating vectors', async () => {
    const first = await saveLongTermMemory({
      userId: 'mem-user-a',
      sessionId: 'sess-dup',
      userQuery: 'My favorite distributed consensus algorithm is Raft for cluster state',
      aiResponse: 'Noted: Raft consensus preference saved.',
      category: 'architecture',
      importanceScore: 0.6,
    });
    assert.equal(first.consolidated, false);
    assert.equal(first.consolidatedCount, 1);

    // Exact duplicate must consolidate into existing vector
    const second = await saveLongTermMemory({
      userId: 'mem-user-a',
      sessionId: 'sess-dup',
      userQuery: 'My favorite distributed consensus algorithm is Raft for cluster state',
      aiResponse: 'Noted: Raft consensus preference saved.',
      category: 'architecture',
    });
    assert.equal(second.consolidated, true);
    assert.equal(second.id, first.id);
    assert.equal(second.consolidatedCount, 2);

    // Near-duplicate (>= 0.92 query token Jaccard) must also consolidate
    const third = await saveLongTermMemory({
      userId: 'mem-user-a',
      sessionId: 'sess-dup',
      userQuery: 'My favorite distributed consensus algorithm is Raft for cluster state.',
      aiResponse: 'Noted: Raft consensus preference saved with higher detail and leader election notes.',
      category: 'architecture',
    });
    assert.equal(third.consolidated, true);
    assert.equal(third.id, first.id);
    assert.equal(third.consolidatedCount, 3);

    // Also test retroactive consolidateUserMemories API via HTTP
    const memoriesCol = chromaDb.getOrCreateCollection<any>('memories');
    memoriesCol.upsert({
      id: 'manual-dup-1',
      text: 'User: PostgreSQL advisory locks prevent race conditions\nAI: Saved advisory lock tip.',
      metadata: {
        id: 'manual-dup-1',
        userId: 'mem-user-a',
        sessionId: 'sess-dup',
        userQuery: 'PostgreSQL advisory locks prevent race conditions',
        aiResponse: 'Saved advisory lock tip.',
        category: 'db',
        consolidatedCount: 1,
        importanceScore: 0.5,
      },
    });
    memoriesCol.upsert({
      id: 'manual-dup-2',
      text: 'User: PostgreSQL advisory locks prevent race conditions\nAI: Saved advisory lock tip.',
      metadata: {
        id: 'manual-dup-2',
        userId: 'mem-user-a',
        sessionId: 'sess-dup',
        userQuery: 'PostgreSQL advisory locks prevent race conditions',
        aiResponse: 'Saved advisory lock tip.',
        category: 'db',
        consolidatedCount: 1,
        importanceScore: 0.5,
      },
    });

    const consolHttp = await apiReq('/api/memory/consolidate', {
      method: 'POST',
      token: TOKENS.userA,
      body: { dryRun: false },
    });
    assert.equal(consolHttp.status, 200);
    assert.equal(consolHttp.json.consolidatedRemoved, 1);
    if (consolHttp.json.safetyBackupPath) createdSafetyBackups.push(consolHttp.json.safetyBackupPath);
  });

  it('5. Structure-aware chunking, full batched document ingestion (>20 chunks), dedup, update replacement, and paginated retrieval', async () => {
    const sections = Array.from({ length: 24 }, (_, idx) => {
      const heading = `## Chapter ${idx + 1}: Telemetry Subsystem ${idx + 1}`;
      const body = `Detailed technical engineering specification for subsystem ${idx + 1}. ` +
        `This unit handles thermal dissipation, high-frequency framing, and CRC checksum validation across flight nodes. `.repeat(6);
      return `${heading}\n${body}`;
    });
    const bigBook = sections.join('\n\n');

    const structured = splitDocumentIntoSemanticChunks(bigBook, 800, 120, 200, true);
    assert.ok(structured.length > 16, `Expected >16 chunks, got ${structured.length}`);
    assert.ok(structured[0].sectionHeading?.includes('Chapter 1'));

    const reg1 = await registerSessionFile({
      conversationId: 'doc-conv-1',
      userId: 'mem-user-a',
      fileName: 'flight-handbook.md',
      mimeType: 'text/markdown',
      fullText: bigBook,
      artifactType: 'book_document',
    });
    assert.equal(reg1.chunkCount, structured.length);
    assert.equal(reg1.reused, false);
    assert.equal(reg1.embedderUsed, 'gemini-embedding-2-preview');

    // Re-uploading identical content reuses existing chunks without duplication
    const regDup = await registerSessionFile({
      conversationId: 'doc-conv-1',
      userId: 'mem-user-a',
      fileName: 'flight-handbook.md',
      mimeType: 'text/markdown',
      fullText: bigBook,
      artifactType: 'book_document',
    });
    assert.equal(regDup.reused, true);

    // Updating file content cleanly replaces old chunks
    const updatedText = `## Updated Edition\nClean sunlight photovoltaic panel diagnostics replace legacy telemetry chapter.`;
    const regUpdate = await registerSessionFile({
      conversationId: 'doc-conv-1',
      userId: 'mem-user-a',
      fileName: 'flight-handbook.md',
      mimeType: 'text/markdown',
      fullText: updatedText,
      artifactType: 'book_document',
    });
    assert.equal(regUpdate.reused, false);
    assert.equal(regUpdate.chunkCount, 1);

    const hits = await querySessionArtifactChunks('mem-user-a', 'doc-conv-1', 'photovoltaic panel', 10, {
      fileName: 'flight-handbook.md',
      artifactType: 'book_document',
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].totalChunks, 1);
    assert.ok(hits[0].content.includes('Clean sunlight photovoltaic'));

    // Paginated session files API check
    await registerSessionFile({
      conversationId: 'doc-conv-1',
      userId: 'mem-user-a',
      fileName: 'second-manual.txt',
      mimeType: 'text/plain',
      fullText: 'Second document summary content for pagination check.',
      artifactType: 'book_document',
    });
    const filesPage1 = await getSessionFilesPaginated('doc-conv-1', 'mem-user-a', { limit: 1, offset: 0 });
    assert.equal(filesPage1.total, 2);
    assert.equal(filesPage1.hasMore, true);
    const httpFiles = await apiReq('/api/session-files?sessionId=doc-conv-1&limit=1&offset=1', { token: TOKENS.userA });
    assert.equal(httpFiles.status, 200);
    assert.equal(httpFiles.json.total, 2);
    assert.equal(httpFiles.json.count, 1);
    assert.equal(httpFiles.json.hasMore, false);
  });

  it('6. Validates backup checksums, rejects tampered snapshots, and recovers automatically from corrupted JSON', () => {
    const recovFile = path.join(tmpDir, 'recovery-store.json');
    const c1 = new ChromaClient(recovFile);
    const col1 = c1.getOrCreateCollection<{ userId: string }>('memories');
    col1.upsert({
      id: 'recov-1',
      text: 'Critical state before disk corruption test',
      metadata: { userId: 'u-recov' },
    });
    c1.flushSync();
    // Flush a second time so .bak.json has clean state
    col1.upsert({
      id: 'recov-2',
      text: 'Second state before corruption',
      metadata: { userId: 'u-recov' },
    });
    c1.flushSync();

    const backup = c1.exportBackup();
    assert.ok(backup.checksum && /^v2:[a-f0-9]{64}$/.test(backup.checksum));

    // Tampered checksum must be rejected safely without losing current store
    const tampered = { ...backup, checksum: `v2:${'0'.repeat(64)}` };
    assert.throws(() => c1.restoreBackup(tampered, 'replace'), /checksum verification failed/i);
    assert.equal(col1.count(), 2);

    // Corrupt primary JSON on disk -> fresh ChromaClient recovers automatically from .bak.json!
    fs.writeFileSync(recovFile, '{CORRUPT_JSON_PAYLOAD_TRUNCATED', 'utf8');
    const recoveredClient = new ChromaClient(recovFile);
    const colRecovered = recoveredClient.getOrCreateCollection<{ userId: string }>('memories');
    assert.ok(colRecovered.count() >= 1, 'Store should recover cleanly from .bak.json');
  });

  it('7. Prevents memory corruption during concurrent writes via per-scope write locks and atomic temp swaps', async () => {
    const tasks = Array.from({ length: 12 }, (_, idx) =>
      saveLongTermMemory({
        userId: idx % 2 === 0 ? 'mem-user-a' : 'mem-user-b',
        sessionId: 'sess-concurrent',
        userQuery: `Concurrent memory entry unique index #${idx} alpha-${idx * 17}`,
        aiResponse: `Concurrent verified reply #${idx}`,
        category: 'concurrency',
        skipNeuralEmbed: true,
      })
    );
    const results = await Promise.all(tasks);
    assert.equal(results.length, 12);
    const uniqueIds = new Set(results.map((r) => r.id));
    assert.equal(uniqueIds.size, 12);

    await chromaDb.flushAsync();
    const ltA = await getLongTermPersistentMemory('mem-user-a', undefined, {
      category: 'concurrency',
      limit: 20,
    });
    const ltB = await getLongTermPersistentMemory('mem-user-b', undefined, {
      category: 'concurrency',
      limit: 20,
    });
    assert.equal(ltA.total, 6);
    assert.equal(ltB.total, 6);
  });

  it('8. Handles legacy v2 migration, dimension mismatch quarantine, and rollback-safe neural upgrades cleanly', async () => {
    // Inject legacy v2 record lacking provenance/memoryTier/contentHash + duplicate + dimension-mismatched dense record
    const memoriesCol = chromaDb.getOrCreateCollection<any>('memories');
    memoriesCol.upsert({
      id: 'legacy-v2-1',
      text: 'User: Legacy memory photovoltaic efficiency note\nAI: Legacy sunlight reply',
      metadata: {
        id: 'legacy-v2-1',
        userId: 'mem-user-mig',
        sessionId: 'sess-mig',
        sourceType: 'chat',
        userQuery: 'Legacy memory photovoltaic efficiency note',
        aiResponse: 'Legacy sunlight reply',
        keywords: 'legacy photovoltaic',
        createdAt: new Date(Date.now() - 10000).toISOString(),
      },
    });
    // Simulate stripped provenance metadata like a pre-v3 disk record
    const legacyDoc = memoriesCol.get('legacy-v2-1')! as Record<string, unknown>;
    delete legacyDoc.embeddingModel;
    delete legacyDoc.embeddingVersion;
    delete legacyDoc.embeddingKind;

    // Duplicate legacy record
    memoriesCol.upsert({
      id: 'legacy-v2-2',
      text: 'User: Legacy memory photovoltaic efficiency note\nAI: Legacy sunlight reply',
      metadata: {
        id: 'legacy-v2-2',
        userId: 'mem-user-mig',
        sessionId: 'sess-mig',
        sourceType: 'chat',
        userQuery: 'Legacy memory photovoltaic efficiency note',
        aiResponse: 'Legacy sunlight reply',
        keywords: 'legacy photovoltaic',
        createdAt: new Date().toISOString(),
      },
    });

    // Simulate dimension mismatch on hydrate/snapshot without dropping data, plus verify runtime guard
    const mismatchClientPath = path.join(tmpDir, 'mismatch-store.json');
    const cMismatchSeed = new ChromaClient(mismatchClientPath);
    const colSeed = cMismatchSeed.getOrCreateCollection<any>('docs_gemini_embed2', {
      allowLocalFallback: false,
      embedderModel: 'gemini-embedding-2-preview',
    });
    colSeed.upsert({
      id: 'good-doc-1',
      text: 'Valid 64-dim neural vector',
      metadata: { userId: 'mem-user-mig', sessionId: 'sess-mig', fileName: 'good.txt' },
      embedding: semanticTestVector('vector database', 64),
      embeddingModel: 'gemini-embedding-2-preview',
      embeddingVersion: 'v2-64d',
    });
    // Runtime mixing of 4-dim into locked 64-dim collection must be rejected safely
    assert.throws(
      () =>
        colSeed.upsert({
          id: 'bad-runtime',
          text: 'Should reject',
          metadata: { userId: 'mem-user-mig' },
          embedding: [1, 0, 0, 0],
        }),
      /Dimension Guard/i
    );
    cMismatchSeed.flushSync();
    // Inject a legacy persisted 4-dim record directly on disk (without checksum, as pre-v3 disk format) to test non-destructive hydrate quarantine
    const diskJson = JSON.parse(fs.readFileSync(mismatchClientPath, 'utf8'));
    delete diskJson.checksum;
    diskJson.schemaVersion = 2;
    diskJson.collections.docs_gemini_embed2.push({
      id: 'mismatch-doc-1',
      text: 'Mismatched persisted vector dimension record',
      metadata: { userId: 'mem-user-mig', sessionId: 'sess-mig', fileName: 'old.txt' },
      embedding: [1, 0, 0, 0],
      embeddingModel: 'gemini-embedding-2-preview',
      embeddingVersion: 'legacy-4d',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    fs.writeFileSync(mismatchClientPath, JSON.stringify(diskJson), 'utf8');
    const cMismatchReloaded = new ChromaClient(mismatchClientPath);
    const colQuarantined = cMismatchReloaded.getOrCreateCollection<any>('docs_gemini_embed2', {
      allowLocalFallback: false,
      embedderModel: 'gemini-embedding-2-preview',
    });
    const quarantinedDoc = colQuarantined.get('mismatch-doc-1');
    assert.ok(quarantinedDoc, 'Mismatched legacy record must be preserved non-destructively');
    assert.equal(quarantinedDoc.dimensionMismatch, true);
    assert.equal(colQuarantined.countDimensionMismatches(), 1);
    // Querying safely skips dot-product on quarantined record (vectorSimilarity === 0) while returning valid 64d match #1
    const safeMismatchResults = colQuarantined.query({
      userId: 'mem-user-mig',
      queryText: 'vector database',
      queryEmbedding: semanticTestVector('vector database', 64),
      nResults: 5,
    });
    assert.equal(safeMismatchResults[0]?.document.id, 'good-doc-1');
    const degradedMismatch = safeMismatchResults.find((r) => r.document.id === 'mismatch-doc-1');
    if (degradedMismatch) {
      assert.equal(degradedMismatch.vectorSimilarity, 0);
      assert.ok(Number.isFinite(degradedMismatch.similarity));
    }

    // Status inspection endpoint (Admin only) must reject unauthenticated calls and report readiness
    const unauthMig = await apiReq('/api/chroma/migration/status');
    assert.equal(unauthMig.status, 401);

    const statusBefore = await inspectMemoryMigrationStatus('mem-user-mig');
    assert.ok(statusBefore.recordsMissingMetadata >= 1);

    // Dry-run migration must not mutate store
    const dryRes = await migrateMemoryStore({
      dryRun: true,
      userId: 'mem-user-mig',
      reembedMissingNeural: true,
      consolidateDuplicates: true,
    });
    assert.equal(dryRes.dryRun, true);
    assert.ok(dryRes.migratedMetadataCount >= 2);

    // Real migration creates safety backup, backfills metadata, indexes neural memory, consolidates duplicate
    const realMig = await apiReq('/api/chroma/migrate', {
      method: 'POST',
      token: TOKENS.admin,
      body: {
        dryRun: false,
        userId: 'mem-user-mig',
        reembedMissingNeural: true,
        consolidateDuplicates: true,
      },
    });
    assert.equal(realMig.status, 200);
    assert.equal(realMig.json.ok, true);
    assert.ok(realMig.json.safetyBackupPath);
    createdSafetyBackups.push(realMig.json.safetyBackupPath);
    assert.ok(realMig.json.neuralMemoriesIndexed >= 1);
    assert.equal(realMig.json.duplicatesConsolidated, 1);

    const statusAfter = await inspectMemoryMigrationStatus('mem-user-mig');
    assert.equal(statusAfter.recordsMissingMetadata, 0);
    // Original 128d vector on consolidated survivor must remain untouched & intact
    const survivor = memoriesCol.get('legacy-v2-1');
    assert.ok(survivor);
    assert.equal(survivor.embedding.length, 128);
    assert.equal(survivor.metadata.memoryTier, 'long_term');
    assert.ok(survivor.metadata.contentHash);
  });

  it('9. Reports accurate dry-run, partial failure, idempotent skip, rollback, and cascade deletion behavior', async () => {
    const uid = 'mem-user-mig-edge';
    // Seed 20 eligible records cleanly with lexical baseline only
    setNeuralEmbedderOverrideForTests(null);
    for (let i = 0; i < 20; i++) {
      const code = `edgeitem${String(i).padStart(2, '0')}alpha${i * 37}`;
      await saveLongTermMemory({
        userId: uid,
        sessionId: 'sess-edge',
        userQuery: `Photovoltaic sensor ${code} voltage ${100 + i} reading panel ${code}`,
        aiResponse: `Telemetry reply ${code} recorded cleanly at station ${i + 10}.`,
        category: 'telemetry',
        skipNeuralEmbed: true,
      });
    }

    // Dry-run must report exact eligible/remaining counts without writing vectors
    const dryRes = await migrateMemoryStore({
      dryRun: true,
      userId: uid,
      reembedMissingNeural: true,
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.eligibleCount, 20);
    assert.equal(dryRes.neuralMemoriesIndexed, 0);
    assert.equal(dryRes.remainingCount, 20);
    assert.equal(dryRes.safetyBackupPath, null);

    // Partial provider failure on batch 2 (16 indexed, 4 failed) -> ok: false, partialSuccess: true
    let callCount = 0;
    setNeuralEmbedderOverrideForTests(async (texts) => {
      callCount++;
      if (callCount === 2) {
        throw new Error('Fatal non-retryable migration error');
      }
      return {
        vectors: texts.map((t) => semanticTestVector(t, 64)),
        modelId: 'gemini-embedding-2-preview',
        dimensions: 64,
        provider: 'test-neural',
      };
    });

    const partialRes = await migrateMemoryStore({
      dryRun: false,
      userId: uid,
      reembedMissingNeural: true,
    });
    if (partialRes.safetyBackupPath) createdSafetyBackups.push(partialRes.safetyBackupPath);
    assert.equal(partialRes.ok, false);
    assert.equal(partialRes.partialSuccess, true);
    assert.equal(partialRes.eligibleCount, 20);
    assert.equal(partialRes.neuralMemoriesIndexed, 16);
    assert.equal(partialRes.failedCount, 4);
    assert.equal(partialRes.remainingCount, 4);
    assert.equal(partialRes.failedRecordIds.length, 4);
    assert.ok(partialRes.errors.length >= 1);

    // Recovery run skips the 16 already-indexed records and completes remaining 4
    setNeuralEmbedderOverrideForTests(async (texts) => ({
      vectors: texts.map((t) => semanticTestVector(t, 64)),
      modelId: 'gemini-embedding-2-preview',
      dimensions: 64,
      provider: 'test-neural',
    }));
    const recoverRes = await migrateMemoryStore({
      dryRun: false,
      userId: uid,
      reembedMissingNeural: true,
      targetEmbedder: 'gemini-embedding-2-preview',
    });
    if (recoverRes.safetyBackupPath) createdSafetyBackups.push(recoverRes.safetyBackupPath);
    assert.equal(recoverRes.ok, true);
    assert.equal(recoverRes.skippedAlreadyIndexed, 16);
    assert.equal(recoverRes.neuralMemoriesIndexed, 4);
    assert.equal(recoverRes.failedCount, 0);
    assert.equal(recoverRes.remainingCount, 0);
    assert.equal(recoverRes.integrityValidation.passed, true);
    assert.equal(recoverRes.integrityValidation.ownerPreservedCount, 4);

    // Dimension mismatch inside override triggers honest failure & does not mix spaces
    setNeuralEmbedderOverrideForTests(async (texts) => ({
      vectors: texts.map(() => [1, 0, 0]), // Wrong dims for already-64d collection
      modelId: 'gemini-embedding-2-preview',
      dimensions: 3,
      provider: 'test-neural',
    }));
    const newMem = await saveLongTermMemory({
      userId: uid,
      sessionId: 'sess-edge',
      userQuery: 'One more photovoltaic edge entry mismatch test',
      aiResponse: 'Saved lexical first.',
      category: 'telemetry',
      skipNeuralEmbed: true,
    });
    const mismatchRes = await migrateMemoryStore({
      dryRun: false,
      userId: uid,
      reembedMissingNeural: true,
      targetEmbedder: 'gemini-embedding-2-preview',
    });
    if (mismatchRes.safetyBackupPath) createdSafetyBackups.push(mismatchRes.safetyBackupPath);
    assert.equal(mismatchRes.ok, false);
    assert.equal(mismatchRes.failedCount, 1);
    assert.equal(mismatchRes.remainingCount, 1);

    // Single-record cascade delete removes both baseline and neural record so retrieval never returns it
    setNeuralEmbedderOverrideForTests(async (texts) => ({
      vectors: texts.map((t) => semanticTestVector(t, 64)),
      modelId: 'gemini-embedding-2-preview',
      dimensions: 64,
      provider: 'test-neural',
    }));
    const savedForDel = await saveLongTermMemory({
      userId: uid,
      sessionId: 'sess-edge',
      userQuery: 'Unique deletion verification token xyzz987654',
      aiResponse: 'Response containing xyzz987654 for deletion check.',
      category: 'telemetry',
    });
    const delRes = await deleteMemoryRecord(savedForDel.id, uid);
    assert.equal(delRes.deleted, true);
    assert.equal(delRes.deletedCount, 2);
    const afterDelLt = await getLongTermPersistentMemory(uid, 'xyzz987654');
    assert.equal(afterDelLt.items.some((m) => m.id === savedForDel.id), false);
    const afterDelSearch = await searchMemoryMessages('xyzz987654', uid);
    assert.equal(afterDelSearch.items.some((m) => m.id === savedForDel.id), false);
    assert.ok(newMem.id);
  });
});
