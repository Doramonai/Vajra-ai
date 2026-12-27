/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit test for offlineCache stripping thought, rawThought, and thoughtSummary before IndexedDB persistence.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cacheRecentConversations,
  loadCachedConversations,
  setOfflineQueueAdapterForTests,
  type OfflineQueueAdapter,
} from '../src/lib/offlineCache.ts';
import type { ChatSession } from '../src/types.ts';

interface PersistedSessionsRecord {
  updatedAt: string;
  sessions: Array<{
    id: string;
    title: string;
    messages: Array<Record<string, unknown>>;
  }>;
}

test('offlineCache strips thought, rawThought, and thoughtSummary before IndexedDB persistence while preserving UI metadata', async () => {
  const store = new Map<string, unknown>();
  const mockAdapter: OfflineQueueAdapter = {
    async getItem<T>(key: string): Promise<T | null> {
      return store.has(key) ? (store.get(key) as T) : null;
    },
    async setItem<T>(key: string, value: T): Promise<unknown> {
      store.set(key, value);
      return value;
    },
    async removeItem(key: string): Promise<void> {
      store.delete(key);
    },
  };

  setOfflineQueueAdapterForTests(mockAdapter);

  try {
    const testSessions = [
      {
        id: 'session-1',
        title: 'Test Session',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [
          {
            id: 'msg-1',
            role: 'model' as const,
            content: 'Hello world',
            timestamp: '12:00 PM',
            modelName: 'Gemini 3.6 Flash',
            provider: 'Gemini',
            latencyMs: 320,
            thinkingLevel: 'MEDIUM',
            sources: [{ title: 'Example', url: 'https://example.com' }],
            thought: 'Secret reasoning thought process',
            rawThought: 'Raw reasoning stream',
            thoughtSummary: 'Summary of thoughts',
          },
        ],
      },
    ] as ChatSession[];

    await cacheRecentConversations('test_user', testSessions);

    const storedKey = 'cached_sessions_test_user';
    assert.ok(store.has(storedKey), 'Persisted record should exist in storage');

    const persisted = store.get(storedKey) as PersistedSessionsRecord | undefined;
    assert.ok(persisted && Array.isArray(persisted.sessions));

    const msg = persisted.sessions[0].messages[0];
    assert.equal(msg.content, 'Hello world');
    assert.equal(msg.modelName, 'Gemini 3.6 Flash');
    assert.equal(msg.provider, 'Gemini');
    assert.equal(msg.latencyMs, 320);
    assert.equal(msg.thinkingLevel, 'MEDIUM');
    assert.deepEqual(msg.sources, [{ title: 'Example', url: 'https://example.com' }]);

    assert.equal('thought' in msg, false, 'thought key must be stripped before persistence');
    assert.equal('rawThought' in msg, false, 'rawThought key must be stripped before persistence');
    assert.equal('thoughtSummary' in msg, false, 'thoughtSummary key must be stripped before persistence');

    // Legacy read path also strips any stale thought fields if present in IndexedDB
    store.set('cached_sessions_legacy_user', {
      updatedAt: new Date().toISOString(),
      sessions: [
        {
          id: 'session-legacy',
          title: 'Legacy',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [
            {
              id: 'msg-legacy',
              role: 'model',
              content: 'Visible legacy answer',
              timestamp: '12:01 PM',
              thought: 'Legacy leaked thought',
              rawThought: 'Legacy raw thought',
              thoughtSummary: 'Legacy summary',
            },
          ],
        },
      ],
    });
    const loadedLegacy = await loadCachedConversations('legacy_user');
    assert.ok(loadedLegacy && loadedLegacy.length === 1);
    const legacyMsg = loadedLegacy[0].messages[0] as unknown as Record<string, unknown>;
    assert.equal(legacyMsg.content, 'Visible legacy answer');
    assert.equal('thought' in legacyMsg, false);
    assert.equal('rawThought' in legacyMsg, false);
    assert.equal('thoughtSummary' in legacyMsg, false);
  } finally {
    setOfflineQueueAdapterForTests(null);
  }
});
