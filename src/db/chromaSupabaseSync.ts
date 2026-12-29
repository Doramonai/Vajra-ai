/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Supabase persistence, telemetry, and row-mapping layer extracted from ChromaVectorStore v3.
 */

import { getSupabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  CHROMA_VECTOR_DIMENSIONS,
  classifyEmbedderModel,
  isDisallowedUserKey,
  type ChromaVectorDocument,
  type SupabasePersistenceResult,
} from './chromaVectorTypes.ts';
import { generateEmbedding } from './chromaVectorUtils.ts';

export interface SupabaseTelemetryState {
  lastReadAt: string | null;
  lastWriteAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastOperation: 'read' | 'write' | 'delete' | 'hydrate' | null;
  failureCount: number;
  readVerified: boolean;
  writeVerified: boolean;
}

function createEmptyTelemetryState(): SupabaseTelemetryState {
  return {
    lastReadAt: null,
    lastWriteAt: null,
    lastError: null,
    lastErrorAt: null,
    lastOperation: null,
    failureCount: 0,
    readVerified: false,
    writeVerified: false,
  };
}

export const supabaseTelemetryState: SupabaseTelemetryState = createEmptyTelemetryState();
const supabaseScopedTelemetry = new Map<string, SupabaseTelemetryState>();

function buildTelemetryScopeKey(uid?: string, collectionName?: string): string | null {
  const safeUid = typeof uid === 'string' && !isDisallowedUserKey(uid) ? uid.trim() : '';
  const safeCol = typeof collectionName === 'string' ? collectionName.trim() : '';
  if (!safeUid && !safeCol) return null;
  return `${safeUid || '*'}::${safeCol || '*'}`;
}

export function recordSupabaseSuccess(
  op: 'read' | 'write' | 'delete' | 'hydrate',
  uid?: string,
  collectionName?: string
): void {
  const now = new Date().toISOString();
  const apply = (target: SupabaseTelemetryState) => {
    if (op === 'read' || op === 'hydrate') {
      target.lastReadAt = now;
      target.readVerified = true;
    } else {
      target.lastWriteAt = now;
      target.writeVerified = true;
    }
    target.lastError = null;
    target.lastErrorAt = null;
    target.lastOperation = op;
  };
  apply(supabaseTelemetryState);
  supabaseQuotaRestrictedUntilMs = 0;
  supabaseQuotaWarningLoggedForWindow = false;

  const exactKey = buildTelemetryScopeKey(uid, collectionName);
  if (exactKey) {
    const entry = supabaseScopedTelemetry.get(exactKey) || createEmptyTelemetryState();
    apply(entry);
    supabaseScopedTelemetry.set(exactKey, entry);
  }
}

const TRANSIENT_ERROR_TTL_MS = 45_000;
const SUPABASE_QUOTA_COOLDOWN_MS = 10 * 60 * 1000;
let supabaseQuotaRestrictedUntilMs = 0;
let supabaseQuotaWarningLoggedForWindow = false;

export function isSupabaseQuotaRestrictedError(msg: string): boolean {
  return /exceed_egress_quota|egress.*quota|service for this project is restricted|remove spend caps?|quota\s*exceeded/i.test(
    String(msg || '')
  );
}

export function isSupabaseInQuotaCooldown(): boolean {
  if (supabaseQuotaRestrictedUntilMs <= 0) return false;
  if (Date.now() >= supabaseQuotaRestrictedUntilMs) {
    supabaseQuotaRestrictedUntilMs = 0;
    supabaseQuotaWarningLoggedForWindow = false;
    return false;
  }
  return true;
}

