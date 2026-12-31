/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Atomic Distributed Idempotency-Key Guard backed by RuntimeStore
 * Protects expensive endpoints (/api/devlab/build, /api/generate-image, agent runs)
 * against double-taps, concurrent duplicate requests, network retries, and worker crashes.
 *
 * Uses atomic reservation (Redis SET NX / Supabase UNIQUE PK insert / L1 atomic check-and-set),
 * owner-token fencing, lease expiration recovery, and explicit lifecycle states:
 *   running | completed | failed | expired
 */

import crypto from 'node:crypto';
import type express from 'express';
import {
  RUNTIME_KEYS,
  runtimeStore,
  type RuntimeStore,
  type RuntimeStoreDurability,
} from './runtimeStore.ts';

export type IdempotencyStatus = 'running' | 'completed' | 'failed' | 'expired';

export interface IdempotencyRecord {
  status: IdempotencyStatus;
  fingerprint: string;
  ownerId: string;
  attempt: number;
  httpStatus?: number;
  body?: unknown;
  error?: string;
  createdAt: number;
  updatedAt: number;
  leaseExpiresAt: number;
}

const DEFAULT_IN_FLIGHT_TTL_SECONDS = 90;
const DEFAULT_COMPLETED_TTL_SECONDS = 300;
const DEFAULT_FAILED_TTL_SECONDS = 60;
const MAX_RECOVERY_ATTEMPTS = 5;
const WORKER_INSTANCE_ID = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

