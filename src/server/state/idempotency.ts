/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Idempotency-Key Guard Helper backed by RuntimeStore (v20)
 * Protects expensive endpoints (/api/devlab/build, /api/generate-image)
 * against double-taps and mobile network retries with short TTL locks & response replay.
 */

import crypto from 'node:crypto';
import type express from 'express';
import { RUNTIME_KEYS, runtimeStore } from './runtimeStore.ts';

export interface IdempotencyRecord {
  status: 'in_progress' | 'completed';
  fingerprint: string;
  httpStatus?: number;
  body?: unknown;
  createdAt: number;
}

const DEFAULT_IN_FLIGHT_TTL_SECONDS = 60;
const DEFAULT_COMPLETED_TTL_SECONDS = 180;

export function extractIdempotencyKey(req: express.Request): string {
  const raw = req.headers['idempotency-key'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  const cleaned = typeof val === 'string' ? val.trim() : '';
  if (!cleaned || cleaned.length > 160 || !/^[a-zA-Z0-9._:-]+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function computePayloadFingerprint(payload: unknown): string {
  try {
    return crypto
      .createHash('sha256')
      .update(typeof payload === 'string' ? payload : JSON.stringify(payload ?? {}))
      .digest('hex')
      .slice(0, 32);
  } catch {
    return 'unserializable';
  }
}

export interface IdempotencyAcquireResult {
  action: 'proceed' | 'replay' | 'conflict' | 'in_progress';
  storageKey?: string;
  fingerprint?: string;
  httpStatus?: number;
  body?: unknown;
}

export async function acquireIdempotencyKey(
  scope: string,
  userId: string,
  rawKey: string,
  payload: unknown,
  inFlightTtlSeconds = DEFAULT_IN_FLIGHT_TTL_SECONDS
): Promise<IdempotencyAcquireResult> {
  if (!rawKey) {
    return { action: 'proceed' };
  }
  const keyHash = crypto.createHash('sha256').update(`${userId || 'anon'}::${rawKey}`).digest('hex').slice(0, 32);
  const storageKey = RUNTIME_KEYS.idempotency(scope, keyHash);
  const fingerprint = computePayloadFingerprint(payload);

  const existing = await runtimeStore.get<IdempotencyRecord>(storageKey).catch(() => null);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return { action: 'conflict', storageKey, fingerprint };
    }
    if (existing.status === 'completed') {
      return {
        action: 'replay',
        storageKey,
        fingerprint,
        httpStatus: existing.httpStatus ?? 200,
        body: existing.body,
      };
    }
    return { action: 'in_progress', storageKey, fingerprint };
  }

  await runtimeStore
    .set<IdempotencyRecord>(
      storageKey,
      { status: 'in_progress', fingerprint, createdAt: Date.now() },
      inFlightTtlSeconds
    )
    .catch(() => {});

  return { action: 'proceed', storageKey, fingerprint };
}

export async function completeIdempotencyKey(
  storageKey: string | undefined,
  fingerprint: string | undefined,
  httpStatus: number,
  body: unknown,
  completedTtlSeconds = DEFAULT_COMPLETED_TTL_SECONDS
): Promise<void> {
  if (!storageKey || !fingerprint) return;
  if (httpStatus >= 200 && httpStatus < 300) {
    await runtimeStore
      .set<IdempotencyRecord>(
        storageKey,
        { status: 'completed', fingerprint, httpStatus, body, createdAt: Date.now() },
        completedTtlSeconds
      )
      .catch(() => {});
  } else {
    await runtimeStore.delete(storageKey).catch(() => {});
  }
}

export async function releaseIdempotencyKey(storageKey: string | undefined): Promise<void> {
  if (!storageKey) return;
  await runtimeStore.delete(storageKey).catch(() => {});
}