export function activateSupabaseQuotaCooldown(errorMessage: string): void {
  const alreadyCooling = isSupabaseInQuotaCooldown();
  supabaseQuotaRestrictedUntilMs = Date.now() + SUPABASE_QUOTA_COOLDOWN_MS;
  if (!alreadyCooling || !supabaseQuotaWarningLoggedForWindow) {
    supabaseQuotaWarningLoggedForWindow = true;
    console.warn(
      `[ChromaDB Supabase] Quota/egress restriction detected; pausing remote Supabase calls for 10m and using local L1 cache: ${String(
        errorMessage || ''
      ).slice(0, 220)}`
    );
  }
}

function isTransientSupabaseError(msg: string): boolean {
  return /timeout|timed\s*out|aborted|fetch failed|econnreset|socket hang up|network|502|503|504/i.test(msg);
}

export function recordSupabaseFailure(
  op: 'read' | 'write' | 'delete' | 'hydrate',
  errorMessage: string,
  uid?: string,
  collectionName?: string
): void {
  const msg = String(errorMessage || 'Unknown Supabase error').slice(0, 300);
  const now = new Date().toISOString();
  const isTransient = isTransientSupabaseError(msg);
  const apply = (target: SupabaseTelemetryState) => {
    target.lastError = msg;
    target.lastErrorAt = now;
    target.lastOperation = op;
    target.failureCount += 1;
  };
  const exactKey = buildTelemetryScopeKey(uid, collectionName);
  if (exactKey) {
    const entry = supabaseScopedTelemetry.get(exactKey) || createEmptyTelemetryState();
    apply(entry);
    supabaseScopedTelemetry.set(exactKey, entry);
  }
  // Only update global telemetry for non-transient errors or when no user scope was provided,
  // preventing a single user's transient timeout from poisoning all other users.
  if (!exactKey || !isTransient) {
    apply(supabaseTelemetryState);
  }
}

export function getSupabasePersistenceHealth(scope?: {
  uid?: string;
  collectionName?: string;
  staleAfterMs?: number;
}): {
  supabaseConfigured: boolean;
  scopeKey: string;
  readVerified: boolean;
  writeVerified: boolean;
  isStale: boolean;
  lastReadAt: string | null;
  lastWriteAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  failureCount: number;
} {
  const supabaseConfigured = Boolean(getSupabaseAdmin());
  const staleAfterMs = Math.max(1000, Number(scope?.staleAfterMs) || 5 * 60 * 1000);
  const exactKey = buildTelemetryScopeKey(scope?.uid, scope?.collectionName);
  const state = (exactKey && supabaseScopedTelemetry.get(exactKey)) || (exactKey ? createEmptyTelemetryState() : supabaseTelemetryState);
  // Auto-clear expired transient errors so a single timeout never sticks indefinitely
  let effectiveLastError = state.lastError;
  let effectiveLastErrorAt = state.lastErrorAt;
  if (effectiveLastError && effectiveLastErrorAt && isTransientSupabaseError(effectiveLastError)) {
    const errMs = Date.parse(effectiveLastErrorAt);
    if (!Number.isNaN(errMs) && Date.now() - errMs > TRANSIENT_ERROR_TTL_MS) {
      effectiveLastError = null;
      effectiveLastErrorAt = null;
      state.lastError = null;
      state.lastErrorAt = null;
    }
  }
  const lastSuccessAt = state.lastWriteAt || state.lastReadAt || null;
  const lastSuccessMs = lastSuccessAt ? Date.parse(lastSuccessAt) : NaN;
  const isStale = Boolean(
    !lastSuccessAt ||
      Number.isNaN(lastSuccessMs) ||
      Date.now() - lastSuccessMs > staleAfterMs
  );
  return {
    supabaseConfigured,
    scopeKey: exactKey || 'global',
    readVerified: Boolean(supabaseConfigured && state.readVerified && !effectiveLastError && !isStale),
    writeVerified: Boolean(supabaseConfigured && state.writeVerified && !effectiveLastError && !isStale),
    isStale,
    lastReadAt: state.lastReadAt,
    lastWriteAt: state.lastWriteAt,
    lastSuccessAt,
    lastError: effectiveLastError,
    lastErrorAt: effectiveLastErrorAt,
    failureCount: state.failureCount,
  };
}

