/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests for Supabase PostgreSQL durable storage integration:
 * 1. supabaseAdmin client creation, server-side only isolation & missing env var graceful fallback.
 * 2. userProviderSettingsStore with Supabase table public.user_provider_settings,
 *    AES-256-GCM encryption, strict Firebase UID isolation & graceful local fallback.
 * 3. chromaVectorStore vector memories in public.vector_memories, strict UID isolation & local fallback.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  getSupabaseAdmin,
  isSupabaseConfigured,
  setSupabaseAdminForTests,
  resetSupabaseAdminClient,
  type SupabaseClient,
} from '../src/lib/supabaseAdmin.ts';

import {
  getProviderSettingsRepository,
  SupabaseProviderSettingsRepository,
  FileProviderSettingsRepository,
  setProviderSettingsRepository,
  saveUserProviderCredentialsAsync,
  getUserProviderCredentialsAsync,
  deleteProviderSettingsRecord,
  getProviderSettingsRecord,
} from '../src/lib/userProviderSettingsStore.ts';

import {
  ChromaClient,
  persistVectorMemory,
  queryVectorMemories,
  getVectorMemoriesByUser,
  deleteVectorMemory,
  deleteVectorMemoriesByUser,
  generateEmbedding,
  type ChromaVectorDocument,
} from '../src/db/chromaVectorStore.ts';
import {
  isSupabaseInQuotaCooldown,
  recordSupabaseSuccess,
} from '../src/db/chromaSupabaseSync.ts';

/**
 * Creates an in-memory mock Supabase client mirroring Supabase JS Postgrest query builder.
 */
