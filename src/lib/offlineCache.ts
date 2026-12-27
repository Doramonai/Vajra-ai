/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline-First Chat Cache & Reliable Delivery Queue
 * Uses `localforage` (IndexedDB) to persist:
 * - Recent conversations (for reading past chats offline)
 * - Unsent composer drafts per session
 * - Queued offline user prompts with explicit state machine, stable idempotency keys,
 *   bounded exponential-backoff retries, cross-tab flush locking, and crash/reload recovery.
 *
 * Messages are ONLY removed from persistent storage after confirmed delivery
 * or explicit user cancellation.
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

export type OfflineMessageStatus = 'queued' | 'sending' | 'failed' | 'delivered';

export interface OfflineQueuedMessage {
  id: string;
  idempotencyKey: string;
  sessionId: string;
  prompt: string;
  attachments?: OfflineQueuedAttachment[];
  crossVerify?: boolean;
  status: OfflineMessageStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OfflineQueueAdapter {
  getItem<T>(key: string): Promise<T | null>;
  setItem<T>(key: string, value: T): Promise<unknown>;
  removeItem(key: string): Promise<void>;
}

const defaultOfflineStore = localforage.createInstance({
  name: 'OmniAgentOfflineDB',
  storeName: 'offline_cache_v20',
  description: 'Offline-first chat cache, composer drafts, and reliable delivery queue',
});

let queueAdapter: OfflineQueueAdapter = defaultOfflineStore;

export function setOfflineQueueAdapterForTests(adapter: OfflineQueueAdapter | null): void {
  queueAdapter = adapter ?? defaultOfflineStore;
}

const MAX_CACHED_SESSIONS = 30;
const MAX_QUEUED_MESSAGES = 50;
const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_RETRY_BACKOFF_MS = 2_000;
const MAX_RETRY_BACKOFF_MS = 60_000;
const STALE_SENDING_LEASE_MS = 45_000;

function sanitizeScope(scope: string): string {
  return String(scope || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'guest';
}

function queueStorageKey(scope: string): string {
  return `queue_${sanitizeScope(scope)}`;
}

function generateId(prefix: string): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return `${prefix}-${globalThis.crypto.randomUUID()}`;
    }
  } catch {
    // fallback below
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeQueuedItem(raw: unknown): OfflineQueuedMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : '';
  if (!id) return null;
  const createdAt = typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString();
  const status: OfflineMessageStatus =
    r.status === 'sending' || r.status === 'failed' || r.status === 'delivered'
      ? r.status
      : 'queued';
  const attempts =
    typeof r.attempts === 'number' && Number.isFinite(r.attempts) && r.attempts >= 0
      ? Math.floor(r.attempts)
      : 0;
  const maxAttempts =
    typeof r.maxAttempts === 'number' && Number.isFinite(r.maxAttempts) && r.maxAttempts > 0
      ? Math.floor(r.maxAttempts)
      : DEFAULT_MAX_ATTEMPTS;
  return {
    id,
    idempotencyKey:
      typeof r.idempotencyKey === 'string' && r.idempotencyKey.trim()
        ? r.idempotencyKey.trim()
        : `idem-${id}`,
    sessionId: typeof r.sessionId === 'string' ? r.sessionId : 'default',
    prompt: typeof r.prompt === 'string' ? r.prompt : '',
    attachments: Array.isArray(r.attachments) ? (r.attachments as OfflineQueuedAttachment[]) : undefined,
    crossVerify: r.crossVerify === true ? true : undefined,
    status,
    attempts,
    maxAttempts,
    nextRetryAt: typeof r.nextRetryAt === 'number' && Number.isFinite(r.nextRetryAt) ? r.nextRetryAt : undefined,
    lastError: typeof r.lastError === 'string' ? r.lastError : undefined,
    createdAt,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : createdAt,
  };
}

export function computeOfflineRetryDelayMs(attempts: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempts));
  return Math.min(MAX_RETRY_BACKOFF_MS, BASE_RETRY_BACKOFF_MS * Math.pow(2, safeAttempt - 1));
}

function stripLegacyThoughtsDeep(val: unknown): unknown {
  if (!val || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map(stripLegacyThoughtsDeep);
  }
  return Object.fromEntries(
    Object.entries(val as Record<string, unknown>)
      .filter(([k]) => k !== 'thought' && k !== 'rawThought' && k !== 'thoughtSummary')
      .map(([k, v]) => [k, stripLegacyThoughtsDeep(v)])
  );
}

function stripLegacyThoughts(sessions: ChatSession[]): ChatSession[] {
  return stripLegacyThoughtsDeep(sessions) as ChatSession[];
}