export function resetSupabaseTelemetryForTests(): void {
  Object.assign(supabaseTelemetryState, createEmptyTelemetryState());
  supabaseScopedTelemetry.clear();
  supabaseQuotaRestrictedUntilMs = 0;
  supabaseQuotaWarningLoggedForWindow = false;
}

export function toSupabaseRowId(collectionName: string, docId: string): string {
  const cleanCol = String(collectionName || '').trim();
  const cleanId = String(docId || '').trim();
  if (
    cleanCol &&
    cleanCol !== 'memories' &&
    (cleanCol.startsWith('memories_neural_') || cleanCol.startsWith('docs_')) &&
    !cleanId.startsWith(`${cleanCol}::`)
  ) {
    return `${cleanCol}::${cleanId}`;
  }
  return cleanId;
}

export async function persistDocToSupabase<M = Record<string, unknown>>(
  collectionName: string,
  doc: ChromaVectorDocument<M>,
  uid: string,
  options: { requireDurable?: boolean } = {}
): Promise<SupabasePersistenceResult> {
  const client = getSupabaseAdmin();
  if (!client) {
    const requireDurable = options.requireDurable === true || process.env.STRICT_SUPABASE_DURABILITY === 'true';
    const msg = '[ChromaDB Supabase] Supabase client is not configured; durable SQL persistence unavailable.';
    if (requireDurable) {
      recordSupabaseFailure('write', msg, uid, collectionName);
      throw new Error(msg);
    }
    return {
      ok: false,
      durable: false,
      mode: 'local_fallback',
      reason: 'supabase_unconfigured',
    };
  }
  const safeUid = uid.trim();
  if (!safeUid || isDisallowedUserKey(safeUid)) {
    throw new Error('[ChromaDB Supabase] Invalid or disallowed user ID for vector persistence.');
  }

  const requireDurable = options.requireDurable === true || process.env.STRICT_SUPABASE_DURABILITY === 'true';
  if (!requireDurable && isSupabaseInQuotaCooldown()) {
    return {
      ok: false,
      durable: false,
      mode: 'local_fallback',
      reason: 'supabase_quota_restricted',
    };
  }

  const supabaseRowId = toSupabaseRowId(collectionName, doc.id);
  const metaPayload =
    supabaseRowId !== doc.id
      ? { ...(doc.metadata || {}), _chromaDocId: doc.id }
      : doc.metadata || {};

  const row = {
    id: supabaseRowId,
    uid: safeUid,
    collection_name: collectionName,
    text: doc.text,
    embedding: doc.embedding,
    metadata: metaPayload,
    created_at: doc.createdAt || new Date().toISOString(),
    updated_at: doc.updatedAt || new Date().toISOString(),
  };

  const { error } = await client.from('vector_memories').upsert(row, { onConflict: 'id' });
  if (error) {
    recordSupabaseFailure('write', error.message, safeUid, collectionName);
    if (isSupabaseQuotaRestrictedError(error.message)) {
      activateSupabaseQuotaCooldown(error.message);
      if (!requireDurable) {
        return {
          ok: false,
          durable: false,
          mode: 'local_fallback',
          reason: 'supabase_quota_restricted',
        };
      }
      throw new Error(`[ChromaDB Supabase] Upsert failed: ${error.message}`);
    }
    console.error(`[ChromaDB Supabase] Failed to upsert vector memory "${doc.id}":`, error.message);
    throw new Error(`[ChromaDB Supabase] Upsert failed: ${error.message}`);
  }
  recordSupabaseSuccess('write', safeUid, collectionName);
  return {
    ok: true,
    durable: true,
    mode: 'supabase',
  };
}