export function extractIdempotencyKey(req: express.Request): string {
  const raw = req.headers['idempotency-key'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  const cleaned = typeof val === 'string' ? val.trim() : '';
  if (!cleaned || cleaned.length > 160 || !/^[a-zA-Z0-9._:-]+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const entries = Object.entries(obj).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function computePayloadFingerprint(payload: unknown): string {
  try {
    const canonical = typeof payload === 'string' ? payload : stableStringify(payload ?? {});
    return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 32);
  } catch {
    return 'unserializable';
  }
}

export interface IdempotencyAcquireResult {
  action: 'proceed' | 'replay' | 'conflict' | 'in_progress';
  status?: IdempotencyStatus;
  storageKey?: string;
  fingerprint?: string;
  ownerId?: string;
  attempt?: number;
  recoveredFromCrash?: boolean;
  durability?: RuntimeStoreDurability;
  httpStatus?: number;
  body?: unknown;
  retryAfterSeconds?: number;
}

export interface IdempotencyAcquireOptions {
  store?: RuntimeStore;
  workerId?: string;
  now?: number;
  allowRetryAfterFailure?: boolean;
}

function isLeaseExpired(record: IdempotencyRecord, now: number): boolean {
  if (record.status === 'expired') return true;
  if (typeof record.leaseExpiresAt === 'number' && record.leaseExpiresAt > 0) {
    return now >= record.leaseExpiresAt;
  }
  return false;
}

export async function acquireIdempotencyKey(
  scope: string,
  userId: string,
  rawKey: string,
  payload: unknown,
  inFlightTtlSeconds = DEFAULT_IN_FLIGHT_TTL_SECONDS,
  options: IdempotencyAcquireOptions = {}
): Promise<IdempotencyAcquireResult> {
  if (!rawKey) {
    return { action: 'proceed' };
  }

  const store = options.store ?? runtimeStore;
  const now = options.now ?? Date.now();
  const safeTtlSeconds = Math.max(1, Math.floor(inFlightTtlSeconds));
  const leaseExpiresAt = now + safeTtlSeconds * 1000;
  const ownerId = `${options.workerId || WORKER_INSTANCE_ID}:${crypto.randomUUID()}`;
  const keyHash = crypto
    .createHash('sha256')
    .update(`${userId || 'anon'}::${rawKey}`)
    .digest('hex')
    .slice(0, 32);
  const storageKey = RUNTIME_KEYS.idempotency(scope, keyHash);
  const fingerprint = computePayloadFingerprint(payload);
  const allowRetryAfterFailure = options.allowRetryAfterFailure ?? true;

  const initialRecord: IdempotencyRecord = {
    status: 'running',
    fingerprint,
    ownerId,
    attempt: 1,
    createdAt: now,
    updatedAt: now,
    leaseExpiresAt,
  };

  // 1. Atomic first-writer-wins reservation (Redis SET NX / Supabase UNIQUE PK insert / L1 atomic CAS)
  const acquired = await store.setIfNotExists<IdempotencyRecord>(
    storageKey,
    initialRecord,
    safeTtlSeconds
  );

  if (acquired.acquired) {
    return {
      action: 'proceed',
      status: 'running',
      storageKey,
      fingerprint,
      ownerId,
      attempt: 1,
      durability: acquired.durability,
    };
  }

  // 2. Reservation already exists — inspect state strictly
  const existing = acquired.existing ?? (await store.get<IdempotencyRecord>(storageKey).catch(() => null));
  if (!existing) {
    // Key vanished between SET NX and GET — attempt one atomic retry
    const retry = await store.setIfNotExists<IdempotencyRecord>(
      storageKey,
      initialRecord,
      safeTtlSeconds
    );
    if (retry.acquired) {
      return {
        action: 'proceed',
        status: 'running',
        storageKey,
        fingerprint,
        ownerId,
        attempt: 1,
        durability: retry.durability,
      };
    }
    return {
      action: 'in_progress',
      status: 'running',
      storageKey,
      fingerprint,
      retryAfterSeconds: 2,
      durability: retry.durability,
    };
  }

  if (existing.fingerprint !== fingerprint) {
    return {
      action: 'conflict',
      status: existing.status,
      storageKey,
      fingerprint,
      durability: acquired.durability,
    };
  }

  if (existing.status === 'completed' && !isLeaseExpired(existing, now)) {
    return {
      action: 'replay',
      status: 'completed',
      storageKey,
      fingerprint,
      ownerId: existing.ownerId,
      attempt: existing.attempt,
      httpStatus: existing.httpStatus ?? 200,
      body: existing.body,
      durability: acquired.durability,
    };
  }

  // 3. Recovery path: expired lease (crashed worker) OR retryable failed record
  const expired = isLeaseExpired(existing, now);
  const canTakeOver =
    (expired && existing.attempt < MAX_RECOVERY_ATTEMPTS) ||
    (allowRetryAfterFailure && existing.status === 'failed' && existing.attempt < MAX_RECOVERY_ATTEMPTS);

  if (canTakeOver) {
    const nextAttempt = (existing.attempt || 1) + 1;
    const takeoverRecord: IdempotencyRecord = {
      status: 'running',
      fingerprint,
      ownerId,
      attempt: nextAttempt,
      createdAt: existing.createdAt || now,
      updatedAt: now,
      leaseExpiresAt,
    };
    const cas = await store.compareAndSwap<IdempotencyRecord>(
      storageKey,
      (cur) =>
        Boolean(
          cur &&
            cur.fingerprint === fingerprint &&
            cur.ownerId === existing.ownerId &&
            cur.updatedAt === existing.updatedAt &&
            (isLeaseExpired(cur, now) || (allowRetryAfterFailure && cur.status === 'failed'))
        ),
      takeoverRecord,
      safeTtlSeconds
    );
    if (cas.swapped) {
      return {
        action: 'proceed',
        status: 'running',
        storageKey,
        fingerprint,
        ownerId,
        attempt: nextAttempt,
        recoveredFromCrash: existing.status === 'running' && expired,
        durability: cas.durability,
      };
    }
  }

  const remainingMs = Math.max(0, (existing.leaseExpiresAt || now + 2000) - now);
  return {
    action: 'in_progress',
    status: expired ? 'expired' : existing.status,
    storageKey,
    fingerprint,
    attempt: existing.attempt,
    retryAfterSeconds: Math.max(1, Math.min(30, Math.ceil(remainingMs / 1000))),
    durability: acquired.durability,
  };
}

export async function heartbeatIdempotencyKey(
  storageKey: string | undefined,
  ownerId: string | undefined,
  extendTtlSeconds = DEFAULT_IN_FLIGHT_TTL_SECONDS,
  store: RuntimeStore = runtimeStore
): Promise<boolean> {
  if (!storageKey || !ownerId) return false;
  const now = Date.now();
  const safeTtl = Math.max(1, Math.floor(extendTtlSeconds));
  const current = await store.get<IdempotencyRecord>(storageKey).catch(() => null);
  if (!current || current.ownerId !== ownerId || current.status !== 'running') return false;
  const updated: IdempotencyRecord = {
    ...current,
    updatedAt: now,
    leaseExpiresAt: now + safeTtl * 1000,
  };
  const res = await store.compareAndSwap<IdempotencyRecord>(
    storageKey,
    (cur) => Boolean(cur && cur.ownerId === ownerId && cur.status === 'running'),
    updated,
    safeTtl
  );
  return res.swapped;
}

export async function completeIdempotencyKey(
  storageKey: string | undefined,
  fingerprint: string | undefined,
  httpStatus: number,
  body: unknown,
  completedTtlSeconds = DEFAULT_COMPLETED_TTL_SECONDS,
  ownerId?: string,
  store: RuntimeStore = runtimeStore
): Promise<boolean> {
  if (!storageKey || !fingerprint) return false;
  const now = Date.now();

  if (httpStatus >= 200 && httpStatus < 300) {
    const safeTtl = Math.max(1, Math.floor(completedTtlSeconds));
    const current = await store.get<IdempotencyRecord>(storageKey).catch(() => null);
    const completedRecord: IdempotencyRecord = {
      status: 'completed',
      fingerprint,
      ownerId: ownerId || current?.ownerId || 'legacy',
      attempt: current?.attempt || 1,
      httpStatus,
      body,
      createdAt: current?.createdAt || now,
      updatedAt: now,
      leaseExpiresAt: now + safeTtl * 1000,
    };
    const res = await store.compareAndSwap<IdempotencyRecord>(
      storageKey,
      (cur) => {
        if (!cur) return !ownerId;
        if (ownerId && cur.ownerId && cur.ownerId !== ownerId) return false;
        return cur.fingerprint === fingerprint;
      },
      completedRecord,
      safeTtl
    );
    return res.swapped;
  }

  return await failIdempotencyKey(
    storageKey,
    fingerprint,
    `HTTP ${httpStatus}`,
    DEFAULT_FAILED_TTL_SECONDS,
    ownerId,
    store
  );
}

export async function failIdempotencyKey(
  storageKey: string | undefined,
  fingerprint: string | undefined,
  errorMessage: string,
  failedTtlSeconds = DEFAULT_FAILED_TTL_SECONDS,
  ownerId?: string,
  store: RuntimeStore = runtimeStore
): Promise<boolean> {
  if (!storageKey || !fingerprint) return false;
  const now = Date.now();
  const safeTtl = Math.max(1, Math.floor(failedTtlSeconds));
  const current = await store.get<IdempotencyRecord>(storageKey).catch(() => null);
  const failedRecord: IdempotencyRecord = {
    status: 'failed',
    fingerprint,
    ownerId: ownerId || current?.ownerId || 'legacy',
    attempt: current?.attempt || 1,
    error: String(errorMessage || 'Operation failed').slice(0, 300),
    createdAt: current?.createdAt || now,
    updatedAt: now,
    leaseExpiresAt: now + safeTtl * 1000,
  };
  const res = await store.compareAndSwap<IdempotencyRecord>(
    storageKey,
    (cur) => {
      if (!cur) return !ownerId;
      if (ownerId && cur.ownerId && cur.ownerId !== ownerId) return false;
      return cur.fingerprint === fingerprint;
    },
    failedRecord,
    safeTtl
  );
  return res.swapped;
}

export async function releaseIdempotencyKey(
  storageKey: string | undefined,
  ownerId?: string,
  store: RuntimeStore = runtimeStore
): Promise<void> {
  if (!storageKey) return;
  if (ownerId) {
    await store.deleteIfMatch<IdempotencyRecord>(
      storageKey,
      (cur) => Boolean(cur && cur.ownerId === ownerId)
    );
    return;
  }
  await store.delete(storageKey).catch(() => {});
}
