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
  setOfflineQueueAdapterForTests,
  type OfflineQueueAdapter,
} from '../src/lib/offlineCache.ts';
import type { ChatSession } from '../types';

test('offlineCache strips thought, rawThought, and thoughtSummary before IndexedDB persistence', async () => {
  const store = new Map<string, any>();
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
    const testSessions: ChatSession[] = [
      {
        id: 'session-1',
        title: 'Test Session',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [
          {
            id: 'msg-1',
            role: 'model',
            content: 'Hello world',
            timestamp: '12:00 PM',
            thought: 'Secret reasoning thought process',
            rawThought: 'Raw reasoning stream',
            thoughtSummary: 'Summary of thoughts',
          },
        ],
      },
    ];

    await cacheRecentConversations('test_user', testSessions);

    const storedKey = 'cached_sessions_test_user';
    assert.ok(store.has(storedKey), 'Persisted record should exist in storage');

    const persisted = store.get(storedKey);
    assert.ok(persisted && Array.isArray(persisted.sessions));

    const msg = persisted.sessions[0].messages[0];
    assert.equal(msg.content, 'Hello world');
    assert.equal(msg.thought, undefined, 'thought must be stripped before persistence');
    assert.equal(msg.rawThought, undefined, 'rawThought must be stripped before persistence');
    assert.equal(msg.thoughtSummary, undefined, 'thoughtSummary must be stripped before persistence');
  } finally {
    setOfflineQueueAdapterForTests(null);
  }
});