export async function deleteDocFromSupabase(
  collectionName: string,
  id: string,
  uid: string,
  options: { requireDurable?: boolean } = {}
): Promise<SupabasePersistenceResult> {
  const client = getSupabaseAdmin();
  if (!client) {
    const requireDurable = options.requireDurable === true || process.env.STRICT_SUPABASE_DURABILITY === 'true';
    const msg = '[ChromaDB Supabase] Supabase client is not configured; durable SQL deletion unavailable.';
    if (requireDurable) {
      recordSupabaseFailure('delete', msg);
      throw new Error(msg);
    }
    return {
      ok: false,
      durable: false,
      mode: 'local_fallback',
      reason: 'supabase_unconfigured',
    };
  }
  const safeUid = uid.trim();
  if (!safeUid || isDisallowedUserKey(safeUid)) {
    throw new Error('[ChromaDB Supabase] Invalid or disallowed user ID for vector deletion.');
  }

  const requireDurable = options.requireDurable === true || process.env.STRICT_SUPABASE_DURABILITY === 'true';
  if (!requireDurable && isSupabaseInQuotaCooldown()) {
    return {
      ok: false,
      durable: false,
      mode: 'local_fallback',
      reason: 'supabase_quota_restricted',
    };
  }

  const supabaseRowId = toSupabaseRowId(collectionName, id);
  const { error } = await client
    .from('vector_memories')
    .delete()
    .eq('id', supabaseRowId)
    .eq('uid', safeUid);

  if (error) {
    recordSupabaseFailure('delete', error.message, safeUid, collectionName);
    if (isSupabaseQuotaRestrictedError(error.message)) {
      activateSupabaseQuotaCooldown(error.message);
      if (!requireDurable) {
        return {
          ok: false,
          durable: false,
          mode: 'local_fallback',
          reason: 'supabase_quota_restricted',
        };
      }
      throw new Error(`[ChromaDB Supabase] Delete failed: ${error.message}`);
    }
    console.error(`[ChromaDB Supabase] Failed to delete vector memory "${id}":`, error.message);
    throw new Error(`[ChromaDB Supabase] Delete failed: ${error.message}`);
  }
  recordSupabaseSuccess('delete', safeUid, collectionName);
  return {
    ok: true,
    durable: true,
    mode: 'supabase',
  };
}

export async function deleteUserDocsFromSupabase(
  collectionName: string,
  uid: string,
  options: { requireDurable?: boolean } = {}
): Promise<SupabasePersistenceResult> {
  const client = getSupabaseAdmin();
  if (!client) {
    const requireDurable = options.requireDurable === true || process.env.STRICT_SUPABASE_DURABILITY === 'true';
    const msg = '[ChromaDB Supabase] Supabase client is not configured; durable SQL user deletion unavailable.';
    if (requireDurable) {
      recordSupabaseFailure('delete', msg, uid, collectionName);
      throw new Error(msg);
    }
    return {
      ok: false,
      durable: false,
      mode: 'local_fallback',
      reason: 'supabase_unconfigured',
    };
  }
  const safeUid = uid.trim();
  if (!safeUid || isDisallowedUserKey(safeUid)) {
    throw new Error('[ChromaDB Supabase] Invalid or disallowed user ID for user vector deletion.');
  }

  const requireDurable = options.requireDurable === true || process.env.STRICT_SUPABASE_DURABILITY === 'true';
  if (!requireDurable && isSupabaseInQuotaCooldown()) {
    return {
      ok: false,
      durable: false,
      mode: 'local_fallback',
      reason: 'supabase_quota_restricted',
    };
  }

  let query = client.from('vector_memories').delete().eq('uid', safeUid);
  if (collectionName) {
    query = query.eq('collection_name', collectionName);
  }
  const { error } = await query;
  if (error) {
    recordSupabaseFailure('delete', error.message, safeUid, collectionName);
    if (isSupabaseQuotaRestrictedError(error.message)) {
      activateSupabaseQuotaCooldown(error.message);
      if (!requireDurable) {
        return {
          ok: false,
          durable: false,
          mode: 'local_fallback',
          reason: 'supabase_quota_restricted',
        };
      }
      throw new Error(`[ChromaDB Supabase] User delete failed: ${error.message}`);
    }
    console.error(`[ChromaDB Supabase] Failed to delete vector memories for user "${safeUid}":`, error.message);
    throw new Error(`[ChromaDB Supabase] User delete failed: ${error.message}`);
  }
  recordSupabaseSuccess('delete', safeUid, collectionName);
  return {
    ok: true,
    durable: true,
    mode: 'supabase',
  };
}