function createMockSupabaseClient() {
  type EncryptedEnvelopeRow = {
    alg: string;
    iv: string;
    tag: string;
    ciphertext: string;
    [key: string]: unknown;
  };
  type UserProviderRow = { uid: string; encrypted_record: EncryptedEnvelopeRow; updated_at: string };
  type VectorMemoryRow = {
    id: string;
    uid: string;
    collection_name: string;
    text: string;
    embedding: number[];
    metadata: Record<string, unknown>;
    created_at: string;
    updated_at: string;
  };
  const userProviderSettings = new Map<string, UserProviderRow>();
  const vectorMemories = new Map<string, VectorMemoryRow>();

  const client = {
    _userProviderSettings: userProviderSettings,
    _vectorMemories: vectorMemories,
    from(table: string) {
      if (table === 'user_provider_settings') {
        return {
          select(_fields = 'encrypted_record, updated_at') {
            let filterUid: string | null = null;
            const queryBuilder = {
              eq(col: string, val: unknown) {
                if (col === 'uid') filterUid = String(val);
                return queryBuilder;
              },
              async maybeSingle() {
                if (filterUid && userProviderSettings.has(filterUid)) {
                  const row = userProviderSettings.get(filterUid)!;
                  return {
                    data: {
                      encrypted_record: row.encrypted_record,
                      updated_at: row.updated_at,
                    },
                    error: null,
                  };
                }
                return { data: null, error: null };
              },
              then(
                resolve: (value: { data: { encrypted_record: EncryptedEnvelopeRow; updated_at: string } | null; error: null }) => unknown,
                reject?: (reason: unknown) => unknown
              ) {
                return this.maybeSingle().then(resolve, reject);
              },
            };
            return queryBuilder;
          },
          async upsert(payload: Partial<UserProviderRow>, _options?: Record<string, unknown>) {
            if (payload && payload.uid && payload.encrypted_record) {
              userProviderSettings.set(payload.uid, {
                uid: payload.uid,
                encrypted_record: payload.encrypted_record,
                updated_at: payload.updated_at || new Date().toISOString(),
              });
            }
            return { data: payload, error: null };
          },
          delete() {
            let filterUid: string | null = null;
            const queryBuilder = {
              eq(col: string, val: unknown) {
                if (col === 'uid') filterUid = String(val);
                return queryBuilder;
              },
              then(
                resolve: (value: { data: null; error: null }) => unknown,
                reject?: (reason: unknown) => unknown
              ) {
                if (filterUid) {
                  userProviderSettings.delete(filterUid);
                }
                return Promise.resolve({ data: null, error: null }).then(resolve, reject);
              },
            };
            return queryBuilder;
          },
        };
      }

      if (table === 'vector_memories') {
        return {
          select(_fields = '*') {
            let filterUid: string | null = null;
            let filterCol: string | null = null;
            const queryBuilder = {
              eq(col: string, val: unknown) {
                if (col === 'uid') filterUid = String(val);
                if (col === 'collection_name') filterCol = String(val);
                return queryBuilder;
              },
              then(
                resolve: (value: { data: VectorMemoryRow[]; error: null }) => unknown,
                reject?: (reason: unknown) => unknown
              ) {
                const results: VectorMemoryRow[] = [];
                for (const row of vectorMemories.values()) {
                  if (filterUid && row.uid !== filterUid) continue;
                  if (filterCol && row.collection_name !== filterCol) continue;
                  results.push({ ...row });
                }
                return Promise.resolve({ data: results, error: null }).then(resolve, reject);
              },
            };
            return queryBuilder;
          },
          async upsert(payload: Partial<VectorMemoryRow>, _options?: Record<string, unknown>) {
            if (payload && payload.id && payload.uid) {
              vectorMemories.set(payload.id, {
                id: payload.id,
                uid: payload.uid,
                collection_name: payload.collection_name || 'memories',
                text: payload.text || '',
                embedding: payload.embedding || [],
                metadata: payload.metadata || {},
                created_at: payload.created_at || new Date().toISOString(),
                updated_at: payload.updated_at || new Date().toISOString(),
              });
            }
            return { data: payload, error: null };
          },
          delete() {
            let filterId: string | null = null;
            let filterUid: string | null = null;
            let filterCol: string | null = null;
            const queryBuilder = {
              eq(col: string, val: unknown) {
                if (col === 'id') filterId = String(val);
                if (col === 'uid') filterUid = String(val);
                if (col === 'collection_name') filterCol = String(val);
                return queryBuilder;
              },
              then(
                resolve: (value: { data: null; error: null }) => unknown,
                reject?: (reason: unknown) => unknown
              ) {
                for (const [key, row] of Array.from(vectorMemories.entries())) {
                  if (filterId && row.id !== filterId) continue;
                  if (filterUid && row.uid !== filterUid) continue;
                  if (filterCol && row.collection_name !== filterCol) continue;
                  vectorMemories.delete(key);
                }
                return Promise.resolve({ data: null, error: null }).then(resolve, reject);
              },
            };
            return queryBuilder;
          },
        };
      }

      throw new Error(`Unexpected table requested in mock: ${table}`);
    },
  };

  return client as unknown as SupabaseClient & {
    _userProviderSettings: Map<string, UserProviderRow>;
    _vectorMemories: Map<string, VectorMemoryRow>;
  };
}