const safeQueueAdapter: OfflineQueueAdapter = {
  async getItem<T>(key: string): Promise<T | null> {
    return await queueAdapter.getItem<T>(key);
  },
  async setItem<T>(key: string, value: T): Promise<unknown> {
    const sanitized = stripLegacyThoughtsDeep(value);
    return await queueAdapter.setItem(key, sanitized);
  },
  async removeItem(key: string): Promise<void> {
    return await queueAdapter.removeItem(key);
  },
};

export async function cacheRecentConversations(scope: string, sessions: ChatSession[]): Promise<void> {
  try {
    const key = `cached_sessions_${sanitizeScope(scope)}`;
    const trimmed = stripLegacyThoughts(sessions.slice(0, MAX_CACHED_SESSIONS)).map((s) => ({
      ...s,
      messages: (s.messages || []).slice(-120),
    }));
    await safeQueueAdapter.setItem(key, {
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
    const rec = await safeQueueAdapter.getItem<{ updatedAt: string; sessions: ChatSession[] }>(key);
    if (rec && Array.isArray(rec.sessions) && rec.sessions.length > 0) {
      return stripLegacyThoughts(rec.sessions);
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
      await queueAdapter.removeItem(key);
      return;
    }
    await queueAdapter.setItem(key, {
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
    const rec = await queueAdapter.getItem<{ text: string; updatedAt: string }>(key);
    return typeof rec?.text === 'string' ? rec.text : '';
  } catch {
    return '';
  }
}

export async function clearComposerDraft(sessionId: string): Promise<void> {
  try {
    await queueAdapter.removeItem(`draft_${sanitizeScope(sessionId)}`);
  } catch {
    // non-fatal
  }
}

// Per-scope in-process mutation serializer to prevent concurrent read-modify-write lost updates
const scopeLocks = new Map<string, Promise<unknown>>();
async function withQueueLock<T>(scope: string, fn: () => Promise<T>): Promise<T> {
  const key = queueStorageKey(scope);
  const prev = scopeLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  scopeLocks.set(key, prev.then(() => gate));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (scopeLocks.get(key) === gate) {
      scopeLocks.delete(key);
    }
  }
}

/**
 * Reads persisted queue items and automatically recovers any message stuck in
 * 'sending' past the lease window (e.g. browser tab crashed or reloaded mid-send).
 */
export async function getOfflineQueue(scope: string, now = Date.now()): Promise<OfflineQueuedMessage[]> {
  try {
    const key = queueStorageKey(scope);
    const items = await queueAdapter.getItem<unknown[]>(key);
    if (!Array.isArray(items)) return [];

    let changed = false;
    const normalized: OfflineQueuedMessage[] = [];
    for (const raw of items) {
      const item = normalizeQueuedItem(raw);
      if (!item || item.status === 'delivered') {
        changed = true;
        continue;
      }
      if (item.status === 'sending') {
        const updatedMs = Date.parse(item.updatedAt);
        if (!Number.isFinite(updatedMs) || now - updatedMs >= STALE_SENDING_LEASE_MS) {
          item.status = item.attempts >= item.maxAttempts ? 'failed' : 'queued';
          item.nextRetryAt = now;
          item.lastError = item.lastError || 'Interrupted before delivery confirmation; safe to retry.';
          item.updatedAt = new Date(now).toISOString();
          changed = true;
        }
      }
      normalized.push(item);
    }
    if (changed) {
      await safeQueueAdapter.setItem(key, normalized).catch(() => {});
    }
    return normalized;
  } catch {
    return [];
  }
}

export async function enqueueOfflineMessage(
  scope: string,
  item: {
    id?: string;
    idempotencyKey?: string;
    sessionId: string;
    prompt: string;
    attachments?: OfflineQueuedAttachment[];
    crossVerify?: boolean;
    maxAttempts?: number;
  }
): Promise<OfflineQueuedMessage> {
  return await withQueueLock(scope, async () => {
    const key = queueStorageKey(scope);
    const existing = await getOfflineQueue(scope);
    const nowIso = new Date().toISOString();
    const id = item.id?.trim() || generateId('offline-q');
    const idempotencyKey = item.idempotencyKey?.trim() || `idem-${id}`;

    // Deduplicate by explicit id/idempotencyKey OR identical active queued prompt in same session
    const dup = existing.find(
      (m) =>
        m.id === id ||
        m.idempotencyKey === idempotencyKey ||
        (m.status !== 'failed' &&
          m.sessionId === item.sessionId &&
          m.prompt.trim() === item.prompt.trim() &&
          (m.attachments?.length || 0) === (item.attachments?.length || 0) &&
          Date.now() - Date.parse(m.createdAt) < 10_000)
    );
    if (dup) {
      return dup;
    }

    const queued: OfflineQueuedMessage = {
      id,
      idempotencyKey,
      sessionId: item.sessionId,
      prompt: item.prompt,
      attachments: item.attachments,
      crossVerify: item.crossVerify,
      status: 'queued',
      attempts: 0,
      maxAttempts:
        typeof item.maxAttempts === 'number' && item.maxAttempts > 0
          ? Math.floor(item.maxAttempts)
          : DEFAULT_MAX_ATTEMPTS,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const next = [...existing, queued].slice(-MAX_QUEUED_MESSAGES);
    await safeQueueAdapter.setItem(key, next);
    return queued;
  });
}

export async function markOfflineMessageSending(
  scope: string,
  id: string,
  now = Date.now()
): Promise<OfflineQueuedMessage[]> {
  return await withQueueLock(scope, async () => {
    const key = queueStorageKey(scope);
    const existing = await getOfflineQueue(scope, now);
    const next = existing.map((m) =>
      m.id === id
        ? {
            ...m,
            status: 'sending' as const,
            attempts: m.attempts + 1,
            updatedAt: new Date(now).toISOString(),
          }
        : m
    );
    await safeQueueAdapter.setItem(key, next);
    return next;
  });
}

export async function markOfflineMessageFailed(
  scope: string,
  id: string,
  errorMessage: string,
  retryable = true,
  now = Date.now()
): Promise<OfflineQueuedMessage[]> {
  return await withQueueLock(scope, async () => {
    const key = queueStorageKey(scope);
    const existing = await getOfflineQueue(scope, now);
    const next = existing.map((m) => {
      if (m.id !== id) return m;
      const exhausted = !retryable || m.attempts >= m.maxAttempts;
      return {
        ...m,
        status: (exhausted ? 'failed' : 'queued') as OfflineMessageStatus,
        lastError: String(errorMessage || 'Delivery failed').slice(0, 240),
        nextRetryAt: exhausted ? undefined : now + computeOfflineRetryDelayMs(m.attempts),
        updatedAt: new Date(now).toISOString(),
      };
    });
    await safeQueueAdapter.setItem(key, next);
    return next;
  });
}

/**
 * Only removes a message after the server has confirmed delivery.
 */
export async function confirmOfflineMessageDelivered(
  scope: string,
  id: string
): Promise<OfflineQueuedMessage[]> {
  return await withQueueLock(scope, async () => {
    const key = queueStorageKey(scope);
    const existing = await getOfflineQueue(scope);
    const next = existing.filter((m) => m.id !== id);
    await safeQueueAdapter.setItem(key, next);
    return next;
  });
}

export async function resetOfflineMessageForRetry(
  scope: string,
  id: string
): Promise<OfflineQueuedMessage[]> {
  return await withQueueLock(scope, async () => {
    const key = queueStorageKey(scope);
    const existing = await getOfflineQueue(scope);
    const nowIso = new Date().toISOString();
    const next = existing.map((m) =>
      m.id === id
        ? {
            ...m,
            status: 'queued' as const,
            attempts: 0,
            nextRetryAt: Date.now(),
            lastError: undefined,
            updatedAt: nowIso,
          }
        : m
    );
    await safeQueueAdapter.setItem(key, next);
    return next;
  });
}

export async function removeOfflineQueuedMessage(
  scope: string,
  id: string
): Promise<OfflineQueuedMessage[]> {
  return await withQueueLock(scope, async () => {
    const key = queueStorageKey(scope);
    const existing = await getOfflineQueue(scope);
    const next = existing.filter((m) => m.id !== id);
    await safeQueueAdapter.setItem(key, next);
    return next;
  });
}

// Cross-tab flush lease to prevent duplicate concurrent sends from multiple open tabs
const TAB_OWNER_ID = generateId('tab');
const FLUSH_LOCK_TTL_MS = 60_000;

export function tryAcquireOfflineFlushLock(scope: string, now = Date.now()): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return true;
    const lockKey = `omniagent_offline_flush_lock_${sanitizeScope(scope)}`;
    const raw = window.localStorage.getItem(lockKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { owner?: string; expiresAt?: number };
      if (parsed && parsed.owner !== TAB_OWNER_ID && typeof parsed.expiresAt === 'number' && now < parsed.expiresAt) {
        return false;
      }
    }
    window.localStorage.setItem(
      lockKey,
      JSON.stringify({ owner: TAB_OWNER_ID, expiresAt: now + FLUSH_LOCK_TTL_MS })
    );
    const verify = window.localStorage.getItem(lockKey);
    if (!verify) return true;
    const verified = JSON.parse(verify) as { owner?: string };
    return verified.owner === TAB_OWNER_ID;
  } catch {
    return true;
  }
}

export function releaseOfflineFlushLock(scope: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const lockKey = `omniagent_offline_flush_lock_${sanitizeScope(scope)}`;
    const raw = window.localStorage.getItem(lockKey);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { owner?: string };
    if (parsed?.owner === TAB_OWNER_ID) {
      window.localStorage.removeItem(lockKey);
    }
  } catch {
    // ignore storage errors
  }
}