interface SupabaseVectorMemoryRow {
  id?: unknown;
  uid?: unknown;
  collection_name?: unknown;
  text?: unknown;
  document?: { text?: unknown } | null;
  embedding?: unknown;
  metadata?: Record<string, unknown> | null;
  created_at?: unknown;
  updated_at?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CollectionEmbedderInfo {
  embedderModel: string;
  expectedDimensions: number | null;
}

export function mapSupabaseRowToDocument<M>(row: unknown, col: CollectionEmbedderInfo): ChromaVectorDocument<M> | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as SupabaseVectorMemoryRow;
  if (!r.id) return null;
  const text = typeof r.text === 'string' ? r.text : String(r.document?.text || '');
  let embedding: number[] = [];
  if (Array.isArray(r.embedding)) {
    embedding = r.embedding.filter((n): n is number => typeof n === 'number');
  } else if (typeof r.embedding === 'string') {
    try {
      const parsed: unknown = JSON.parse(r.embedding);
      if (Array.isArray(parsed)) {
        embedding = parsed.filter((n): n is number => typeof n === 'number');
      }
    } catch {
      embedding = [];
    }
  }

  const rowMeta = r.metadata && typeof r.metadata === 'object' ? r.metadata : undefined;
  const prov = classifyEmbedderModel(
    typeof rowMeta?.embeddingModel === 'string' ? rowMeta.embeddingModel : col.embedderModel,
    embedding.length || col.expectedDimensions || CHROMA_VECTOR_DIMENSIONS
  );
  const rawMeta: Record<string, unknown> = rowMeta ? { ...rowMeta } : {};
  const restoredId =
    typeof rawMeta._chromaDocId === 'string' && rawMeta._chromaDocId.trim()
      ? rawMeta._chromaDocId.trim()
      : String(r.id);
  delete rawMeta._chromaDocId;

  const meta: Record<string, unknown> = {
    ...rawMeta,
    userId: r.uid,
    uid: r.uid,
  };

  const createdAt =
    typeof r.created_at === 'string'
      ? r.created_at
      : typeof r.createdAt === 'string'
      ? r.createdAt
      : new Date().toISOString();
  const updatedAt =
    typeof r.updated_at === 'string'
      ? r.updated_at
      : typeof r.updatedAt === 'string'
      ? r.updatedAt
      : new Date().toISOString();

  return {
    id: restoredId,
    text,
    embedding:
      embedding.length > 0
        ? embedding
        : generateEmbedding(text, col.expectedDimensions || CHROMA_VECTOR_DIMENSIONS),
    embeddingModel: typeof rowMeta?.embeddingModel === 'string' ? rowMeta.embeddingModel : prov.embeddingModel,
    embeddingVersion: typeof rowMeta?.embeddingVersion === 'string' ? rowMeta.embeddingVersion : prov.embeddingVersion,
    embeddingKind:
      rowMeta?.embeddingKind === 'lexical_hash_v2' || rowMeta?.embeddingKind === 'neural_dense'
        ? rowMeta.embeddingKind
        : prov.embeddingKind,
    embeddingDimensions:
      embedding.length > 0 ? embedding.length : col.expectedDimensions || CHROMA_VECTOR_DIMENSIONS,
    dimensionMismatch: false,
    metadata: meta as M,
    createdAt,
    updatedAt,
  };
}
