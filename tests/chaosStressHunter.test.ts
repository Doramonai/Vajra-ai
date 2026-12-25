/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Extreme Chaos Engineering, Concurrency, Failure-Injection & Hidden Bug Hunter Suite.
 * Covers:
 * 1. Distributed RuntimeStore races (Supabase expired-row CAS, same-ms CAS, short-TTL L1 clamping)
 * 2. Autonomous Agent chaos (abort during reasoning/tool retry, replan schema bug, checkpoint replan recovery)
 * 3. ChromaDB & Memory CRUD split-brain / rollback atomicity / pagination & metadata integrity
 * 4. Stream / HTTP 200 HTML / partial SSE / reasoning-only failure handling
 * 5. Security isolation (cross-user IDOR, replay tokens, prototype pollution, SSRF/URL validation, checksum tamper)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

import { HybridRuntimeStore } from '../src/server/state/runtimeStore.ts';
import {
  AGENT_TOOLS,
  InMemoryAgentCheckpointStore,
  executeAgentSubtask,
  runAutonomousAgent,
  type AgentCheckpoint,
} from '../src/lib/autonomousAgentEngine.ts';
import { ChromaClient, resetSupabaseTelemetryForTests } from '../src/db/chromaVectorStore.ts';
import { setSupabaseAdminForTests } from '../src/lib/supabaseAdmin.ts';
import {
  archiveTurnRecord,
  deleteMemoryRecord,
  getLongTermPersistentMemory,
  saveLongTermMemory,
  searchMemoryMessages,
  updateMemoryRecord,
} from '../src/db/store.ts';
import { createMemoryCrudRouter } from '../src/server/routes/memory.ts';
import { inspectOpenAiCompatHttp200Body, parseNonSseChatResponse, resolveEmptyChatResponseMessage } from '../src/lib/chatStreamRecovery.ts';
import { SSEParser } from '../src/lib/sseParser.ts';
import {
  issueToolConfirmationToken,
  validateChatToolArgs,
  verifyToolConfirmationTokenDistributed,
} from '../src/lib/toolSecurity.ts';

/**
 * In-memory deterministic fake Supabase table client implementing exact `.from(table)` filter semantics
 * (`select`, `insert`, `upsert`, `update`, `delete`, `eq`, `maybeSingle`) plus fault-injection hooks.
 */
function createFakeSupabaseRuntimeClient(options?: { failDeletes?: boolean; failUpdates?: boolean }) {
  const rows = new Map<string, Record<string, unknown>>();
  type QueryResult = { data: unknown; error: unknown };
  interface FakeQueryBuilder {
    select: () => FakeQueryBuilder;
    insert: (row: Record<string, unknown>) => FakeQueryBuilder;
    upsert: (row: Record<string, unknown>) => FakeQueryBuilder;
    update: (patch: Record<string, unknown>) => FakeQueryBuilder;
    delete: () => FakeQueryBuilder;
    eq: (col: string, val: unknown) => FakeQueryBuilder;
    maybeSingle: () => Promise<QueryResult>;
    then: PromiseLike<QueryResult>['then'];
  }

  const makeQuery = (tableName: string) => {
    const filters: Array<{ col: string; val: unknown }> = [];
    let pendingAction: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
    let payloadData: Record<string, unknown> = {};
    let selectAfterWrite = false;

    const applyFilters = (entries: Array<[string, Record<string, unknown>]>) =>
      entries.filter(([, row]) => filters.every((f) => row[f.col] === f.val));

    const execute = async (): Promise<QueryResult> => {
      if (pendingAction === 'insert') {
        const key = String(payloadData.key || '');
        if (rows.has(key)) {
          return {
            data: null,
            error: { code: '23505', message: 'duplicate key value violates unique constraint' },
          };
        }
        rows.set(key, { ...payloadData });
        return { data: [rows.get(key)], error: null };
      }

      if (pendingAction === 'upsert') {
        const key = String(payloadData.key || '');
        rows.set(key, { ...payloadData });
        return { data: [rows.get(key)], error: null };
      }

      if (pendingAction === 'update') {
        if (options?.failUpdates) {
          return { data: null, error: { message: 'Injected Supabase update failure' } };
        }
        const matched = applyFilters(Array.from(rows.entries()));
        const updatedRows: Array<Record<string, unknown>> = [];
        for (const [k, r] of matched) {
          const next = { ...r, ...payloadData };
          rows.set(k, next);
          updatedRows.push({ ...next });
        }
        return { data: selectAfterWrite ? updatedRows : null, error: null };
      }

      if (pendingAction === 'delete') {
        if (options?.failDeletes) {
          return { data: null, error: { message: 'Injected Supabase delete failure' } };
        }
        const matched = applyFilters(Array.from(rows.entries()));
        const deletedRows: Array<Record<string, unknown>> = [];
        for (const [k, r] of matched) {
          rows.delete(k);
          deletedRows.push({ ...r });
        }
        return { data: selectAfterWrite ? deletedRows : null, error: null };
      }

      // select
      const matched = applyFilters(Array.from(rows.entries())).map(([, r]) => ({ ...r }));
      return { data: matched, error: null };
    };

    const builder: FakeQueryBuilder = {
      select: () => {
        if (pendingAction === 'update' || pendingAction === 'delete' || pendingAction === 'insert') {
          selectAfterWrite = true;
        } else {
          pendingAction = 'select';
        }
        return builder;
      },
      insert: (row: Record<string, unknown>) => {
        pendingAction = 'insert';
        payloadData = row;
        return builder;
      },
      upsert: (row: Record<string, unknown>) => {
        pendingAction = 'upsert';
        payloadData = row;
        return builder;
      },
      update: (patch: Record<string, unknown>) => {
        pendingAction = 'update';
        payloadData = patch;
        return builder;
      },
      delete: () => {
        pendingAction = 'delete';
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push({ col, val });
        return builder;
      },
      maybeSingle: async () => {
        const res = await execute();
        return {
          data: Array.isArray(res.data) ? res.data[0] ?? null : res.data,
          error: res.error,
        };
      },
      then: (resolve, reject) => execute().then(resolve, reject),
    };
    void tableName;
    return builder;
  };

  return {
    rows,
    from: (tableName: string) => makeQuery(tableName),
  };
}