describe('Supabase Integration: supabaseAdmin, Provider Settings & Vector Memories', () => {
  let originalEnv: NodeJS.ProcessEnv;
  let tempDir: string;
  let tempSettingsFile: string;

  beforeEach(() => {
    originalEnv = { ...process.env };
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supabase-test-'));
    tempSettingsFile = path.join(tempDir, 'user-settings.json');
    process.env.USER_PROVIDER_SETTINGS_PATH = tempSettingsFile;
    process.env.SETTINGS_ENCRYPTION_SECRET = 'test-encryption-secret-32-chars-long!';
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetSupabaseAdminClient();
    setProviderSettingsRepository(null);
  });

  afterEach(() => {
    process.env = originalEnv;
    resetSupabaseAdminClient();
    setProviderSettingsRepository(null);
    try {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup error
    }
  });

  describe('1. supabaseAdmin Environment & Graceful Fallback', () => {
    it('returns null cleanly when SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are unset', () => {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      resetSupabaseAdminClient();

      assert.equal(isSupabaseConfigured(), false);
      assert.equal(getSupabaseAdmin(), null);
    });

    it('returns null cleanly when env vars contain placeholder or empty strings', () => {
      process.env.SUPABASE_URL = 'your_supabase_url_here';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'your_supabase_service_role_key_here';
      resetSupabaseAdminClient();

      assert.equal(isSupabaseConfigured(), false);
      assert.equal(getSupabaseAdmin(), null);

      process.env.SUPABASE_URL = 'https://placeholder.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'placeholder_key';
      resetSupabaseAdminClient();

      assert.equal(isSupabaseConfigured(), false);
      assert.equal(getSupabaseAdmin(), null);
    });

    it('allows mocking Supabase admin client for tests via setSupabaseAdminForTests', () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      assert.equal(isSupabaseConfigured(), true);
      assert.equal(getSupabaseAdmin(), mock);

      resetSupabaseAdminClient();
      assert.equal(isSupabaseConfigured(), false);
      assert.equal(getSupabaseAdmin(), null);
    });
  });

  describe('2. userProviderSettingsStore with Supabase public.user_provider_settings', () => {
    it('falls back cleanly to FileProviderSettingsRepository when Supabase env vars are absent', () => {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      resetSupabaseAdminClient();

      const repo = getProviderSettingsRepository();
      assert.ok(
        repo instanceof FileProviderSettingsRepository,
        'Expected FileProviderSettingsRepository fallback when Supabase is unconfigured'
      );
    });

    it('uses SupabaseProviderSettingsRepository when Supabase is configured', () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const repo = getProviderSettingsRepository();
      assert.ok(
        repo instanceof SupabaseProviderSettingsRepository,
        'Expected SupabaseProviderSettingsRepository when Supabase is configured'
      );
    });

    it('persists encrypted records with AES-256-GCM and enforces strict Firebase UID isolation in Supabase', async () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const userA = 'firebase-uid-alice-1111';
      const userB = 'firebase-uid-bob-2222';

      // 1. Save credentials for User A
      await saveUserProviderCredentialsAsync(userA, {
        geminiApiKey: 'AIzaSyAliceSecretGeminiKey123',
        groqApiKey: 'gsk_alice_groq_secret_456',
      });

      // 2. Verify persisted row in mock Supabase public.user_provider_settings table
      const storedAliceRow = mock._userProviderSettings.get(userA);
      assert.ok(storedAliceRow, 'Expected row to be persisted in Supabase user_provider_settings');
      assert.equal(storedAliceRow.uid, userA);
      assert.ok(storedAliceRow.encrypted_record);
      assert.equal(storedAliceRow.encrypted_record.alg, 'aes-256-gcm');
      assert.ok(storedAliceRow.encrypted_record.iv);
      assert.ok(storedAliceRow.encrypted_record.tag);
      assert.ok(storedAliceRow.encrypted_record.ciphertext);
      assert.ok(storedAliceRow.updated_at);

      // Verify the plaintext API key is NEVER stored unencrypted in the Supabase row
      const rawSerialized = JSON.stringify(storedAliceRow);
      assert.ok(!rawSerialized.includes('AIzaSyAliceSecretGeminiKey123'), 'Plaintext secret must not leak to DB');
      assert.ok(!rawSerialized.includes('gsk_alice_groq_secret_456'), 'Plaintext secret must not leak to DB');

      // 3. User B has no record yet -> returns empty credentials
      const bobCredsBefore = await getUserProviderCredentialsAsync(userB);
      assert.deepEqual(bobCredsBefore, {});

      // 4. Save distinct credentials for User B
      await saveUserProviderCredentialsAsync(userB, {
        groqApiKey: 'gsk_bob_different_key_789',
      });

      // 5. Query both users independently -> strict isolation
      const aliceReadBack = await getUserProviderCredentialsAsync(userA);
      assert.equal(aliceReadBack.geminiApiKey, 'AIzaSyAliceSecretGeminiKey123');
      assert.equal(aliceReadBack.groqApiKey, 'gsk_alice_groq_secret_456');

      const bobReadBack = await getUserProviderCredentialsAsync(userB);
      assert.equal(bobReadBack.geminiApiKey, undefined, 'User B must not see User A Gemini key');
      assert.equal(bobReadBack.groqApiKey, 'gsk_bob_different_key_789');

      // 6. Delete User A's record -> only User A deleted, User B intact
      await deleteProviderSettingsRecord(userA);
      assert.equal(mock._userProviderSettings.has(userA), false);
      assert.equal(mock._userProviderSettings.has(userB), true);

      const alicePostDelete = await getUserProviderCredentialsAsync(userA);
      assert.deepEqual(alicePostDelete, {});

      const bobPostDelete = await getUserProviderCredentialsAsync(userB);
      assert.equal(bobPostDelete.groqApiKey, 'gsk_bob_different_key_789');
    });

    it('rejects disallowed or anonymous UIDs to prevent data cross-contamination', async () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const disallowedUids = ['', 'anonymous', 'guest', 'guest-1234', 'dev_user', '__proto__'];
      for (const uid of disallowedUids) {
        await assert.rejects(
          async () => {
            await saveUserProviderCredentialsAsync(uid, { geminiApiKey: 'test-key' });
          },
          /Authenticated user UID is required/,
          `Expected rejection for UID "${uid}"`
        );
      }
    });

    it('fails decryption cleanly if a ciphertext is transplanted across UIDs (AAD tamper protection)', async () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const userA = 'firebase-uid-alice-secure-1';
      const attackerUid = 'firebase-uid-attacker-cross-swap-2';

      await saveUserProviderCredentialsAsync(userA, {
        geminiApiKey: 'AIzaSyProtectedAliceSecret',
      });

      const aliceEnvelope = mock._userProviderSettings.get(userA)!.encrypted_record;

      // Attacker copies Alice's encrypted envelope into their own Supabase row
      mock._userProviderSettings.set(attackerUid, {
        uid: attackerUid,
        encrypted_record: aliceEnvelope,
        updated_at: new Date().toISOString(),
      });

      // Attacker attempts to read and decrypt Alice's credentials under their own UID
      const attackerCreds = await getUserProviderCredentialsAsync(attackerUid);
      assert.deepEqual(
        attackerCreds,
        {},
        'Cross-UID transplanted ciphertext must fail decryption via AAD authentication tag check'
      );
    });
  });

  describe('3. chromaVectorStore with Supabase public.vector_memories', () => {
    it('persists and queries vector memories per-UID in Supabase public.vector_memories', async () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const userA = 'firebase-uid-alexa-3333';
      const userB = 'firebase-uid-brian-4444';

      const memA: ChromaVectorDocument = {
        id: 'mem-alexa-quantum-1',
        text: 'Alexa prefers Python and Quantum Computing algorithms with Qiskit.',
        embedding: generateEmbedding('Alexa prefers Python and Quantum Computing algorithms with Qiskit.'),
        metadata: {
          userId: userA,
          category: 'preference',
          topic: 'quantum',
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const memB: ChromaVectorDocument = {
        id: 'mem-brian-culinary-1',
        text: 'Brian enjoys artisanal sourdough baking and French pastry techniques.',
        embedding: generateEmbedding('Brian enjoys artisanal sourdough baking and French pastry techniques.'),
        metadata: {
          userId: userB,
          category: 'hobby',
          topic: 'baking',
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Persist to Supabase
      const savedA = await persistVectorMemory(memA, 'memories');
      const savedB = await persistVectorMemory(memB, 'memories');
      assert.equal(savedA, true);
      assert.equal(savedB, true);

      // Verify records in mock Supabase table
      assert.ok(mock._vectorMemories.has('mem-alexa-quantum-1'));
      assert.ok(mock._vectorMemories.has('mem-brian-culinary-1'));
      assert.equal(mock._vectorMemories.get('mem-alexa-quantum-1')!.uid, userA);
      assert.equal(mock._vectorMemories.get('mem-brian-culinary-1')!.uid, userB);

      // Query as User A: should only find Alexa's memory
      const alexaHits = await queryVectorMemories({
        uid: userA,
        queryText: 'quantum computing python',
        collectionName: 'memories',
      });

      assert.ok(alexaHits.length > 0, 'User A should receive search results');
      assert.equal(alexaHits[0].document.id, 'mem-alexa-quantum-1');
      assert.equal(alexaHits.every((h) => h.document.metadata.userId === userA), true);
      assert.equal(alexaHits.some((h) => h.document.id === 'mem-brian-culinary-1'), false);

      // Query as User B searching for "quantum": should return 0 results because B has no quantum memories
      const brianCrossHits = await queryVectorMemories({
        uid: userB,
        queryText: 'quantum computing python',
        collectionName: 'memories',
      });
      assert.equal(
        brianCrossHits.some((h) => h.document.id === 'mem-alexa-quantum-1'),
        false,
        'User B must never retrieve User A vector memories'
      );

      // Query as User B searching for "sourdough": finds Brian's memory
      const brianHits = await queryVectorMemories({
        uid: userB,
        queryText: 'sourdough baking',
        collectionName: 'memories',
      });
      assert.ok(brianHits.length > 0);
      assert.equal(brianHits[0].document.id, 'mem-brian-culinary-1');

      // Get by User
      const alexaDocs = await getVectorMemoriesByUser(userA, 'memories');
      assert.equal(alexaDocs.length, 1);
      assert.equal(alexaDocs[0].id, 'mem-alexa-quantum-1');

      const brianDocs = await getVectorMemoriesByUser(userB, 'memories');
      assert.equal(brianDocs.length, 1);
      assert.equal(brianDocs[0].id, 'mem-brian-culinary-1');

      // Delete User A memory
      const deleted = await deleteVectorMemory(userA, 'mem-alexa-quantum-1', 'memories');
      assert.equal(deleted, true);
      assert.equal(mock._vectorMemories.has('mem-alexa-quantum-1'), false);
      assert.equal(mock._vectorMemories.has('mem-brian-culinary-1'), true);

      // Delete by user
      const deletedCount = await deleteVectorMemoriesByUser(userB, 'memories');
      assert.equal(deletedCount, 1);
      assert.equal(mock._vectorMemories.has('mem-brian-culinary-1'), false);
    });

    it('falls back cleanly to local vector store when Supabase env vars are absent', async () => {
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      resetSupabaseAdminClient();

      const userFallback = 'firebase-uid-fallback-user-5555';
      const doc: ChromaVectorDocument = {
        id: 'mem-fallback-1',
        text: 'Local memory stored during offline or Supabase-absent mode.',
        embedding: generateEmbedding('Local memory stored during offline or Supabase-absent mode.'),
        metadata: {
          userId: userFallback,
          category: 'local',
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Persisting vector memory succeeds cleanly via local store fallback
      const saved = await persistVectorMemory(doc, 'memories_test_fallback');
      assert.equal(saved, true);

      // Querying succeeds cleanly via local store fallback
      const results = await queryVectorMemories({
        uid: userFallback,
        queryText: 'offline mode local memory',
        collectionName: 'memories_test_fallback',
      });
      assert.ok(results.length > 0);
      assert.equal(results[0].document.id, 'mem-fallback-1');

      // Telemetry reflects local store mode
      const client = new ChromaClient(path.join(tempDir, 'telemetry-test.json'));
      const tel = client.getPersistenceTelemetry();
      assert.equal(tel.supabaseConfigured, false);
      assert.equal(tel.storageEngineKind, 'embedded_json_persistent_store');
    });

    it('returns empty results immediately for disallowed or empty user IDs', async () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const invalidUids = ['', 'anonymous', 'guest', 'dev_user', '__proto__'];
      for (const uid of invalidUids) {
        const queryRes = await queryVectorMemories({
          uid,
          queryText: 'hello',
        });
        assert.deepEqual(queryRes, []);

        const docsRes = await getVectorMemoriesByUser(uid);
        assert.deepEqual(docsRes, []);

        const delRes = await deleteVectorMemory(uid, 'some-id');
        assert.equal(delRes, false);
      }
    });

    it('supports updateAsync and startup hydrateFromSupabase without clobbering newer in-memory docs', async () => {
      const mock = createMockSupabaseClient();
      setSupabaseAdminForTests(mock);

      const clientA = new ChromaClient(path.join(tempDir, 'hydrate-seed.json'));
      const colA = clientA.getOrCreateCollection<{ userId: string; stage?: string }>('memories');
      await colA.upsertAsync({
        id: 'hydrate-doc-1',
        text: 'Initial cloud vector memory',
        metadata: { userId: 'firebase-uid-hydrate-777', stage: 'v1' },
      });

      const updated = await colA.updateAsync('hydrate-doc-1', {
        text: 'Updated cloud vector memory via updateAsync',
        metadata: { userId: 'firebase-uid-hydrate-777', stage: 'v2' },
      });
      assert.ok(updated);
      assert.equal(mock._vectorMemories.get('hydrate-doc-1')?.text, 'Updated cloud vector memory via updateAsync');

      // Fresh client with an older local copy vs Supabase newer copy, plus a newer local doc that must not be clobbered
      const clientB = new ChromaClient(path.join(tempDir, 'hydrate-target.json'));
      const colB = clientB.getOrCreateCollection<{ userId: string; stage?: string }>('memories');
      colB.upsert({
        id: 'hydrate-doc-newer-local',
        text: 'Brand new local doc',
        metadata: { userId: 'firebase-uid-hydrate-777', stage: 'local-fresh' },
      });
      // Seed an older timestamp in Supabase for hydrate-doc-newer-local
      mock._vectorMemories.set('hydrate-doc-newer-local', {
        id: 'hydrate-doc-newer-local',
        uid: 'firebase-uid-hydrate-777',
        collection_name: 'memories',
        text: 'Stale cloud copy',
        embedding: generateEmbedding('Stale cloud copy'),
        metadata: { userId: 'firebase-uid-hydrate-777', stage: 'stale-cloud' },
        created_at: new Date(Date.now() - 60_000).toISOString(),
        updated_at: new Date(Date.now() - 60_000).toISOString(),
      });

      const hydrated = await clientB.hydrateFromSupabase();
      assert.ok(hydrated.loaded >= 1);
      assert.equal(colB.get('hydrate-doc-1')?.text, 'Updated cloud vector memory via updateAsync');
      assert.equal(colB.get('hydrate-doc-newer-local')?.text, 'Brand new local doc');
    });

    it('activates shared Supabase quota cooldown on exceed_egress_quota and stops repeated remote lookups', async () => {
      let queryCalls = 0;
      const quotaMock = {
        from() {
          return {
            select() {
              return {
                eq() {
                  return {
                    async maybeSingle() {
                      queryCalls += 1;
                      return {
                        data: null,
                        error: {
                          message:
                            'Service for this project is restricted due to the following violations: exceed_egress_quota.',
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        },
      } as unknown as SupabaseClient;

      const repo = new SupabaseProviderSettingsRepository(() => quotaMock);
      try {
        const first = await repo.get('firebase-uid-quota-test-1');
        assert.equal(first, null);
        assert.equal(isSupabaseInQuotaCooldown(), true);
        assert.equal(queryCalls, 1);

        const second = await repo.get('firebase-uid-quota-test-1');
        assert.equal(second, null);
        assert.equal(queryCalls, 1, 'Expected second lookup during cooldown to skip Supabase');
      } finally {
        recordSupabaseSuccess('read');
      }
    });
  });
});
