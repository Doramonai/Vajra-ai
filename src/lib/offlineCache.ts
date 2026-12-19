/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline-First Chat Cache & Draft Queue (v20)
 * Uses `localforage` (IndexedDB) to persist:
 * - Recent conversations (for reading past chats offline)
 * - Unsent composer drafts per session
 * - Queued offline user prompts (never fake-sent; auto-retried when back online)
 */

import localforage from 'localforage';
import type { ChatSession } from '../types';

export interface OfflineQueuedAttachment {
  data: string;
  fileUri?: string;
  mimeType: string;
  name: string;
  size?: number;
  previewUrl?: string;
}

export interface OfflineQueuedMessage {
  id: string;
  sessionId: string;
  prompt: string;
  attachments?: OfflineQueuedAttachment[];
  crossVerify?: boolean;
  createdAt: string;
}

const offlineStore = localforage.createInstance({
  name: 'OmniAgentOfflineDB',
  storeName: 'offline_cache_v20',
  description: 'Offline-first chat cache, composer drafts, and unsent retry queue',
});

const MAX_CACHED_SESSIONS = 30;
const MAX_QUEUED_MESSAGES = 25;

function sanitizeScope(scope: string): string {
  return String(scope || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'guest';
}

export async function cacheRecentConversations(scope: string, sessions: ChatSession[]): Promise<void> {
  try {
    const key = `cached_sessions_${sanitizeScope(scope)}`;
    const trimmed = sessions.slice(0, MAX_CACHED_SESSIONS).map((s) => ({
      ...s,
      messages: (s.messages || []).slice(-120),
    }));
    await offlineStore.setItem(key, {
      updatedAt: new Date().toISOString(),
      sessions: trimmed,
    });
  } catch {
    // non-fatal cache write failure
  }
}

export async function loadCachedConversations(scope: string): Promise<ChatSession[] | null> {
  try {
    const key = `cached_sessions_${sanitizeScope(scope)}`;
    const rec = await offlineStore.getItem<{ updatedAt: string; sessions: ChatSession[] }>(key);
    if (rec && Array.isArray(rec.sessions) && rec.sessions.length > 0) {
      return rec.sessions;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveComposerDraft(sessionId: string, text: string): Promise<void> {
  try {
    const key = `draft_${sanitizeScope(sessionId)}`;
    if (!text) {
      await offlineStore.removeItem(key);
      return;
    }
    await offlineStore.setItem(key, {
      text: text.slice(0, 32000),
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // non-fatal
  }
}

export async function loadComposerDraft(sessionId: string): Promise<string> {
  try {
    const key = `draft_${sanitizeScope(sessionId)}`;
    const rec = await offlineStore.getItem<{ text: string; updatedAt: string }>(key);
    return typeof rec?.text === 'string' ? rec.text : '';
  } catch {
    return '';
  }
}

export async function clearComposerDraft(sessionId: string): Promise<void> {
  try {
    await offlineStore.removeItem(`draft_${sanitizeScope(sessionId)}`);
  } catch {
    // non-fatal
  }
}

export async function getOfflineQueue(scope: string): Promise<OfflineQueuedMessage[]> {
  try {
    const key = `queue_${sanitizeScope(scope)}`;
    const items = await offlineStore.getItem<OfflineQueuedMessage[]>(key);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export async function enqueueOfflineMessage(
  scope: string,
  item: Omit<OfflineQueuedMessage, 'id' | 'createdAt'>
): Promise<OfflineQueuedMessage> {
  const queued: OfflineQueuedMessage = {
    ...item,
    id: `offline-q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  try {
    const key = `queue_${sanitizeScope(scope)}`;
    const existing = await getOfflineQueue(scope);
    const next = [...existing, queued].slice(-MAX_QUEUED_MESSAGES);
    await offlineStore.setItem(key, next);
  } catch {
    // best-effort persistence
  }
  return queued;
}

export async function removeOfflineQueuedMessage(scope: string, id: string): Promise<OfflineQueuedMessage[]> {
  try {
    const key = `queue_${sanitizeScope(scope)}`;
    const existing = await getOfflineQueue(scope);
    const next = existing.filter((m) => m.id !== id);
    await offlineStore.setItem(key, next);
    return next;
  } catch {
    return [];
  }
}