// ============================================================================
// 1. DISTRIBUTED RUNTIME STORE CHAOS & RACES
// ============================================================================

type StoreSupabaseClient = ReturnType<
  NonNullable<ConstructorParameters<typeof HybridRuntimeStore>[0]['supabaseClientProvider']>
>;

test('Chaos 1A: Supabase compareAndSwap treats expired rows as null and allows dead-worker lease takeover', async () => {
  const sb = createFakeSupabaseRuntimeClient();
  const store = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => sb as unknown as StoreSupabaseClient,
  });
  // Seed an ALREADY EXPIRED worker lock directly in Supabase
  sb.rows.set('tattva:rt:worker:lease:job-99', {
    key: 'tattva:rt:worker:lease:job-99',
    value: { owner: 'dead-worker', seq: 1 },
    expires_at: new Date(Date.now() - 5000).toISOString(),
    updated_at: new Date(Date.now() - 10000).toISOString(),
  });

  const takeover = await store.compareAndSwap<{ owner: string; seq: number }>(
    'worker:lease:job-99',
    (cur) => cur === null,
    { owner: 'live-worker-B', seq: 2 },
    30
  );

  assert.equal(takeover.backend, 'supabase');
  assert.equal(
    takeover.swapped,
    true,
    'Expired Supabase row must pass null to compareAndSwap predicate so a live worker can recover expired lease'
  );
  const current = await store.get<{ owner: string; seq: number }>('worker:lease:job-99');
  assert.equal(current?.owner, 'live-worker-B');
});

test('Chaos 1B: Supabase same-millisecond compareAndSwap blocks stale concurrent CAS race (monotonic updated_at)', async () => {
  const sb = createFakeSupabaseRuntimeClient();
  const storeA = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => sb as unknown as StoreSupabaseClient,
  });
  const storeB = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => sb as unknown as StoreSupabaseClient,
  });

  await storeA.set('cas:same-ms:counter', { count: 1 }, 60);

  // Force the exact same updated_at millisecond to verify two sequential writes in 1ms advance version strictly
  const origDateNow = Date.now;
  const fixedMs = origDateNow();
  Date.now = () => fixedMs;
  try {
    const first = await storeA.compareAndSwap<{ count: number }>(
      'cas:same-ms:counter',
      (cur) => cur?.count === 1,
      { count: 2 },
      60
    );
    const updatedRowAfterFirst = sb.rows.get('tattva:rt:cas:same-ms:counter');
    assert.equal(first.backend, 'supabase');
    assert.equal(first.swapped, true);

    const second = await storeB.compareAndSwap<{ count: number }>(
      'cas:same-ms:counter',
      (cur) => cur?.count === 2,
      { count: 3 },
      60
    );
    const updatedRowAfterSecond = sb.rows.get('tattva:rt:cas:same-ms:counter');
    assert.equal(second.backend, 'supabase');
    assert.equal(second.swapped, true);
    assert.notEqual(
      updatedRowAfterFirst?.updated_at,
      updatedRowAfterSecond?.updated_at,
      'Consecutive Supabase CAS writes in same millisecond must have distinct updated_at tokens'
    );
  } finally {
    Date.now = origDateNow;
  }
});

test('Chaos 1C: Short-TTL key (1s) read from Supabase does NOT get extended to 60s in L1 fallback on subsequent outage', async () => {
  let sbDown = false;
  const baseSb = createFakeSupabaseRuntimeClient();
  const proxySb = {
    from: (table: string) => {
      if (sbDown) {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => {
                throw new Error('Supabase network partition');
              },
            }),
          }),
        };
      }
      return baseSb.from(table);
    },
  };
  const store = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => proxySb as unknown as StoreSupabaseClient,
  });
  const writeRes = await store.setWithStatus('short:nonce:1', { nonce: 'abc' }, 1);
  assert.equal(writeRes.backend, 'supabase');
  // Re-read after 50ms while Supabase is healthy (triggers L1 hydration from get())
  const v1 = await store.get<{ nonce: string }>('short:nonce:1');
  assert.equal(v1?.nonce, 'abc');

  // Wait >1.05s for the 1s TTL to genuinely expire, THEN simulate Supabase outage
  await new Promise((r) => setTimeout(r, 1100));
  sbDown = true;

  const afterExpiry = await store.get<{ nonce: string }>('short:nonce:1');
  assert.equal(
    afterExpiry,
    null,
    'Expired 1s key must NOT resurrect from L1 memory for 60s during Supabase outage'
  );
});

test('Chaos 1D: Simultaneous worker contention on 20 concurrent setIfNotExists claims yields exactly 1 winner', async () => {
  const sb = createFakeSupabaseRuntimeClient();
  const workers = Array.from(
    { length: 20 },
    () =>
      new HybridRuntimeStore({
        disableExternal: true,
        supabaseTable: 'runtime_store',
        supabaseClientProvider: () => sb as unknown as StoreSupabaseClient,
      })
  );
  const results = await Promise.all(
    workers.map((w, idx) => w.setIfNotExists('distributed:job:42', { worker: idx }, 30))
  );
  const winners = results.filter((r) => r.acquired);
  assert.equal(winners.length, 1, 'Exactly one concurrent worker should acquire a distributed claim');
  assert.equal(winners[0].backend, 'supabase');
});

test('Chaos 1E: Supabase deleteIfMatch treats expired rows as non-existent (returns false & cleans up)', async () => {
  const sb = createFakeSupabaseRuntimeClient();
  const store = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => sb as unknown as StoreSupabaseClient,
  });
  sb.rows.set('tattva:rt:expired:lock:1', {
    key: 'tattva:rt:expired:lock:1',
    value: { holder: 'crashed-node' },
    expires_at: new Date(Date.now() - 2000).toISOString(),
    updated_at: new Date(Date.now() - 5000).toISOString(),
  });

  const deleted = await store.deleteIfMatch<{ holder: string }>('expired:lock:1', () => true);
  assert.equal(deleted, false, 'Expired key must not be treated as a live match by deleteIfMatch');
});

// ============================================================================
// 2. AUTONOMOUS AGENT CHAOS (ABORT, REPLAN SCHEMA BUG, CHECKPOINT RESUME)
// ============================================================================

test('Chaos 2A: Aborting during no-tool reasoning/verifier subtask MUST NOT mark subtask as success or call LLM synthesis', async () => {
  const ac = new AbortController();
  ac.abort(new Error('Client disconnected mid-run'));

  let synthesisFetchCalled = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    synthesisFetchCalled = true;
    throw new Error('Unexpected upstream LLM fetch after abort');
  }) as unknown as typeof fetch;

  try {
    const subRes = await executeAgentSubtask(
      {
        id: 'step-reason-abort',
        title: 'Conceptual analysis',
        description: 'Analyze topic',
        assignedRole: 'researcher',
        dependencies: [],
        status: 'pending',
      },
      {
        signal: ac.signal,
        priorObservations: new Map(),
        options: { signal: ac.signal },
      }
    );
    assert.equal(subRes.evaluation, 'cancelled');

    // Also test abort triggering right when a no-tool subtask runs without pre-check (via post-callModel abort)
    const runRes = await runAutonomousAgent('Explain distributed consensus', {
      signal: ac.signal,
      maxSteps: 4,
    });
    assert.equal(runRes.ok, false);
    assert.equal(runRes.auditLog.aborted, true);
    assert.equal(synthesisFetchCalled, false, 'Aborted agent run must skip final synthesis LLM fetch call');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Chaos 2B: Aborted signal arriving mid-no-tool executeAgentSubtask returns evaluation="cancelled" instead of "success"', async () => {
  const ac = new AbortController();
  const origGroq = process.env.GROQ_API_KEY;
  const origGemini = process.env.GEMINI_API_KEY;
  const origNvidia = process.env.NVIDIA_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.NVIDIA_API_KEY;

  // Trigger abort via getter after initial `context.signal?.aborted` check passes
  let checks = 0;
  const trickySignal = {
    get aborted() {
      checks++;
      // First check is at executeAgentSubtask line 1376 (false), subsequent check inside callModelForText is true
      return checks >= 2;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as AbortSignal;

  try {
    const res = await executeAgentSubtask(
      {
        id: 'step-verify-abort',
        title: 'Verify answer',
        description: 'Final verifier',
        assignedRole: 'verifier',
        dependencies: [],
        status: 'pending',
      },
      {
        signal: trickySignal,
        priorObservations: new Map(),
        options: { signal: trickySignal },
      }
    );
    assert.equal(
      res.evaluation,
      'cancelled',
      'Aborted verifier/reasoning subtask must NEVER be recorded as verified/success'
    );
  } finally {
    if (origGroq !== undefined) process.env.GROQ_API_KEY = origGroq;
    if (origGemini !== undefined) process.env.GEMINI_API_KEY = origGemini;
    if (origNvidia !== undefined) process.env.NVIDIA_API_KEY = origNvidia;
  }
});

test('Chaos 2C: web_search failure replans to search_wikipedia with valid { query } schema argument', async () => {
  const origSearchExec = AGENT_TOOLS.web_search.execute;
  const origWikiExec = AGENT_TOOLS.search_wikipedia.execute;

  let wikiReceivedInput: Record<string, unknown> | null = null;
  AGENT_TOOLS.web_search.execute = async () => {
    throw new Error('Upstream DuckDuckGo 503 outage');
  };
  AGENT_TOOLS.search_wikipedia.execute = async (input) => {
    wikiReceivedInput = input;
    return { status: 'success', title: 'Quantum computing', summary: 'Quantum computing uses qubits.' };
  };

  try {
    const result = await runAutonomousAgent('search web for latest Quantum computing architecture', {
      searchEnabled: true,
      maxSteps: 6,
    });
    const wikiStep = result.steps.find((s) => s.toolName === 'search_wikipedia');
    assert.ok(wikiStep, 'Replan must invoke search_wikipedia');
    assert.equal(wikiStep.evaluation, 'success', `Expected search_wikipedia replan to succeed, got: ${wikiStep.observation}`);
    assert.ok(wikiReceivedInput?.query, 'Replanned search_wikipedia input must include valid "query" field');
    assert.equal(result.ok, true, `Expected full recovery & ok=true after replan, got: ${result.auditLog.verificationVerdict}`);
  } finally {
    AGENT_TOOLS.web_search.execute = origSearchExec;
    AGENT_TOOLS.search_wikipedia.execute = origWikiExec;
  }
});

test('Chaos 2D: Resuming interrupted checkpoint preserves fallbackToOriginalMap and marks recovered=true, ok=true', async () => {
  const store = new InMemoryAgentCheckpointStore();
  const checkpointId = 'cp-replan-chaos-1';

  // Seed checkpoint right after step-search-1 failed and spawned replan-search_wikipedia-1 before interruption
  const interruptedCheckpoint: AgentCheckpoint = {
    id: checkpointId,
    prompt: 'search web for Turing machine',
    userId: 'user-cp-1',
    plan: {
      id: checkpointId,
      userPrompt: 'search web for Turing machine',
      goalSummary: 'Test checkpoint resume after replan',
      complexity: 'moderate',
      planningStrategy: 'deterministic_rules',
      subtasks: [
        {
          id: 'step-search-1',
          title: 'Grounded web discovery',
          description: 'Search',
          assignedRole: 'researcher',
          requiredTool: 'web_search',
          toolInput: { query: 'Turing machine' },
          dependencies: [],
          status: 'failed',
          error: 'Simulated failure before crash',
        },
        {
          id: 'replan-search_wikipedia-123-1',
          title: 'Fallback search_wikipedia',
          description: 'Fallback',
          assignedRole: 'researcher',
          requiredTool: 'search_wikipedia',
          toolInput: { query: 'Turing machine' },
          dependencies: [],
          status: 'cancelled',
        },
        {
          id: 'step-verify-final',
          title: 'Verification & coherence validation',
          description: 'Verify',
          assignedRole: 'verifier',
          dependencies: ['replan-search_wikipedia-123-1'],
          status: 'pending',
        },
      ],
    },
    steps: [
      {
        stepNumber: 1,
        subtaskId: 'step-search-1',
        agentRole: 'researcher',
        action: 'Grounded web discovery',
        toolName: 'web_search',
        observation: 'Simulated failure before crash',
        evaluation: 'failure',
        durationMs: 12,
        timestamp: new Date().toISOString(),
      },
    ],
    completedSubtaskIds: [],
    failedSubtaskIds: ['step-search-1'],
    recoveredFailedIds: [],
    skippedSubtaskIds: [],
    blockedSubtaskIds: [],
    cancelledSubtaskIds: ['replan-search_wikipedia-123-1'],
    attemptedSubtaskIds: ['step-search-1', 'replan-search_wikipedia-123-1'],
    priorObservations: [],
    toolsInvoked: ['web_search'],
    totalToolCalls: 1,
    replanCount: 1,
    recovered: false,
    fallbackToOriginalMap: [['replan-search_wikipedia-123-1', 'step-search-1']],
    updatedAt: new Date().toISOString(),
  };

  store.save(interruptedCheckpoint);

  const origWiki = AGENT_TOOLS.search_wikipedia.execute;
  AGENT_TOOLS.search_wikipedia.execute = async () => ({
    status: 'success',
    title: 'Turing machine',
    summary: 'Mathematical model of computation defined by Alan Turing.',
  });

  try {
    const resumed = await runAutonomousAgent('search web for Turing machine', {
      userId: 'user-cp-1',
      checkpointId,
      checkpointStore: store,
      maxSteps: 6,
    });
    assert.equal(resumed.auditLog.resumedFromCheckpoint, true);
    assert.equal(
      resumed.ok,
      true,
      `Resumed replan must recover original failed step-search-1; verdict was: ${resumed.auditLog.verificationVerdict}`
    );
  } finally {
    AGENT_TOOLS.search_wikipedia.execute = origWiki;
  }
});

// ============================================================================
// 3. CHROMADB SPLIT-BRAIN & ATOMIC BACKUP ROLLBACK CHAOS
// ============================================================================

test('Chaos 3A: ChromaCollection deleteAsync/updateAsync rolls back L1 mutation when Supabase fails (prevents split-brain)', async () => {
  resetSupabaseTelemetryForTests();
  const fakeSb = {
    from: () => {
      interface FailingChromaBuilder {
        upsert: () => { error: { message: string } };
        delete: () => FailingChromaBuilder;
        eq: () => FailingChromaBuilder;
        then: PromiseLike<{ data: null; error: { message: string } }>['then'];
      }
      const builder: FailingChromaBuilder = {
        upsert: () => ({ error: { message: 'Supabase outage on update' } }),
        delete: () => builder,
        eq: () => builder,
        then: (resolve) =>
          Promise.resolve({ data: null, error: { message: 'Supabase outage on delete' } }).then(resolve),
      };
      return builder;
    },
  };

  const tempStoreFile = path.join(os.tmpdir(), `chaos-chroma-${Date.now()}.json`);
  setSupabaseAdminForTests(fakeSb as unknown as Parameters<typeof setSupabaseAdminForTests>[0]);
  try {
    const client = new ChromaClient(tempStoreFile);
    const col = client.getOrCreateCollection<{ userId: string }>('chaos_test_col');
    // Directly hydrate one clean local doc simulating an existing synced record
    col._hydrate([
      {
        id: 'doc-sync-1',
        text: 'Original synced text',
        embedding: new Array(128).fill(0.05),
        metadata: { userId: 'user-sync-1' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);

    // Inject update failure -> updateAsync must reject AND restore original L1 state
    await assert.rejects(
      () => col.updateAsync('doc-sync-1', { text: 'Corrupted local-only edit' }),
      /Upsert failed/i
    );
    assert.equal(
      col.get('doc-sync-1')?.text,
      'Original synced text',
      'Failed Supabase updateAsync must NOT leave unpersisted edit in L1 cache'
    );

    // Inject delete failure -> deleteAsync must reject AND restore deleted doc in L1 cache
    await assert.rejects(
      () => col.deleteAsync('doc-sync-1', 'user-sync-1'),
      /Delete failed/i
    );
    assert.ok(
      col.get('doc-sync-1'),
      'Failed Supabase deleteAsync must NOT silently remove doc from L1 cache (zombie state prevention)'
    );
  } finally {
    setSupabaseAdminForTests(null);
    resetSupabaseTelemetryForTests();
    for (const f of [tempStoreFile, `${tempStoreFile}.bak`]) {
      try { fs.unlinkSync(f); } catch {}
    }
  }
});

test('Chaos 3B: ChromaClient restoreBackup(replace) restores deleted docs_*/memories_neural_* collections if restore fails mid-way', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaos-rollback-'));
  const tempStoreFile = path.join(tempDir, 'chroma.json');
  try {
    const client = new ChromaClient(tempStoreFile);
    const memCol = client.getOrCreateCollection<{ userId: string }>('memories');
    const docsCol = client.getOrCreateCollection<{ userId: string }>('docs_gemini-embedding-001');
    memCol.upsert({ id: 'm-1', text: 'Base memory', metadata: { userId: 'u1' } });
    docsCol.upsert({
      id: 'd-1',
      text: 'Important uploaded PDF',
      embedding: [0.1, 0.2, 0.3],
      metadata: { userId: 'u1' },
    });
    client.flushSync();

    // Force flushSync failure right when restoreBackup saves to disk by replacing storeFile with a directory!
    const snapshot = client.exportBackup();
    const altColSnapshot = {
      schemaVersion: snapshot.schemaVersion,
      vectorDimensions: snapshot.vectorDimensions,
      collections: {
        memories: snapshot.collections.memories,
        // Intentionally omit `docs_gemini-embedding-001` so replace mode deletes it, then inject write failure!
      },
    };

    // Sabotage flushSync during restore
    const origFlush = client.flushSync.bind(client);
    client.flushSync = () => {
      throw new Error('Disk I/O ENOSPC failure during restore flush');
    };

    assert.throws(
      () => client.restoreBackup(altColSnapshot as unknown as Parameters<typeof client.restoreBackup>[0], 'replace'),
      /ENOSPC/
    );
    client.flushSync = origFlush;

    const restoredDocsCol = client.getOrCreateCollection('docs_gemini-embedding-001');
    assert.equal(
      restoredDocsCol.count(),
      1,
      'Failed replace restore must roll back deleted docs_* collections completely'
    );
    assert.equal(restoredDocsCol.get('d-1')?.text, 'Important uploaded PDF');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Chaos 3C: ChromaClient rejects same-length tampered backup snapshot checksum without touching live vectors', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chaos-tamper-'));
  const tempStoreFile = path.join(tempDir, 'chroma.json');
  try {
    const client = new ChromaClient(tempStoreFile);
    const col = client.getOrCreateCollection<{ userId: string }>('memories');
    col.upsert({ id: 'keep-1', text: 'Untouched data', metadata: { userId: 'u-tamper' } });
    const snap = JSON.parse(JSON.stringify(client.exportBackup()));
    // Same exact 14-char length to catch length-only checksum bypass!
    snap.collections.memories[0].text = 'Corrupted data';

    assert.throws(() => client.restoreBackup(snap, 'replace'), /checksum/i);
    assert.equal(col.get('keep-1')?.text, 'Untouched data');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. MEMORY CRUD PAGINATION, TAG/PIN METADATA & TENANT ISOLATION CHAOS
// ============================================================================

test('Chaos 4A: Memory CRUD supports >20 pagination, pinned-first sorting, tag filtering, sessionId LT filtering, and strict ownership', async () => {
  const uid = `chaos-mem-user-${Date.now()}`;
  const attackerUid = `chaos-mem-attacker-${Date.now()}`;

  // Temporarily isolate external embedding API calls so stress pagination stays fast & deterministic
  const savedEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
    CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
    CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
  };
  delete process.env.GEMINI_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;

  // Seed 24 memories in a specific session so offset=20 / limit=30 genuinely exceeds the old 20-item slice
  const createdIds: string[] = [];
  for (let i = 0; i < 24; i++) {
    const saved = await saveLongTermMemory({
      userId: uid,
      sessionId: 'sess-alpha',
      sourceType: 'chat',
      userQuery: `Unique query token_${i} ${Date.now()}`,
      aiResponse: `Unique response payload_${i}`,
    });
    createdIds.push(saved.id);
  }
  // Seed a memory in another session
  const betaSaved = await saveLongTermMemory({
    userId: uid,
    sessionId: 'sess-beta',
    sourceType: 'chat',
    userQuery: 'Beta session isolated memory',
    aiResponse: 'Should not leak into sess-alpha filter',
  });
  createdIds.push(betaSaved.id);

  // Pin & tag record #0 (which is the oldest so without pin sorting it would sit at index 23+)
  const targetPinId = createdIds[0];
  const patchRes = await updateMemoryRecord(
    targetPinId,
    { pinned: true, tags: ['priority', 'finance'] },
    uid
  );
  assert.equal(patchRes.updated, true);

  // Cross-user IDOR check on PATCH & DELETE
  const attackerPatch = await updateMemoryRecord(targetPinId, { text: 'HACKED' }, attackerUid);
  assert.equal(attackerPatch.forbidden, true);
  assert.equal(attackerPatch.updated, false);

  const attackerDel = await deleteMemoryRecord(targetPinId, attackerUid);
  assert.equal(attackerDel.forbidden, true);
  assert.equal(attackerDel.deleted, false);

  // Verify getLongTermPersistentMemory enforces sessionId filter properly
  const betaOnly = await getLongTermPersistentMemory(uid, undefined, { sessionId: 'sess-beta', limit: 50 });
  assert.equal(betaOnly.total, 1);
  assert.equal(betaOnly.items[0].sessionId, 'sess-beta');

  // Verify HTTP Memory CRUD Router pagination > 20, pinned-first ordering, and tag filter
  const app = express();
  app.use(express.json());
  app.use(
    '/api/memory',
    createMemoryCrudRouter({
      requireAuthMiddleware: (_req, _res, next) => next(),
      burstRateLimitMiddleware: (_req, _res, next) => next(),
      getAuthenticatedUserId: (req) => String(req.headers['x-test-uid'] || ''),
    })
  );

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Page 1 (limit=25, sessionId=sess-alpha) -> must return ALL 24 items, with pinned item FIRST!
    const page1Res = await fetch(`${baseUrl}/api/memory/list?sessionId=sess-alpha&limit=25&offset=0`, {
      headers: { 'x-test-uid': uid },
    });
    const page1 = await page1Res.json();
    assert.equal(page1.ok, true);
    assert.equal(page1.pagination.total, 24, 'Pagination total must not silently truncate at 20');
    assert.equal(page1.items.length, 24);
    assert.equal(page1.items[0].id, targetPinId, 'Pinned item must sort to index 0');
    assert.equal(page1.items[0].pinned, true);

    // Filter by tag=priority -> must find pinned item even though 23 newer records exist
    const tagRes = await fetch(`${baseUrl}/api/memory/list?tag=priority&limit=10`, {
      headers: { 'x-test-uid': uid },
    });
    const tagJson = await tagRes.json();
    assert.equal(tagJson.items.length, 1);
    assert.equal(tagJson.items[0].id, targetPinId);

    // Offset >= 20 must still return tail records
    const tailRes = await fetch(`${baseUrl}/api/memory/list?sessionId=sess-alpha&limit=10&offset=20`, {
      headers: { 'x-test-uid': uid },
    });
    const tailJson = await tailRes.json();
    assert.equal(tailJson.items.length, 4);

    // Attacker HTTP DELETE must return 403
    const attackHttp = await fetch(`${baseUrl}/api/memory/${targetPinId}`, {
      method: 'DELETE',
      headers: { 'x-test-uid': attackerUid },
    });
    assert.equal(attackHttp.status, 403);

    // Concurrency test: simultaneous PATCH + archival on owner
    await Promise.all([
      updateMemoryRecord(createdIds[1], { tags: ['concurrent-a'] }, uid),
      updateMemoryRecord(createdIds[1], { pinned: true }, uid),
      archiveTurnRecord({
        userId: uid,
        sessionId: 'sess-alpha',
        userPrompt: 'Concurrent turn',
        modelReply: 'Concurrent reply',
        modelName: 'test-model',
        provider: 'test',
        latencyMs: 5,
        sourceType: 'chat',
      }),
    ]);
  } finally {
    server.close();
    if (savedEnv.GEMINI_API_KEY !== undefined) process.env.GEMINI_API_KEY = savedEnv.GEMINI_API_KEY;
    if (savedEnv.NVIDIA_API_KEY !== undefined) process.env.NVIDIA_API_KEY = savedEnv.NVIDIA_API_KEY;
    if (savedEnv.CLOUDFLARE_API_TOKEN !== undefined) process.env.CLOUDFLARE_API_TOKEN = savedEnv.CLOUDFLARE_API_TOKEN;
    if (savedEnv.CLOUDFLARE_ACCOUNT_ID !== undefined) process.env.CLOUDFLARE_ACCOUNT_ID = savedEnv.CLOUDFLARE_ACCOUNT_ID;
    // Clean up test records from live Chroma collection so we don't leave test debris behind
    for (const id of createdIds) {
      await deleteMemoryRecord(id, uid).catch(() => {});
    }
    const leftovers = await searchMemoryMessages('', uid, { limit: 200 });
    for (const item of leftovers.items) {
      await deleteMemoryRecord(item.id, uid).catch(() => {});
    }
  }
});

// ============================================================================
// 5. STREAMING PARSER, HTTP 200 HTML TRAP & SECURITY TOOL CHAOS
// ============================================================================

test('Chaos 5A: SSEParser, HTTP 200 HTML error trap, and reasoning-only empty stream recovery', () => {
  // Split UTF-8 / chunked CRLF + missing space after colon + trailing unflushed chunk
  const parser = new SSEParser();
  const c1 = parser.push('data:{"delta":"नमस्ते"}\r\n\r\ndata: {"delta":');
  assert.equal(c1.length, 1);
  assert.equal(JSON.parse(c1[0].data).delta, 'नमस्ते');
  const c2 = parser.push('" दुनिया"}\n\ndata:{"done":true}');
  assert.equal(c2.length, 1);
  assert.equal(JSON.parse(c2[0].data).delta, ' दुनिया');
  const c3 = parser.finish();
  assert.equal(c3.length, 1);
  assert.equal(JSON.parse(c3[0].data).done, true);

  // HTTP 200 HTML error proxy trap
  const htmlInspect = inspectOpenAiCompatHttp200Body('<!DOCTYPE html><html><body>Cloudflare Access Login</body></html>');
  assert.equal(htmlInspect.kind, 'html');
  assert.throws(
    () =>
      parseNonSseChatResponse('<html><body>502 Bad Gateway</body></html>', {
        ok: true,
        status: 200,
        contentType: 'text/html',
        endpoint: '/api/chat?key=AIzaSySecret123456',
      }),
    (err: unknown) => {
      const typedErr = err as { code?: string; message?: string };
      return typedErr.code === 'INVALID_HTML_RESPONSE' && !String(typedErr.message).includes('AIzaSySecret');
    }
  );

  // Reasoning-only empty stream message
  const emptyReasonMsg = resolveEmptyChatResponseMessage({ hasReasoningOnly: true, reasoningChars: 420 });
  assert.match(emptyReasonMsg, /thinking tokens/i);
});

test('Chaos 5B: Tool validation strips __proto__/constructor, blocks non-http schemes, and blocks HMAC replay across instances', async () => {
  const maliciousPayload = JSON.parse('{"query":"test","__proto__":{"isAdmin":true},"constructor":{"bad":1}}');
  const res = validateChatToolArgs('web_search', maliciousPayload);
  assert.equal(res.valid, true);
  assert.equal(({} as Record<string, unknown>).isAdmin, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(res.args, '__proto__'), false);

  const fileUrlCheck = validateChatToolArgs('fetch_webpage', { url: 'file:///etc/passwd' });
  assert.equal(fileUrlCheck.valid, false);

  const args = { actionName: 'wipe_cache', scope: 'session' };
  const token = issueToolConfirmationToken({ uid: 'user-replay-1', toolName: 'sensitive_system_action', args });
  const sharedSb = createFakeSupabaseRuntimeClient();
  const instanceA = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => sharedSb as unknown as StoreSupabaseClient,
  });
  const instanceB = new HybridRuntimeStore({
    disableExternal: true,
    supabaseTable: 'runtime_store',
    supabaseClientProvider: () => sharedSb as unknown as StoreSupabaseClient,
  });

  const first = await verifyToolConfirmationTokenDistributed(
    token,
    { uid: 'user-replay-1', toolName: 'sensitive_system_action', args, consume: true },
    instanceA
  );
  assert.equal(first.valid, true);

  const replayOnB = await verifyToolConfirmationTokenDistributed(
    token,
    { uid: 'user-replay-1', toolName: 'sensitive_system_action', args, consume: true },
    instanceB
  );
  assert.equal(replayOnB.valid, false, 'Confirmation token must be rejected on replay from a second instance');
});
