/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Embedded Chroma-Compatible Persistent Vector Database (ChromaVectorStore v3)
 * Features:
 * - Atomic temp-file (unique sequence + fsync) + rename disk persistence (.chroma-vector-store.json + .bak recovery)
 * - Non-blocking async background persistence + serialized write-mutex & per-key concurrency locks
 * - Explicit separation between lexical-hash baseline vectors ('lexical_hash_v2', 128-dim) and genuine neural embeddings ('neural_dense')
 * - Per-document embeddingModel / embeddingVersion / embeddingKind / embeddingDimensions provenance
 * - Non-destructive dimension mismatch quarantine & safe fallback (never drops stored records)
 * - O(1) secondary userId, sessionId, and contentHash indexes for strict isolation & fast retrieval
 * - SHA-256 checksum-validated JSON backups & automatic pre-restore / pre-migration rollback protection
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveContainedPath } from '../lib/securityShield.ts';
import { getSupabaseAdmin, type SupabaseClient } from '../lib/supabaseAdmin.ts';

function getAllowedStoreRoots(): string[] {
  const roots = [process.cwd(), '/tmp', os.tmpdir()];
  const extra = (process.env.PERSIST_ALLOWED_ROOTS || '').trim();
  if (extra) {
    for (const entry of extra.split(',')) {
      const cleaned = entry.trim();
      if (cleaned) roots.push(path.resolve(cleaned));
    }
  }
  return Array.from(new Set(roots));
}

function isSupabaseConfiguredForPersistence(): boolean {
  return Boolean(
    (process.env.SUPABASE_URL || '').trim() &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  );
}

function isTestRunnerEnv(): boolean {
  if (process.env.NODE_ENV === 'test') return true;
  if (process.env.npm_lifecycle_event === 'test') return true;
  if (Array.isArray(process.execArgv) && process.execArgv.some((a) => a.includes('--test'))) return true;
  if (Array.isArray(process.argv) && process.argv.some((a) => a.includes('--test') || a.includes('.test.ts') || a.includes('/tests/'))) return true;
  return false;
}

export function resolveSafePrimaryStorePath(
  configuredPath: string | undefined = process.env.CHROMA_PERSIST_PATH,
  options: { nodeEnv?: string; allowedRoots?: string[]; supabaseConfigured?: boolean } = {}
): string {
  const defaultPath = path.join(process.cwd(), '.chroma-vector-store.json');
  const raw = (configuredPath || '').trim();
  if (!raw) {
    if (isTestRunnerEnv() && options.nodeEnv !== 'production') {
      return path.join(os.tmpdir(), `chroma-test-store-${process.pid}.json`);
    }
    return defaultPath;
  }
  const allowedRoots = options.allowedRoots ?? getAllowedStoreRoots();
  const check = resolveContainedPath(raw, allowedRoots);
  if (check.safe && check.resolvedPath) {
    return check.resolvedPath;
  }
  const message = `[ChromaVectorStore] ERROR: Configured CHROMA_PERSIST_PATH ("${raw}") is outside allowed persistence roots [${allowedRoots.join(', ')}]. Set PERSIST_ALLOWED_ROOTS to include its directory.`;
  console.error(message);
  const effectiveEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const hasSupabase = options.supabaseConfigured ?? isSupabaseConfiguredForPersistence();
  if (effectiveEnv === 'production' && !hasSupabase) {
    throw new Error(
      `${message} Refusing to fall back to ephemeral local storage in production without Supabase configured.`
    );
  }
  return defaultPath;
}

const PRIMARY_STORE_PATH = resolveSafePrimaryStorePath();
const FALLBACK_STORE_PATH = '/tmp/mitra-chroma-vector-store.json';
export const CHROMA_VECTOR_DIMENSIONS = 128;
export const CHROMA_SCHEMA_VERSION = 3;
export const BASELINE_EMBEDDER_MODEL = 'chroma-hybrid-128d-v2';
export const BASELINE_EMBEDDER_VERSION = 'v2';

export type EmbeddingKind = 'lexical_hash_v2' | 'neural_dense';

export interface EmbeddingProvenance {
  embeddingModel: string;
  embeddingVersion: string;
  embeddingKind: EmbeddingKind;
  embeddingDimensions: number;
}

export function classifyEmbedderModel(
  modelId?: string | null,
  dimensions?: number
): EmbeddingProvenance {
  const rawModel = (modelId || '').trim();
  const dims = typeof dimensions === 'number' && dimensions > 0 ? dimensions : CHROMA_VECTOR_DIMENSIONS;
  if (
    !rawModel ||
    rawModel === BASELINE_EMBEDDER_MODEL ||
    rawModel.startsWith('chroma-hybrid-') ||
    rawModel.startsWith('hash-')
  ) {
    return {
      embeddingModel: BASELINE_EMBEDDER_MODEL,
      embeddingVersion: BASELINE_EMBEDDER_VERSION,
      embeddingKind: 'lexical_hash_v2',
      embeddingDimensions: dims,
    };
  }
  if (rawModel === 'external-dense' && dims <= CHROMA_VECTOR_DIMENSIONS) {
    return {
      embeddingModel: rawModel,
      embeddingVersion: 'v1',
      embeddingKind: 'lexical_hash_v2',
      embeddingDimensions: dims,
    };
  }
  const verMatch = rawModel.match(/(?:-v|embed-)(\d+(?:\.\d+)?|\d+[a-z]?)$/i);
  return {
    embeddingModel: rawModel,
    embeddingVersion: verMatch ? `v${verMatch[1]}` : 'v1',
    embeddingKind: 'neural_dense',
    embeddingDimensions: dims,
  };
}

export interface ChromaVectorDocument<M = Record<string, unknown>> {
  id: string;
  text: string;
  embedding: number[];
  embeddingModel?: string;
  embeddingVersion?: string;
  embeddingKind?: EmbeddingKind;
  embeddingDimensions?: number;
  dimensionMismatch?: boolean;
  metadata: M;
  createdAt: string;
  updatedAt: string;
}

export interface ChromaQueryResult<M = Record<string, unknown>> {
  document: ChromaVectorDocument<M>;
  similarity: number; // 0.0 to 1.0 (hybrid cosine + BM25-lexical + recency relevance)
  vectorSimilarity: number; // pure cosine similarity (0 when incompatible/unavailable)
  distance: number; // 1.0 - similarity
  embeddingKind: EmbeddingKind;
}

export interface ChromaBackupSnapshot {
  schemaVersion: number;
  vectorDimensions: number;
  exportedAt: string;
  totalVectors: number;
  checksum?: string;
  collectionMeta?: Record<
    string,
    {
      expectedDimensions: number | null;
      embedderModel: string;
      embedderVersion?: string;
      embeddingKind?: EmbeddingKind;
      allowLocalFallback: boolean;
    }
  >;
  collections: Record<string, ChromaVectorDocument<Record<string, unknown>>[]>;
}

export interface ChromaCollectionOptions {
  expectedDimensions?: number | null;
  embedderModel?: string;
  embedderVersion?: string;
  embeddingKind?: EmbeddingKind;
  allowLocalFallback?: boolean;
}

function isDisallowedUserKey(uid?: unknown): boolean {
  if (typeof uid !== 'string') return true;
  const trimmed = uid.trim();
  return (
    !trimmed ||
    trimmed === 'anonymous' ||
    trimmed === 'anonymous-device' ||
    trimmed === 'anon' ||
    trimmed === 'guest' ||
    trimmed.startsWith('guest-') ||
    trimmed === 'dev_user' ||
    trimmed === 'default_user' ||
    trimmed === '__proto__' ||
    trimmed === 'constructor' ||
    trimmed === 'prototype'
  );
}

export function extractDocumentUid(meta: unknown): string {
  if (!meta || typeof meta !== 'object') return '';
  const m = meta as Record<string, unknown>;
  const raw = typeof m.userId === 'string' ? m.userId : typeof m.uid === 'string' ? m.uid : '';
  const trimmed = raw.trim();
  if (isDisallowedUserKey(trimmed)) return '';
  return trimmed;
}

export interface SupabasePersistenceResult {
  ok: boolean;
  durable: boolean;
  mode: 'supabase' | 'local_fallback';
  reason?: string;
}

export interface DurableUpsertResult<M = Record<string, unknown>> {
  ok: boolean;
  mode: 'supabase' | 'local_fallback';
  error?: string;
  doc?: ChromaVectorDocument<M>;
}

interface SupabaseTelemetryState {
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

const supabaseTelemetryState: SupabaseTelemetryState = createEmptyTelemetryState();
const supabaseScopedTelemetry = new Map<string, SupabaseTelemetryState>();

function buildTelemetryScopeKey(uid?: string, collectionName?: string): string | null {
  const safeUid = typeof uid === 'string' && !isDisallowedUserKey(uid) ? uid.trim() : '';
  const safeCol = typeof collectionName === 'string' ? collectionName.trim() : '';
  if (!safeUid && !safeCol) return null;
  return `${safeUid || '*'}::${safeCol || '*'}`;
}

function recordSupabaseSuccess(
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

  const exactKey = buildTelemetryScopeKey(uid, collectionName);
  if (exactKey) {
    const entry = supabaseScopedTelemetry.get(exactKey) || createEmptyTelemetryState();
    apply(entry);
    supabaseScopedTelemetry.set(exactKey, entry);
  }
}

function recordSupabaseFailure(
  op: 'read' | 'write' | 'delete' | 'hydrate',
  errorMessage: string,
  uid?: string,
  collectionName?: string
): void {
  const msg = String(errorMessage || 'Unknown Supabase error').slice(0, 300);
  const now = new Date().toISOString();
  const apply = (target: SupabaseTelemetryState) => {
    target.lastError = msg;
    target.lastErrorAt = now;
    target.lastOperation = op;
    target.failureCount += 1;
  };
  apply(supabaseTelemetryState);

  const exactKey = buildTelemetryScopeKey(uid, collectionName);
  if (exactKey) {
    const entry = supabaseScopedTelemetry.get(exactKey) || createEmptyTelemetryState();
    apply(entry);
    supabaseScopedTelemetry.set(exactKey, entry);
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
    readVerified: Boolean(supabaseConfigured && state.readVerified && !state.lastError && !isStale),
    writeVerified: Boolean(supabaseConfigured && state.writeVerified && !state.lastError && !isStale),
    isStale,
    lastReadAt: state.lastReadAt,
    lastWriteAt: state.lastWriteAt,
    lastSuccessAt,
    lastError: state.lastError,
    lastErrorAt: state.lastErrorAt,
    failureCount: state.failureCount,
  };
}

export function resetSupabaseTelemetryForTests(): void {
  Object.assign(supabaseTelemetryState, createEmptyTelemetryState());
  supabaseScopedTelemetry.clear();
}

function toSupabaseRowId(collectionName: string, docId: string): string {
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

  const supabaseRowId = toSupabaseRowId(collectionName, id);
  const { error } = await client
    .from('vector_memories')
    .delete()
    .eq('id', supabaseRowId)
    .eq('uid', safeUid);

  if (error) {
    recordSupabaseFailure('delete', error.message, safeUid, collectionName);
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

  let query = client.from('vector_memories').delete().eq('uid', safeUid);
  if (collectionName) {
    query = query.eq('collection_name', collectionName);
  }
  const { error } = await query;
  if (error) {
    recordSupabaseFailure('delete', error.message, safeUid, collectionName);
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

function mapSupabaseRowToDocument<M>(row: unknown, col: ChromaCollection<M>): ChromaVectorDocument<M> | null {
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


export function tokenizeText(text: string): string[] {
  if (!text || typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s\u0900-\u097F]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Deterministic lexical-hash projection vector generator (NOT a neural semantic model).
 * Produces an L2-normalized 128-dimensional sparse-to-dense hash projection from word unigrams,
 * bigrams, and character trigrams (supporting English, Hinglish, and Devanagari Hindi).
 */
export function generateEmbedding(text: string, dimensions: number = CHROMA_VECTOR_DIMENSIONS): number[] {
  const vector = new Float32Array(dimensions);
  if (!text || typeof text !== 'string') {
    return Array.from(vector);
  }

  const clean = text.toLowerCase().trim();
  const tokens = tokenizeText(clean);

  // 1. Word unigram FNV-1a hashing
  for (const token of tokens) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    const idx = Math.abs(hash) % dimensions;
    const weight = Math.log(token.length + 1.5);
    vector[idx] += weight;
  }

  // 2. Word bigram hashing for phrase-level lexical matching
  for (let i = 0; i < tokens.length - 1; i++) {
    const bigram = `${tokens[i]}_${tokens[i + 1]}`;
    let hash = 0x811c9dc5;
    for (let j = 0; j < bigram.length; j++) {
      hash ^= bigram.charCodeAt(j);
      hash = Math.imul(hash, 0x01000193);
    }
    const idx = Math.abs(hash) % dimensions;
    vector[idx] += 1.35;
  }

  // 3. Character trigrams for typo/inflection resilience
  if (clean.length >= 3) {
    const step = clean.length > 500 ? 2 : 1;
    for (let i = 0; i <= clean.length - 3; i += step) {
      const tri = clean.slice(i, i + 3);
      let hash = 0x811c9dc5;
      for (let j = 0; j < 3; j++) {
        hash ^= tri.charCodeAt(j);
        hash = Math.imul(hash, 0x01000193);
      }
      const idx = Math.abs(hash) % dimensions;
      vector[idx] += 0.35;
    }
  }

  // 4. L2 Normalization so dot product == cosine similarity
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    norm += vector[i] * vector[i];
  }
  norm = Math.sqrt(norm);

  if (norm > 0) {
    for (let i = 0; i < dimensions; i++) {
      vector[i] /= norm;
    }
  }

  return Array.from(vector);
}

/**
 * Calculates Cosine Similarity between two vectors safely (handles non-normalized neural embeddings too).
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = Number.isFinite(a[i]) ? a[i] : 0;
    const bv = Number.isFinite(b[i]) ? b[i] : 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA <= 0 || normB <= 0) return 0;
  const cos = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, cos));
}

function isFiniteVector(emb: unknown): emb is number[] {
  return (
    Array.isArray(emb) &&
    emb.length > 0 &&
    emb.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

function isValidVector(emb: unknown, expectedDims: number | null = CHROMA_VECTOR_DIMENSIONS): emb is number[] {
  if (!isFiniteVector(emb)) return false;
  if (expectedDims === null) return emb.length > 0;
  return emb.length === expectedDims;
}

function lexicalOverlapBoost(queryText: string, docText: string): number {
  const qTokens = Array.from(new Set(tokenizeText(queryText)));
  if (qTokens.length === 0 || !docText) return 0;
  const docLower = docText.toLowerCase();
  const docTokens = tokenizeText(docLower);
  const docLenNorm = docTokens.length > 0 ? Math.max(0.6, Math.min(1.4, 120 / (docTokens.length + 60))) : 1;

  let weightedHits = 0;
  let maxWeight = 0;
  for (const qt of qTokens) {
    // Longer/rarer tokens carry higher IDF-like weight
    const w = Math.log(qt.length + 1.2);
    maxWeight += w;
    if (docLower.includes(qt)) {
      weightedHits += w;
    }
  }
  if (maxWeight <= 0) return 0;
  const baseRatio = weightedHits / maxWeight;
  return Math.min(1, baseRatio * (0.85 + 0.15 * docLenNorm));
}

function canonicalJsonValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJsonValue).join(',')}]`;
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonValue(v)}`).join(',')}}`;
}

export function computeLegacySnapshotChecksum(payload: {
  schemaVersion: number;
  vectorDimensions: number;
  totalVectors: number;
  collectionMeta?: ChromaBackupSnapshot['collectionMeta'];
  collections: Record<string, ChromaVectorDocument<Record<string, unknown>>[]>;
}): string {
  const hash = crypto.createHash('sha256');
  hash.update(String(payload.schemaVersion));
  hash.update('|');
  hash.update(String(payload.vectorDimensions));
  hash.update('|');
  hash.update(String(payload.totalVectors));
  const sortedColNames = Object.keys(payload.collections || {}).sort();
  for (const colName of sortedColNames) {
    hash.update('|C:');
    hash.update(colName);
    const docs = payload.collections[colName] || [];
    hash.update(`#${docs.length}`);
    for (const d of docs) {
      hash.update('|D:');
      hash.update(String(d?.id || ''));
      hash.update(':');
      hash.update(String(d?.updatedAt || d?.createdAt || ''));
      hash.update(':');
      hash.update(String((d?.text || '').length));
      hash.update(':');
      hash.update(String(Array.isArray(d?.embedding) ? d.embedding.length : 0));
    }
  }
  return hash.digest('hex');
}

export function computeSnapshotChecksum(payload: {
  schemaVersion: number;
  vectorDimensions: number;
  totalVectors: number;
  collectionMeta?: ChromaBackupSnapshot['collectionMeta'];
  collections: Record<string, ChromaVectorDocument<Record<string, unknown>>[]>;
}): string {
  const hash = crypto.createHash('sha256');
  hash.update('v2|');
  hash.update(String(payload.schemaVersion));
  hash.update('|');
  hash.update(String(payload.vectorDimensions));
  hash.update('|');
  hash.update(String(payload.totalVectors));
  const sortedColNames = Object.keys(payload.collections || {}).sort();
  for (const colName of sortedColNames) {
    hash.update('|C:');
    hash.update(colName);
    const docs = payload.collections[colName] || [];
    hash.update(`#${docs.length}`);
    for (const d of docs) {
      hash.update('|D:');
      hash.update(String(d?.id || ''));
      hash.update(':');
      hash.update(String(d?.updatedAt || d?.createdAt || ''));
      hash.update(':');
      hash.update(String(d?.text || ''));
      hash.update(':');
      hash.update(canonicalJsonValue(d?.metadata || {}));
      hash.update(':');
      const emb = Array.isArray(d?.embedding) ? d.embedding : [];
      hash.update(String(emb.length));
      if (emb.length > 0) {
        const first = emb[0];
        const mid = emb[Math.floor(emb.length / 2)];
        const last = emb[emb.length - 1];
        hash.update(`:${first}:${mid}:${last}`);
      }
    }
  }
  return `v2:${hash.digest('hex')}`;
}

export function verifyBackupSnapshot(
  snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, unknown[]> }
): { valid: boolean; reason?: string; checksumVerified: boolean } {
  if (!snapshot || typeof snapshot !== 'object') {
    return { valid: false, reason: 'Invalid ChromaDB backup snapshot format', checksumVerified: false };
  }
  const rawCollections =
    snapshot.collections && typeof snapshot.collections === 'object'
      ? (snapshot.collections as Record<string, unknown>)
      : (snapshot as Record<string, unknown>);
  if (!rawCollections || typeof rawCollections !== 'object' || Array.isArray(rawCollections)) {
    return { valid: false, reason: 'Missing collections map in backup snapshot', checksumVerified: false };
  }

  let docCount = 0;
  const normalizedCols: Record<string, ChromaVectorDocument<Record<string, unknown>>[]> = {};
  for (const [colName, docs] of Object.entries(rawCollections)) {
    if (
      colName === 'schemaVersion' ||
      colName === 'vectorDimensions' ||
      colName === 'exportedAt' ||
      colName === 'totalVectors' ||
      colName === 'collectionMeta' ||
      colName === 'checksum'
    ) {
      continue;
    }
    if (!Array.isArray(docs)) {
      return { valid: false, reason: `Collection "${colName}" must be an array`, checksumVerified: false };
    }
    for (const d of docs) {
      if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id.trim()) {
        return { valid: false, reason: `Invalid document entry in collection "${colName}"`, checksumVerified: false };
      }
      if (d.embedding !== undefined && !Array.isArray(d.embedding)) {
        return { valid: false, reason: `Invalid embedding array for doc "${d.id}" in "${colName}"`, checksumVerified: false };
      }
      docCount++;
    }
    normalizedCols[colName] = docs;
  }

  if (typeof snapshot.checksum === 'string' && snapshot.checksum.trim()) {
    const provided = snapshot.checksum.trim();
    const checkInput = {
      schemaVersion: Number(snapshot.schemaVersion) || CHROMA_SCHEMA_VERSION,
      vectorDimensions: Number(snapshot.vectorDimensions) || CHROMA_VECTOR_DIMENSIONS,
      totalVectors: typeof snapshot.totalVectors === 'number' ? snapshot.totalVectors : docCount,
      collectionMeta: snapshot.collectionMeta,
      collections: normalizedCols,
    };
    const expected = provided.startsWith('v2:')
      ? computeSnapshotChecksum(checkInput)
      : computeLegacySnapshotChecksum(checkInput);
    if (expected !== provided) {
      return {
        valid: false,
        reason: 'Backup checksum verification failed (snapshot corrupted or tampered)',
        checksumVerified: false,
      };
    }
    return { valid: true, checksumVerified: true };
  }

  return { valid: true, checksumVerified: false };
}

/**
 * Chroma-compatible Vector Collection with Strict Vector Dimension Safety & Secondary Indexes
 */
export class ChromaCollection<M = Record<string, unknown>> {
  public name: string;
  public expectedDimensions: number | null;
  public embedderModel: string;
  public embedderVersion: string;
  public embeddingKind: EmbeddingKind;
  public allowLocalFallback: boolean;
  private documents: Map<string, ChromaVectorDocument<M>> = new Map();
  private userIndex: Map<string, Set<string>> = new Map();
  private sessionIndex: Map<string, Set<string>> = new Map();
  private hashIndex: Map<string, Set<string>> = new Map();
  private onMutate?: () => void;
  private onDimensionRepair?: () => void;

  constructor(
    name: string,
    onMutate?: () => void,
    onDimensionRepair?: () => void,
    options?: ChromaCollectionOptions
  ) {
    this.name = name;
    this.onMutate = onMutate;
    this.onDimensionRepair = onDimensionRepair;
    const isDenseExternalCol = name.startsWith('docs_') || name.startsWith('memories_neural_');
    this.allowLocalFallback = options?.allowLocalFallback ?? !isDenseExternalCol;
    this.expectedDimensions =
      options?.expectedDimensions !== undefined
        ? options.expectedDimensions
        : isDenseExternalCol
          ? null
          : CHROMA_VECTOR_DIMENSIONS;
    const defaultModel = isDenseExternalCol ? 'external-dense' : BASELINE_EMBEDDER_MODEL;
    const rawModel = options?.embedderModel || defaultModel;
    const prov = classifyEmbedderModel(rawModel, this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS);
    this.embedderModel = rawModel;
    this.embedderVersion = options?.embedderVersion || prov.embeddingVersion;
    this.embeddingKind = options?.embeddingKind || (isDenseExternalCol ? 'neural_dense' : prov.embeddingKind);
  }

  public getMeta(): {
    expectedDimensions: number | null;
    embedderModel: string;
    embedderVersion: string;
    embeddingKind: EmbeddingKind;
    allowLocalFallback: boolean;
  } {
    return {
      expectedDimensions: this.expectedDimensions,
      embedderModel: this.embedderModel,
      embedderVersion: this.embedderVersion,
      embeddingKind: this.embeddingKind,
      allowLocalFallback: this.allowLocalFallback,
    };
  }

  private indexDocument(doc: ChromaVectorDocument<M>): void {
    const meta = (doc.metadata || {}) as Record<string, unknown>;
    const uid = typeof meta.userId === 'string' && !isDisallowedUserKey(meta.userId)
      ? meta.userId.trim()
      : typeof meta.uid === 'string' && !isDisallowedUserKey(meta.uid)
        ? meta.uid.trim()
        : '';
    if (uid) {
      let set = this.userIndex.get(uid);
      if (!set) {
        set = new Set();
        this.userIndex.set(uid, set);
      }
      set.add(doc.id);
    }

    const sid = typeof meta.conversationId === 'string' && meta.conversationId.trim()
      ? meta.conversationId.trim()
      : typeof meta.sessionId === 'string' && meta.sessionId.trim()
        ? meta.sessionId.trim()
        : '';
    if (sid) {
      let set = this.sessionIndex.get(sid);
      if (!set) {
        set = new Set();
        this.sessionIndex.set(sid, set);
      }
      set.add(doc.id);
    }

    const hashKey = typeof meta.contentHash === 'string' && meta.contentHash.trim()
      ? `${uid}:${meta.contentHash.trim()}`
      : '';
    if (hashKey && uid) {
      let set = this.hashIndex.get(hashKey);
      if (!set) {
        set = new Set();
        this.hashIndex.set(hashKey, set);
      }
      set.add(doc.id);
    }
  }

  private deindexDocument(doc: ChromaVectorDocument<M>): void {
    const meta = (doc.metadata || {}) as Record<string, unknown>;
    const uid = typeof meta.userId === 'string' ? meta.userId.trim() : typeof meta.uid === 'string' ? meta.uid.trim() : '';
    if (uid) {
      const set = this.userIndex.get(uid);
      if (set) {
        set.delete(doc.id);
        if (set.size === 0) this.userIndex.delete(uid);
      }
    }
    const sid = typeof meta.conversationId === 'string' && meta.conversationId.trim()
      ? meta.conversationId.trim()
      : typeof meta.sessionId === 'string' && meta.sessionId.trim()
        ? meta.sessionId.trim()
        : '';
    if (sid) {
      const set = this.sessionIndex.get(sid);
      if (set) {
        set.delete(doc.id);
        if (set.size === 0) this.sessionIndex.delete(sid);
      }
    }
    const hashKey = typeof meta.contentHash === 'string' && meta.contentHash.trim()
      ? `${uid}:${meta.contentHash.trim()}`
      : '';
    if (hashKey && uid) {
      const set = this.hashIndex.get(hashKey);
      if (set) {
        set.delete(doc.id);
        if (set.size === 0) this.hashIndex.delete(hashKey);
      }
    }
  }

  private resolveEmbeddingForWrite(
    itemEmbedding: unknown,
    text: string,
    explicitModel?: string,
    explicitVersion?: string
  ): {
    embedding: number[];
    embeddingModel: string;
    embeddingVersion: string;
    embeddingKind: EmbeddingKind;
    embeddingDimensions: number;
    dimensionMismatch: boolean;
  } {
    if (isFiniteVector(itemEmbedding)) {
      if (this.expectedDimensions === null) {
        this.expectedDimensions = itemEmbedding.length;
      }
      if (itemEmbedding.length === this.expectedDimensions) {
        const prov = classifyEmbedderModel(explicitModel || this.embedderModel, itemEmbedding.length);
        return {
          embedding: itemEmbedding,
          embeddingModel: prov.embeddingModel,
          embeddingVersion: explicitVersion || prov.embeddingVersion,
          embeddingKind: prov.embeddingKind,
          embeddingDimensions: itemEmbedding.length,
          dimensionMismatch: false,
        };
      }
      this.onDimensionRepair?.();
      if (!this.allowLocalFallback) {
        throw new Error(
          `ChromaDB Dimension Guard: Collection "${this.name}" (${this.embedderModel}) locks at ${this.expectedDimensions}-dim; cannot mix ${itemEmbedding.length}-dim vector.`
        );
      }
      const targetDims = this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS;
      return {
        embedding: generateEmbedding(text, targetDims),
        embeddingModel: BASELINE_EMBEDDER_MODEL,
        embeddingVersion: BASELINE_EMBEDDER_VERSION,
        embeddingKind: 'lexical_hash_v2',
        embeddingDimensions: targetDims,
        dimensionMismatch: false,
      };
    }

    if (!this.allowLocalFallback) {
      throw new Error(
        `ChromaDB Collection "${this.name}" (${this.embedderModel}) requires a precomputed dense embedding vector.`
      );
    }

    if (Array.isArray(itemEmbedding) && itemEmbedding.length > 0) {
      this.onDimensionRepair?.();
    }
    const targetDims = this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS;
    return {
      embedding: generateEmbedding(text, targetDims),
      embeddingModel: BASELINE_EMBEDDER_MODEL,
      embeddingVersion: BASELINE_EMBEDDER_VERSION,
      embeddingKind: 'lexical_hash_v2',
      embeddingDimensions: targetDims,
      dimensionMismatch: false,
    };
  }

  public add(
    items: Array<{
      id: string;
      text: string;
      metadata?: M;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    }>
  ): void {
    const now = new Date().toISOString();
    const addedDocs: Array<{ doc: ChromaVectorDocument<M>; uid: string }> = [];
    for (const item of items) {
      const existing = this.documents.get(item.id);
      if (existing) this.deindexDocument(existing);
      const resolved = this.resolveEmbeddingForWrite(
        item.embedding,
        item.text,
        item.embeddingModel,
        item.embeddingVersion
      );
      const doc: ChromaVectorDocument<M> = {
        id: item.id,
        text: item.text,
        embedding: resolved.embedding,
        embeddingModel: resolved.embeddingModel,
        embeddingVersion: resolved.embeddingVersion,
        embeddingKind: resolved.embeddingKind,
        embeddingDimensions: resolved.embeddingDimensions,
        dimensionMismatch: resolved.dimensionMismatch,
        metadata: (item.metadata || {}) as M,
        createdAt: now,
        updatedAt: now,
      };
      this.documents.set(item.id, doc);
      this.indexDocument(doc);
      const uid = extractDocumentUid(doc.metadata);
      if (uid && !isDisallowedUserKey(uid)) {
        addedDocs.push({ doc, uid });
      }
    }
    this.onMutate?.();
    for (const { doc, uid } of addedDocs) {
      void persistDocToSupabase(this.name, doc, uid).catch((err) => {
        const msg = err?.message || String(err);
        recordSupabaseFailure('write', msg);
        console.error(`[ChromaDB Supabase] Background persist failed for doc ${doc.id}:`, msg);
      });
    }
  }

  private _upsertLocal(item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
    embeddingModel?: string;
    embeddingVersion?: string;
  }): ChromaVectorDocument<M> {
    const existing = this.documents.get(item.id);
    if (existing) this.deindexDocument(existing);
    const now = new Date().toISOString();
    const resolved = this.resolveEmbeddingForWrite(
      item.embedding,
      item.text,
      item.embeddingModel,
      item.embeddingVersion
    );

    const doc: ChromaVectorDocument<M> = {
      id: item.id,
      text: item.text,
      embedding: resolved.embedding,
      embeddingModel: resolved.embeddingModel,
      embeddingVersion: resolved.embeddingVersion,
      embeddingKind: resolved.embeddingKind,
      embeddingDimensions: resolved.embeddingDimensions,
      dimensionMismatch: resolved.dimensionMismatch,
      metadata: {
        ...(existing?.metadata || {}),
        ...(item.metadata || {}),
      } as M,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    this.documents.set(item.id, doc);
    this.indexDocument(doc);
    this.onMutate?.();
    return doc;
  }

  public upsert(item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
    embeddingModel?: string;
    embeddingVersion?: string;
  }): ChromaVectorDocument<M> {
    const doc = this._upsertLocal(item);
    const uid = extractDocumentUid(doc.metadata);
    if (uid && !isDisallowedUserKey(uid)) {
      void persistDocToSupabase(this.name, doc, uid).catch((err) => {
        const msg = err?.message || String(err);
        recordSupabaseFailure('write', msg);
        console.error(`[ChromaDB Supabase] Background persist failed for doc ${doc.id}:`, msg);
      });
    }
    return doc;
  }

  public async upsertAsync(item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
    embeddingModel?: string;
    embeddingVersion?: string;
  }): Promise<ChromaVectorDocument<M>> {
    const doc = this._upsertLocal(item);
    const uid = extractDocumentUid(doc.metadata);
    if (uid && !isDisallowedUserKey(uid)) {
      await persistDocToSupabase(this.name, doc, uid);
    }
    return doc;
  }

  public async upsertDurable(item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
    embeddingModel?: string;
    embeddingVersion?: string;
  }): Promise<DurableUpsertResult<M>> {
    let doc: ChromaVectorDocument<M>;
    try {
      doc = this._upsertLocal(item);
    } catch (localErr: unknown) {
      return {
        ok: false,
        mode: 'local_fallback',
        error: localErr instanceof Error ? localErr.message : String(localErr),
      };
    }

    const uid = extractDocumentUid(doc.metadata);
    if (!uid || isDisallowedUserKey(uid)) {
      return {
        ok: false,
        mode: 'local_fallback',
        error: 'Valid authenticated userId/uid is required for durable Supabase persistence.',
        doc,
      };
    }

    const client = getSupabaseAdmin();
    if (!client) {
      return {
        ok: false,
        mode: 'local_fallback',
        error: 'Supabase client is not configured; stored in local L1 cache only.',
        doc,
      };
    }

    try {
      const res = await persistDocToSupabase(this.name, doc, uid, { requireDurable: true });
      if (res.ok && res.mode === 'supabase') {
        return {
          ok: true,
          mode: 'supabase',
          doc,
        };
      }
      return {
        ok: false,
        mode: 'local_fallback',
        error: res.reason || 'Supabase persistence did not confirm durability.',
        doc,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        mode: 'local_fallback',
        error: err instanceof Error ? err.message : String(err),
        doc,
      };
    }
  }

  public async upsertBatchAsync(
    items: Array<{
      id: string;
      text: string;
      metadata?: M;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    }>
  ): Promise<{
    durable: boolean;
    total: number;
    succeededIds: string[];
    failedItems: Array<{ id: string; reason: string }>;
    docs: ChromaVectorDocument<M>[];
  }> {
    const docs: ChromaVectorDocument<M>[] = [];
    const succeededIds: string[] = [];
    const failedItems: Array<{ id: string; reason: string }> = [];
    const supabaseConfigured = Boolean(getSupabaseAdmin());
    let uidTargetCount = 0;
    let uidDurableCount = 0;

    for (const item of items) {
      let doc: ChromaVectorDocument<M>;
      try {
        doc = this._upsertLocal(item);
        docs.push(doc);
      } catch (localErr: unknown) {
        failedItems.push({
          id: item.id,
          reason: localErr instanceof Error ? localErr.message : String(localErr),
        });
        continue;
      }

      const uid = extractDocumentUid(doc.metadata);
      if (uid && !isDisallowedUserKey(uid)) {
        uidTargetCount++;
        try {
          const persistRes = await persistDocToSupabase(this.name, doc, uid);
          if (persistRes.durable) {
            uidDurableCount++;
            succeededIds.push(doc.id);
          } else if (supabaseConfigured) {
            failedItems.push({
              id: doc.id,
              reason: persistRes.reason || 'Supabase persistence was not durable',
            });
          } else {
            succeededIds.push(doc.id);
          }
        } catch (supaErr: unknown) {
          failedItems.push({
            id: doc.id,
            reason: supaErr instanceof Error ? supaErr.message : String(supaErr),
          });
        }
      } else {
        succeededIds.push(doc.id);
      }
    }

    const durable =
      failedItems.length === 0 &&
      (uidTargetCount === 0
        ? Boolean(this.onMutate)
        : supabaseConfigured
          ? uidDurableCount === uidTargetCount
          : Boolean(this.onMutate));

    return {
      durable,
      total: items.length,
      succeededIds,
      failedItems,
      docs,
    };
  }

  public async addAsync(
    items: Array<{
      id: string;
      text: string;
      metadata?: M;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    }>
  ) {
    return this.upsertBatchAsync(items);
  }

  private _updateLocal(
    id: string,
    patch: {
      text?: string;
      metadata?: Partial<M>;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    }
  ): ChromaVectorDocument<M> | null {
    const existing = this.documents.get(id);
    if (!existing) return null;
    this.deindexDocument(existing);

    const nextText = typeof patch.text === 'string' ? patch.text : existing.text;
    let nextEmb = existing.embedding;
    let embeddingModel = existing.embeddingModel || this.embedderModel;
    let embeddingVersion = existing.embeddingVersion || this.embedderVersion;
    let embeddingKind = existing.embeddingKind || this.embeddingKind;
    let embeddingDimensions = existing.embeddingDimensions || existing.embedding.length;
    let dimensionMismatch = Boolean(existing.dimensionMismatch);

    if (patch.embedding) {
      const resolved = this.resolveEmbeddingForWrite(
        patch.embedding,
        nextText,
        patch.embeddingModel,
        patch.embeddingVersion
      );
      nextEmb = resolved.embedding;
      embeddingModel = resolved.embeddingModel;
      embeddingVersion = resolved.embeddingVersion;
      embeddingKind = resolved.embeddingKind;
      embeddingDimensions = resolved.embeddingDimensions;
      dimensionMismatch = resolved.dimensionMismatch;
    } else if (typeof patch.text === 'string' && this.allowLocalFallback) {
      const targetDims = this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS;
      nextEmb = generateEmbedding(nextText, targetDims);
      embeddingModel = BASELINE_EMBEDDER_MODEL;
      embeddingVersion = BASELINE_EMBEDDER_VERSION;
      embeddingKind = 'lexical_hash_v2';
      embeddingDimensions = targetDims;
      dimensionMismatch = false;
    }

    const updated: ChromaVectorDocument<M> = {
      ...existing,
      text: nextText,
      embedding: nextEmb,
      embeddingModel,
      embeddingVersion,
      embeddingKind,
      embeddingDimensions,
      dimensionMismatch,
      metadata: {
        ...existing.metadata,
        ...(patch.metadata || {}),
      } as M,
      updatedAt: new Date().toISOString(),
    };
    this.documents.set(id, updated);
    this.indexDocument(updated);
    this.onMutate?.();
    return updated;
  }

  public update(
    id: string,
    patch: {
      text?: string;
      metadata?: Partial<M>;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    }
  ): ChromaVectorDocument<M> | null {
    const updated = this._updateLocal(id, patch);
    if (updated) {
      const uid = extractDocumentUid(updated.metadata);
      if (uid && !isDisallowedUserKey(uid)) {
        void persistDocToSupabase(this.name, updated, uid).catch((err) => {
          const msg = err?.message || String(err);
          recordSupabaseFailure('write', msg);
          console.error(`[ChromaDB Supabase] Background update persist failed for doc ${updated.id}:`, msg);
        });
      }
    }
    return updated;
  }

  public async updateAsync(
    id: string,
    patch: {
      text?: string;
      metadata?: Partial<M>;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    }
  ): Promise<ChromaVectorDocument<M> | null> {
    const prevDoc = this.documents.get(id);
    const prevSnapshot = prevDoc
      ? {
          ...prevDoc,
          embedding: Array.isArray(prevDoc.embedding) ? [...prevDoc.embedding] : prevDoc.embedding,
          metadata: prevDoc.metadata ? ({ ...prevDoc.metadata } as M) : ({} as M),
        }
      : null;
    const updated = this._updateLocal(id, patch);
    if (updated) {
      const uid = extractDocumentUid(updated.metadata);
      if (uid && !isDisallowedUserKey(uid)) {
        try {
          await persistDocToSupabase(this.name, updated, uid);
        } catch (err) {
          // Roll back local mutation so L1 never diverges silently from failed Supabase persistence
          this.deindexDocument(updated);
          if (prevSnapshot) {
            this.documents.set(id, prevSnapshot);
            this.indexDocument(prevSnapshot);
          } else {
            this.documents.delete(id);
          }
          this.onMutate?.();
          throw err;
        }
      }
    }
    return updated;
  }

  public getByUser(userId: string): ChromaVectorDocument<M>[] {
    if (isDisallowedUserKey(userId)) return [];
    const ids = this.userIndex.get(userId.trim());
    if (!ids || ids.size === 0) return [];
    const out: ChromaVectorDocument<M>[] = [];
    for (const id of ids) {
      const doc = this.documents.get(id);
      if (doc) out.push(doc);
    }
    return out;
  }

  private hasLocalScopeDocs(scope: { userId?: string; sessionId?: string }): boolean {
    const uid = typeof scope.userId === 'string' ? scope.userId.trim() : '';
    const sid = typeof scope.sessionId === 'string' ? scope.sessionId.trim() : '';
    if (uid) {
      if (isDisallowedUserKey(uid)) return false;
      if (sid) {
        return this.getByUserSession(uid, sid).length > 0;
      }
      return this.countByUser(uid) > 0;
    }
    if (sid) {
      return (this.sessionIndex.get(sid)?.size || 0) > 0;
    }
    return this.documents.size > 0;
  }

  public async ensureHydratedForScope(scope: {
    userId?: string;
    sessionId?: string;
    forceRefresh?: boolean;
  }): Promise<boolean> {
    const client = getSupabaseAdmin();
    if (!client) return false;

    if (scope.userId !== undefined && isDisallowedUserKey(scope.userId)) {
      return false;
    }

    const safeUid = typeof scope.userId === 'string' ? scope.userId.trim() : '';
    const safeSid = typeof scope.sessionId === 'string' ? scope.sessionId.trim() : '';
    if (!safeUid && !safeSid) return false;

    // Treat in-memory index strictly as a fast L1 cache in front of Supabase
    if (
      !scope.forceRefresh &&
      this.hasLocalScopeDocs({ userId: safeUid || undefined, sessionId: safeSid || undefined })
    ) {
      return false;
    }

    let hydratedAny = false;
    try {
      const batchSize = 1000;
      let from = 0;
      let hasMore = true;
      while (hasMore) {
        const baseSelect = client.from('vector_memories').select('*');
        const scopedSelect = safeUid ? baseSelect.eq('uid', safeUid) : baseSelect;
        const { data, error } = await scopedSelect;
        if (error) {
          recordSupabaseFailure('read', error.message, safeUid || undefined, this.name);
          console.error(
            `[ChromaDB Supabase] Failed to hydrate vector_memories (${safeUid ? `user "${safeUid}"` : `session "${safeSid}"`}):`,
            error.message
          );
          if (process.env.STRICT_SUPABASE_DURABILITY === 'true') {
            throw new Error(`[ChromaDB Supabase] Read failed: ${error.message}`);
          }
          break;
        }
        if (Array.isArray(data)) {
          recordSupabaseSuccess('read', safeUid || undefined, this.name);
          for (const row of data) {
            const doc = mapSupabaseRowToDocument<M>(row, this);
            if (doc) {
              const rowColName =
                row && typeof row === 'object' && 'collection_name' in row
                  ? String((row as { collection_name?: unknown }).collection_name || '')
                  : '';
              if (this.name && rowColName && rowColName !== this.name) continue;
              if (!safeUid && safeSid) {
                const meta = (doc.metadata || {}) as Record<string, unknown>;
                const docSid =
                  typeof meta.conversationId === 'string' && meta.conversationId.trim()
                    ? meta.conversationId.trim()
                    : typeof meta.sessionId === 'string' && meta.sessionId.trim()
                      ? meta.sessionId.trim()
                      : '';
                if (docSid !== safeSid) continue;
              }
              if (this._mergeHydratedDocument(doc)) {
                hydratedAny = true;
              }
            }
          }
          hasMore = false;
        } else {
          hasMore = false;
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      recordSupabaseFailure('read', msg, safeUid || undefined, this.name);
      console.error(
        `[ChromaDB Supabase] Error hydrating Supabase (${safeUid ? `user "${safeUid}"` : `session "${safeSid}"`}):`,
        msg
      );
      if (process.env.STRICT_SUPABASE_DURABILITY === 'true') {
        throw err;
      }
    }
    return hydratedAny;
  }

  public async getByUserAsync(
    userId: string,
    options?: { forceRefresh?: boolean }
  ): Promise<ChromaVectorDocument<M>[]> {
    if (isDisallowedUserKey(userId)) return [];
    const safeUid = userId.trim();
    await this.ensureHydratedForScope({
      userId: safeUid,
      forceRefresh: options?.forceRefresh,
    });
    return this.getByUser(safeUid);
  }


  public getByUserSession(userId: string, sessionId: string): ChromaVectorDocument<M>[] {
    if (isDisallowedUserKey(userId)) return [];
    const uid = userId.trim();
    const sid = (sessionId || '').trim();
    if (!sid) return this.getByUser(uid);

    const userIds = this.userIndex.get(uid);
    const sessionIds = this.sessionIndex.get(sid);
    if (!userIds || !sessionIds || userIds.size === 0 || sessionIds.size === 0) return [];

    const out: ChromaVectorDocument<M>[] = [];
    // Iterate the smaller set for O(min(|userDocs|, |sessionDocs|))
    if (userIds.size <= sessionIds.size) {
      for (const id of userIds) {
        if (sessionIds.has(id)) {
          const doc = this.documents.get(id);
          if (doc) out.push(doc);
        }
      }
    } else {
      for (const id of sessionIds) {
        if (userIds.has(id)) {
          const doc = this.documents.get(id);
          if (doc) out.push(doc);
        }
      }
    }
    return out;
  }

  public async getByUserSessionAsync(
    userId: string,
    sessionId: string,
    options?: { forceRefresh?: boolean }
  ): Promise<ChromaVectorDocument<M>[]> {
    if (isDisallowedUserKey(userId)) return [];
    const safeUid = userId.trim();
    const safeSid = (sessionId || '').trim();
    await this.ensureHydratedForScope({
      userId: safeUid,
      sessionId: safeSid || undefined,
      forceRefresh: options?.forceRefresh,
    });
    return this.getByUserSession(safeUid, safeSid);
  }

  public findByContentHash(userId: string, contentHash: string): ChromaVectorDocument<M>[] {
    if (isDisallowedUserKey(userId) || !contentHash.trim()) return [];
    const ids = this.hashIndex.get(`${userId.trim()}:${contentHash.trim()}`);
    if (!ids || ids.size === 0) return [];
    const out: ChromaVectorDocument<M>[] = [];
    for (const id of ids) {
      const doc = this.documents.get(id);
      if (doc) out.push(doc);
    }
    return out;
  }

  public query(options: {
    queryText?: string;
    queryEmbedding?: number[];
    nResults?: number;
    offset?: number;
    userId?: string;
    sessionId?: string;
    where?: (doc: ChromaVectorDocument<M>) => boolean;
  }): ChromaQueryResult<M>[] {
    const nResults = Math.max(1, options.nResults || 10);
    const offset = Math.max(0, options.offset || 0);

    let queryEmb: number[] | null = null;
    let queryKind: EmbeddingKind = this.embeddingKind;
    if (isFiniteVector(options.queryEmbedding)) {
      if (this.expectedDimensions !== null && options.queryEmbedding.length !== this.expectedDimensions) {
        console.warn(
          `[ChromaDB Dimension Guard] Query vector (${options.queryEmbedding.length}-dim) does not match collection "${this.name}" (${this.expectedDimensions}-dim, ${this.embedderModel}); skipping incompatible vector dot product.`
        );
        this.onDimensionRepair?.();
      } else {
        queryEmb = options.queryEmbedding;
        queryKind = this.embeddingKind;
      }
    } else if (options.queryText && this.allowLocalFallback) {
      if ((options.queryEmbedding as number[] | undefined)?.length) {
        this.onDimensionRepair?.();
      }
      queryEmb = generateEmbedding(options.queryText, this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS);
      queryKind = 'lexical_hash_v2';
    }

    // Use indexed user/session narrowing first so we NEVER scan other users' records when userId is provided
    let baseDocs: ChromaVectorDocument<M>[];
    if (options.userId !== undefined) {
      if (isDisallowedUserKey(options.userId)) {
        return [];
      }
      baseDocs = options.sessionId
        ? this.getByUserSession(options.userId, options.sessionId)
        : this.getByUser(options.userId);
    } else if (options.sessionId) {
      const sids = this.sessionIndex.get(options.sessionId.trim());
      baseDocs = [];
      if (sids) {
        for (const id of sids) {
          const d = this.documents.get(id);
          if (d) baseDocs.push(d);
        }
      }
    } else {
      baseDocs = Array.from(this.documents.values());
    }

    const candidates = options.where ? baseDocs.filter(options.where) : baseDocs;
    if (candidates.length === 0) {
      if ((options.userId || options.sessionId) && getSupabaseAdmin()) {
        void this.ensureHydratedForScope({
          userId: options.userId,
          sessionId: options.sessionId,
        }).catch(() => {});
      }
      return [];
    }

    if (!queryEmb) {
      if (options.queryText) {
        return candidates
          .map((doc) => {
            const lex = lexicalOverlapBoost(options.queryText!, doc.text);
            return {
              document: doc,
              similarity: lex,
              vectorSimilarity: 0,
              distance: Math.max(0, 1.0 - lex),
              embeddingKind: doc.embeddingKind || this.embeddingKind,
            };
          })
          .sort((a, b) => b.similarity - a.similarity)
          .slice(offset, offset + nResults);
      }
      return candidates
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(offset, offset + nResults)
        .map((doc) => ({
          document: doc,
          similarity: 1.0,
          vectorSimilarity: 1.0,
          distance: 0.0,
          embeddingKind: doc.embeddingKind || this.embeddingKind,
        }));
    }

    const nowMs = Date.now();
    const scored: ChromaQueryResult<M>[] = candidates.map((doc) => {
      let docEmb = doc.embedding;
      if (doc.dimensionMismatch || !isValidVector(docEmb, queryEmb!.length)) {
        if (this.allowLocalFallback && queryEmb!.length === CHROMA_VECTOR_DIMENSIONS) {
          this.onDimensionRepair?.();
          docEmb = generateEmbedding(doc.text, CHROMA_VECTOR_DIMENSIONS);
          doc.embedding = docEmb;
          doc.embeddingModel = BASELINE_EMBEDDER_MODEL;
          doc.embeddingVersion = BASELINE_EMBEDDER_VERSION;
          doc.embeddingKind = 'lexical_hash_v2';
          doc.embeddingDimensions = CHROMA_VECTOR_DIMENSIONS;
          doc.dimensionMismatch = false;
        } else {
          // Never drop or compare mismatched dense vectors; degrade cleanly to lexical overlap
          const lexOnly = options.queryText ? lexicalOverlapBoost(options.queryText, doc.text) : 0;
          return {
            document: doc,
            similarity: lexOnly * 0.35,
            vectorSimilarity: 0,
            distance: 1.0 - lexOnly * 0.35,
            embeddingKind: doc.embeddingKind || this.embeddingKind,
          };
        }
      }

      const vectorSim = cosineSimilarity(queryEmb!, docEmb);
      const lexBoost = options.queryText ? lexicalOverlapBoost(options.queryText, doc.text) : 0;
      const ageHours = Math.max(0, (nowMs - new Date(doc.updatedAt).getTime()) / 3600000);
      const recencyBoost = Math.exp(-ageHours / 168) * 0.06;
      const importanceRaw = Number((doc.metadata as Record<string, unknown> | undefined)?.importanceScore);
      const importanceBoost = Number.isFinite(importanceRaw) ? Math.min(0.08, Math.max(0, importanceRaw * 0.04)) : 0;

      // Neural embeddings carry stronger semantic signal weight than lexical hash projections
      const vectorWeight = queryKind === 'neural_dense' ? 0.78 : 0.68;
      const lexWeight = queryKind === 'neural_dense' ? 0.14 : 0.24;
      const combinedSim = Math.min(1, vectorSim * vectorWeight + lexBoost * lexWeight + recencyBoost + importanceBoost);

      return {
        document: doc,
        similarity: combinedSim,
        vectorSimilarity: vectorSim,
        distance: Math.max(0, 1.0 - combinedSim),
        embeddingKind: doc.embeddingKind || queryKind,
      };
    });

    return scored
      .sort((a, b) => b.similarity - a.similarity)
      .slice(offset, offset + nResults);
  }

  public async queryAsync(options: {
    queryText?: string;
    queryEmbedding?: number[];
    nResults?: number;
    offset?: number;
    userId?: string;
    sessionId?: string;
    where?: (doc: ChromaVectorDocument<M>) => boolean;
    forceRefresh?: boolean;
  }): Promise<ChromaQueryResult<M>[]> {
    if (options.userId !== undefined && isDisallowedUserKey(options.userId)) {
      return [];
    }
    const hadLocalBefore = this.hasLocalScopeDocs({
      userId: options.userId,
      sessionId: options.sessionId,
    });
    if (options.userId || options.sessionId) {
      await this.ensureHydratedForScope({
        userId: options.userId,
        sessionId: options.sessionId,
        forceRefresh: options.forceRefresh,
      });
    }
    const results = this.query(options);
    if (
      results.length === 0 &&
      hadLocalBefore &&
      !options.forceRefresh &&
      (options.userId || options.sessionId) &&
      getSupabaseAdmin()
    ) {
      const refreshed = await this.ensureHydratedForScope({
        userId: options.userId,
        sessionId: options.sessionId,
        forceRefresh: true,
      });
      if (refreshed) {
        return this.query(options);
      }
    }
    return results;
  }

  public get(id: string): ChromaVectorDocument<M> | undefined {
    return this.documents.get(id);
  }

  public getAll(): ChromaVectorDocument<M>[] {
    return Array.from(this.documents.values());
  }

  private _deleteLocal(id: string): ChromaVectorDocument<M> | null {
    const existing = this.documents.get(id);
    if (!existing) return null;
    this.deindexDocument(existing);
    const existed = this.documents.delete(id);
    if (existed) {
      this.onMutate?.();
      return existing;
    }
    return null;
  }

  public delete(id: string): boolean {
    const removed = this._deleteLocal(id);
    if (!removed) return false;
    const uid = extractDocumentUid(removed.metadata);
    if (uid && !isDisallowedUserKey(uid)) {
      void deleteDocFromSupabase(this.name, id, uid).catch((err) => {
        const msg = err?.message || String(err);
        recordSupabaseFailure('delete', msg);
        console.error(`[ChromaDB Supabase] Background delete failed for doc ${id}:`, msg);
      });
    }
    return true;
  }

  public async deleteAsync(id: string, userId?: string): Promise<boolean> {
    const removed = this._deleteLocal(id);
    const explicitUid = userId && !isDisallowedUserKey(userId) ? userId.trim() : '';
    const uid = explicitUid || (removed ? extractDocumentUid(removed.metadata) : '');
    if (uid && !isDisallowedUserKey(uid)) {
      try {
        await deleteDocFromSupabase(this.name, id, uid);
      } catch (err) {
        // Restore removed doc locally if remote delete failed to avoid zombie split-brain
        if (removed) {
          this.documents.set(id, removed);
          this.indexDocument(removed);
          this.onMutate?.();
        }
        throw err;
      }
    }
    return Boolean(removed);
  }

  private _deleteWhereLocal(predicate: (doc: ChromaVectorDocument<M>) => boolean): Array<{ id: string; uid: string }> {
    const removed: Array<{ id: string; uid: string }> = [];
    for (const [id, doc] of Array.from(this.documents.entries())) {
      if (predicate(doc)) {
        this.deindexDocument(doc);
        this.documents.delete(id);
        removed.push({ id, uid: extractDocumentUid(doc.metadata) });
      }
    }
    if (removed.length > 0) {
      this.onMutate?.();
    }
    return removed;
  }

  public deleteWhere(predicate: (doc: ChromaVectorDocument<M>) => boolean): number {
    const removed = this._deleteWhereLocal(predicate);
    for (const item of removed) {
      if (item.uid && !isDisallowedUserKey(item.uid)) {
        void deleteDocFromSupabase(this.name, item.id, item.uid).catch((err) => {
          const msg = err?.message || String(err);
          recordSupabaseFailure('delete', msg);
          console.error(`[ChromaDB Supabase] Background deleteWhere failed for doc ${item.id}:`, msg);
        });
      }
    }
    return removed.length;
  }

  public async deleteWhereAsync(predicate: (doc: ChromaVectorDocument<M>) => boolean): Promise<number> {
    const removed = this._deleteWhereLocal(predicate);
    for (const item of removed) {
      if (item.uid && !isDisallowedUserKey(item.uid)) {
        await deleteDocFromSupabase(this.name, item.id, item.uid);
      }
    }
    return removed.length;
  }

  private _deleteByUserLocal(userId: string, predicate?: (doc: ChromaVectorDocument<M>) => boolean): string[] {
    if (isDisallowedUserKey(userId)) return [];
    const safeUid = userId.trim();
    const ids = this.userIndex.get(safeUid);
    if (!ids || ids.size === 0) return [];
    const deletedIds: string[] = [];
    for (const id of Array.from(ids)) {
      const doc = this.documents.get(id);
      if (!doc) continue;
      if (!predicate || predicate(doc)) {
        this.deindexDocument(doc);
        this.documents.delete(id);
        deletedIds.push(id);
      }
    }
    if (deletedIds.length > 0) {
      this.onMutate?.();
    }
    return deletedIds;
  }

  public deleteByUser(userId: string, predicate?: (doc: ChromaVectorDocument<M>) => boolean): number {
    if (isDisallowedUserKey(userId)) return 0;
    const safeUid = userId.trim();
    const deletedIds = this._deleteByUserLocal(safeUid, predicate);
    if (!predicate) {
      void deleteUserDocsFromSupabase(this.name, safeUid).catch((err) => {
        const msg = err?.message || String(err);
        recordSupabaseFailure('delete', msg);
        console.error(`[ChromaDB Supabase] Background user delete failed for "${safeUid}":`, msg);
      });
    } else {
      for (const id of deletedIds) {
        void deleteDocFromSupabase(this.name, id, safeUid).catch((err) => {
          const msg = err?.message || String(err);
          recordSupabaseFailure('delete', msg);
          console.error(`[ChromaDB Supabase] Background deleteByUser item failed for doc ${id}:`, msg);
        });
      }
    }
    return deletedIds.length;
  }

  public async deleteByUserAsync(userId: string, predicate?: (doc: ChromaVectorDocument<M>) => boolean): Promise<number> {
    if (isDisallowedUserKey(userId)) return 0;
    const safeUid = userId.trim();
    const deletedIds = this._deleteByUserLocal(safeUid, predicate);
    if (!predicate) {
      await deleteUserDocsFromSupabase(this.name, safeUid);
    } else {
      for (const id of deletedIds) {
        await deleteDocFromSupabase(this.name, id, safeUid);
      }
    }
    return deletedIds.length;
  }


  public count(): number {
    return this.documents.size;
  }

  public countByUser(userId: string): number {
    if (isDisallowedUserKey(userId)) return 0;
    return this.userIndex.get(userId.trim())?.size || 0;
  }

  public countDimensionMismatches(): number {
    let count = 0;
    for (const doc of this.documents.values()) {
      if (
        doc.dimensionMismatch ||
        !isFiniteVector(doc.embedding) ||
        (this.expectedDimensions !== null && doc.embedding.length !== this.expectedDimensions)
      ) {
        count++;
      }
    }
    return count;
  }

  public clear(): void {
    this.documents.clear();
    this.userIndex.clear();
    this.sessionIndex.clear();
    this.hashIndex.clear();
    this.onMutate?.();
  }

  public _hydrate(docs: ChromaVectorDocument<M>[]): number {
    this.documents.clear();
    this.userIndex.clear();
    this.sessionIndex.clear();
    this.hashIndex.clear();
    let repairs = 0;

    for (const d of docs) {
      if (!d || typeof d.id !== 'string') continue;
      if (isFiniteVector(d.embedding)) {
        if (this.expectedDimensions === null) {
          this.expectedDimensions = d.embedding.length;
        }
        if (d.embedding.length === this.expectedDimensions) {
          const prov = classifyEmbedderModel(d.embeddingModel || this.embedderModel, d.embedding.length);
          const hydratedDoc: ChromaVectorDocument<M> = {
            ...d,
            embeddingModel: d.embeddingModel || prov.embeddingModel,
            embeddingVersion: d.embeddingVersion || prov.embeddingVersion,
            embeddingKind: d.embeddingKind || prov.embeddingKind,
            embeddingDimensions: d.embeddingDimensions || d.embedding.length,
            dimensionMismatch: false,
          };
          this.documents.set(d.id, hydratedDoc);
          this.indexDocument(hydratedDoc);
          continue;
        }
      }

      if (!this.allowLocalFallback) {
        // Non-destructive: preserve record with dimensionMismatch flag so data is NEVER silently dropped
        repairs++;
        const actualDims = Array.isArray(d.embedding) ? d.embedding.length : 0;
        const quarantinedDoc: ChromaVectorDocument<M> = {
          ...d,
          embedding: isFiniteVector(d.embedding) ? d.embedding : [],
          embeddingModel: d.embeddingModel || this.embedderModel,
          embeddingVersion: d.embeddingVersion || this.embedderVersion,
          embeddingKind: d.embeddingKind || this.embeddingKind,
          embeddingDimensions: actualDims,
          dimensionMismatch: true,
        };
        this.documents.set(d.id, quarantinedDoc);
        this.indexDocument(quarantinedDoc);
        continue;
      }

      if (Array.isArray(d.embedding) && d.embedding.length > 0) {
        repairs++;
      }
      const targetDims = this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS;
      const normalizedEmb = generateEmbedding(d.text || '', targetDims);
      const repairedDoc: ChromaVectorDocument<M> = {
        ...d,
        embedding: normalizedEmb,
        embeddingModel: BASELINE_EMBEDDER_MODEL,
        embeddingVersion: BASELINE_EMBEDDER_VERSION,
        embeddingKind: 'lexical_hash_v2',
        embeddingDimensions: targetDims,
        dimensionMismatch: false,
      };
      this.documents.set(d.id, repairedDoc);
      this.indexDocument(repairedDoc);
    }
    return repairs;
  }

  public _mergeHydratedDocument(doc: ChromaVectorDocument<M>): boolean {
    if (!doc || typeof doc.id !== 'string' || !doc.id.trim()) return false;
    const existing = this.documents.get(doc.id);
    if (existing) {
      const existingMs = Date.parse(existing.updatedAt || existing.createdAt || '');
      const incomingMs = Date.parse(doc.updatedAt || doc.createdAt || '');
      if (Number.isFinite(existingMs) && (!Number.isFinite(incomingMs) || existingMs > incomingMs)) {
        return false;
      }
      this.deindexDocument(existing);
    }
    if (isFiniteVector(doc.embedding) && this.expectedDimensions === null) {
      this.expectedDimensions = doc.embedding.length;
    }
    this.documents.set(doc.id, doc);
    this.indexDocument(doc);
    return true;
  }
}

/**
 * Chroma Vector Database Persistent Client
 */
export class ChromaClient {
  private collections: Map<string, ChromaCollection<Record<string, unknown>>> = new Map();
  private saveTimeout: NodeJS.Timeout | null = null;
  private isWriting = false;
  private dirty = false;
  private writeSeq = 0;
  private writeQueue: Promise<void> = Promise.resolve();
  private operationLocks: Map<string, Promise<unknown>> = new Map();
  private activePath: string = PRIMARY_STORE_PATH;
  private readonly customStorePath?: string;
  private lastPersistedAt: string | null = null;
  private totalWrites = 0;
  private dimensionMismatchesFixed = 0;
  private lastWriteError: string | null = null;
  private externalHttpVerified = false;
  private externalHttpUrl: string | null = null;
  private externalHttpLastCheckedAt: string | null = null;
  private externalHttpError: string | null = null;

  constructor(customStorePath?: string) {
    if (customStorePath) {
      const check = resolveContainedPath(customStorePath, getAllowedStoreRoots());
      if (!check.safe || !check.resolvedPath) {
        throw new Error(check.reason || 'Blocked unsafe ChromaDB storage path.');
      }
      this.customStorePath = check.resolvedPath;
      this.activePath = check.resolvedPath;
    }
    this.loadFromDisk();
  }

  /**
   * Serializes concurrent async mutating operations for a given lock key (e.g. `user:<uid>`)
   * so interleaved reads + upserts + consolidations never race or corrupt state.
   */
  public async withWriteLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const key = lockKey || '__global__';
    const prev = this.operationLocks.get(key) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const chained = prev.then(() => gate, () => gate);
    this.operationLocks.set(key, chained);

    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.operationLocks.get(key) === chained) {
        this.operationLocks.delete(key);
      }
    }
  }

  public getOrCreateCollection<M = Record<string, unknown>>(
    name: string,
    options?: ChromaCollectionOptions
  ): ChromaCollection<M> {
    let col = this.collections.get(name) as ChromaCollection<M> | undefined;
    if (!col) {
      col = new ChromaCollection<M>(
        name,
        () => this.scheduleSave(),
        () => {
          this.dimensionMismatchesFixed += 1;
        },
        options
      );
      this.collections.set(name, col as unknown as ChromaCollection<Record<string, unknown>>);
    } else if (options) {
      if (options.embedderModel && col.embedderModel === 'external-dense') {
        const prov = classifyEmbedderModel(options.embedderModel, options.expectedDimensions || undefined);
        col.embedderModel = options.embedderModel;
        col.embedderVersion = options.embedderVersion || prov.embeddingVersion;
        col.embeddingKind = options.embeddingKind || prov.embeddingKind;
      }
      if (
        options.expectedDimensions !== undefined &&
        options.expectedDimensions !== null &&
        col.expectedDimensions === null
      ) {
        col.expectedDimensions = options.expectedDimensions;
      }
    }
    return col;
  }

  public countTotalVectors(): number {
    let total = 0;
    this.collections.forEach((col) => {
      total += col.count();
    });
    return total;
  }

  public getCollectionNames(): string[] {
    return Array.from(this.collections.keys());
  }

  public getCollectionCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    this.collections.forEach((col, name) => {
      counts[name] = col.count();
    });
    return counts;
  }

  public getActiveStoragePath(): string {
    return this.activePath;
  }

  public getPersistPath(): string {
    return this.activePath;
  }

  public setExternalHttpReachable(verified: boolean, url?: string | null, err?: string | null): void {
    const targetUrl = (url ?? process.env.CHROMA_SERVER_URL ?? '').trim();
    this.externalHttpUrl = targetUrl || null;
    this.externalHttpVerified = Boolean(verified && targetUrl);
    this.externalHttpLastCheckedAt = new Date().toISOString();
    this.externalHttpError = err ? String(err).slice(0, 200) : null;
  }

  public async probeExternalChromaHealth(timeoutMs: number = 3000): Promise<boolean> {
    const rawUrl = (process.env.CHROMA_SERVER_URL || '').trim().replace(/\/+$/, '');
    if (!rawUrl) {
      this.externalHttpUrl = null;
      this.externalHttpVerified = false;
      this.externalHttpError = null;
      return false;
    }
    this.externalHttpUrl = rawUrl;
    for (const ep of ['/api/v2/heartbeat', '/api/v1/heartbeat']) {
      try {
        const res = await fetch(`${rawUrl}${ep}`, {
          method: 'GET',
          signal: AbortSignal.timeout(Math.max(500, timeoutMs)),
        });
        if (res.ok) {
          this.externalHttpVerified = true;
          this.externalHttpLastCheckedAt = new Date().toISOString();
          this.externalHttpError = null;
          return true;
        }
      } catch (err: unknown) {
        this.externalHttpError = err instanceof Error ? err.message : 'External Chroma server unreachable';
      }
    }
    this.externalHttpVerified = false;
    this.externalHttpLastCheckedAt = new Date().toISOString();
    if (!this.externalHttpError) {
      this.externalHttpError = 'Heartbeat check returned non-OK status';
    }
    return false;
  }

  public getPersistenceTelemetry() {
    const externalChromaUrl = (process.env.CHROMA_SERVER_URL || '').trim();
    const externalHttpConfigured = Boolean(externalChromaUrl);
    const externalHttpVerified = Boolean(
      externalChromaUrl &&
        this.externalHttpVerified &&
        this.externalHttpUrl === externalChromaUrl
    );
    const isUsingCustomPersistPath = Boolean(process.env.CHROMA_PERSIST_PATH);
    let dimensionMismatchesActive = 0;
    const collectionDimensions: Record<
      string,
      {
        dimensions: number | null;
        embedder: string;
        embedderVersion: string;
        embeddingKind: EmbeddingKind;
        count: number;
        mismatches: number;
      }
    > = {};
    this.collections.forEach((col, name) => {
      const mismatches = col.countDimensionMismatches();
      dimensionMismatchesActive += mismatches;
      collectionDimensions[name] = {
        dimensions: col.expectedDimensions,
        embedder: col.embedderModel,
        embedderVersion: col.embedderVersion,
        embeddingKind: col.embeddingKind,
        count: col.count(),
        mismatches,
      };
    });
    const isLocalFilePresent = fs.existsSync(this.activePath);
    const supabaseAdmin = getSupabaseAdmin();
    const supabaseConfigured = Boolean(supabaseAdmin);
    return {
      schemaVersion: CHROMA_SCHEMA_VERSION,
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      collectionDimensions,
      deploymentMode: externalHttpVerified
        ? 'http_client_verified_with_embedded_crud'
        : externalHttpConfigured
        ? 'http_client_configured_unverified'
        : 'embedded_persistent_client',
      externalHttpConfigured,
      externalChromaUrlConfigured: externalHttpConfigured,
      externalHttpVerified,
      remoteConnectionVerified: externalHttpVerified,
      externalHttpReachable: externalHttpVerified,
      externalHttpLastCheckedAt: this.externalHttpLastCheckedAt,
      externalHttpError: this.externalHttpError,
      externalChromaWarning: externalHttpConfigured
        ? externalHttpVerified
          ? 'CHROMA_SERVER_URL heartbeat is reachable, but active vector CRUD/queries execute against the local embedded JSON store (.chroma-vector-store.json), not a remote Chroma HTTP collection client.'
          : `CHROMA_SERVER_URL is configured (${externalChromaUrl}) but unreachable/unverified; vectors are persisting and querying in local embedded JSON store (.chroma-vector-store.json).`
        : null,
      storageEngineKind:
        supabaseConfigured && !supabaseTelemetryState.lastError
          ? 'supabase_postgres_vector_memories'
          : 'embedded_json_persistent_store',
      supabaseConfigured,
      supabaseVectorMemoriesEnabled: supabaseConfigured,
      supabaseReadVerified: Boolean(supabaseConfigured && supabaseTelemetryState.readVerified && !supabaseTelemetryState.lastError),
      supabaseWriteVerified: Boolean(supabaseConfigured && supabaseTelemetryState.writeVerified && !supabaseTelemetryState.lastError),
      supabaseLastSuccessAt: supabaseTelemetryState.lastWriteAt || supabaseTelemetryState.lastReadAt,
      supabaseLastError: supabaseTelemetryState.lastError,
      supabaseLastErrorAt: supabaseTelemetryState.lastErrorAt,
      supabaseFailureCount: supabaseTelemetryState.failureCount,
      storagePath: this.activePath,
      localFilePersistenceVerified: isLocalFilePresent,
      persistenceVerified: Boolean(
        externalHttpVerified ||
          (isUsingCustomPersistPath && isLocalFilePresent) ||
          (supabaseConfigured && supabaseTelemetryState.writeVerified && !supabaseTelemetryState.lastError)
      ),
      persistenceType: externalHttpVerified
        ? 'remote_chroma_http'
        : supabaseConfigured && !supabaseTelemetryState.lastError
        ? 'remote_supabase_postgres'
        : supabaseConfigured && supabaseTelemetryState.lastError
        ? 'local_fallback_degraded'
        : isUsingCustomPersistPath
        ? 'mounted_persistent_volume'
        : 'local_workspace_file',
      lastPersistedAt: this.lastPersistedAt,
      totalWrites: this.totalWrites,
      dimensionMismatchesFixed: this.dimensionMismatchesFixed,
      dimensionMismatchesActive,
      lastWriteError: this.lastWriteError || supabaseTelemetryState.lastError,
      volumeStrategy: isUsingCustomPersistPath
        ? 'Mounted CHROMA_PERSIST_PATH persistent volume'
        : 'Local workspace file store (.chroma-vector-store.json + .bak); survives server process restarts. Mount a persistent volume and set CHROMA_PERSIST_PATH or CHROMA_SERVER_URL for immutable container redeployments.',
    };
  }

  private buildSnapshotEnvelope(): ChromaBackupSnapshot {
    const collections: Record<string, ChromaVectorDocument<Record<string, unknown>>[]> = {};
    const collectionMeta: ChromaBackupSnapshot['collectionMeta'] = {};
    this.collections.forEach((col, name) => {
      collections[name] = col.getAll().map((d) => ({
        ...d,
        embedding: Array.isArray(d.embedding) ? [...d.embedding] : d.embedding,
        metadata: d.metadata && typeof d.metadata === 'object' ? { ...d.metadata } : {},
      }));
      collectionMeta[name] = { ...col.getMeta() };
    });
    const totalVectors = this.countTotalVectors();
    const checksum = computeSnapshotChecksum({
      schemaVersion: CHROMA_SCHEMA_VERSION,
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      totalVectors,
      collectionMeta,
      collections,
    });
    return {
      schemaVersion: CHROMA_SCHEMA_VERSION,
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      exportedAt: new Date().toISOString(),
      totalVectors,
      checksum,
      collectionMeta,
      collections,
    };
  }

  public exportBackup(): ChromaBackupSnapshot {
    return this.buildSnapshotEnvelope();
  }

  public writeSafetyBackupFile(label = 'pre-migration'): string | null {
    try {
      const targetPrimary = this.customStorePath || PRIMARY_STORE_PATH;
      const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'safety';
      const safetyPath = `${targetPrimary}.${safeLabel}.bak`;
      const check = resolveContainedPath(safetyPath, getAllowedStoreRoots());
      if (!check.safe || !check.resolvedPath) return null;
      const envelope = this.buildSnapshotEnvelope();
      this.atomicWriteFileSync(check.resolvedPath, JSON.stringify(envelope), false);
      return check.resolvedPath;
    } catch {
      return null;
    }
  }

  public restoreBackup(
    snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, unknown[]> },
    mode: 'merge' | 'replace' = 'merge'
  ): {
    restoredCollections: string[];
    restoredVectors: number;
    repairsPerformed: number;
    checksumVerified: boolean;
    safetyBackupPath: string | null;
  } {
    const validation = verifyBackupSnapshot(snapshot);
    if (!validation.valid) {
      throw new Error(validation.reason || 'Invalid ChromaDB backup snapshot format');
    }

    const rawCollections = (
      snapshot?.collections && typeof snapshot.collections === 'object'
        ? snapshot.collections
        : snapshot
    ) as Record<string, unknown>;
    // Always preserve an atomic pre-restore rollback snapshot & disk safety backup before mutating live collections
    const rollbackSnapshot = this.buildSnapshotEnvelope();
    const safetyBackupPath = mode === 'replace' ? this.writeSafetyBackupFile('pre-restore') : null;

    const restoredCollections: string[] = [];
    let restoredVectors = 0;
    let repairsPerformed = 0;

    try {
      if (mode === 'replace') {
        const incomingColNames = new Set(
          Object.entries(rawCollections)
            .filter(
              ([k, v]) =>
                Array.isArray(v) &&
                k !== 'schemaVersion' &&
                k !== 'vectorDimensions' &&
                k !== 'exportedAt' &&
                k !== 'totalVectors' &&
                k !== 'collectionMeta' &&
                k !== 'checksum'
            )
            .map(([k]) => k)
        );
        for (const [existingName, existingCol] of Array.from(this.collections.entries())) {
          if (!incomingColNames.has(existingName)) {
            if (existingName.startsWith('docs_') || existingName.startsWith('memories_neural_')) {
              this.collections.delete(existingName);
            } else {
              existingCol.clear();
            }
          }
        }
      }

      for (const [colName, docs] of Object.entries(rawCollections)) {
        if (!Array.isArray(docs)) continue;
        if (
          colName === 'schemaVersion' ||
          colName === 'vectorDimensions' ||
          colName === 'exportedAt' ||
          colName === 'totalVectors' ||
          colName === 'collectionMeta' ||
          colName === 'checksum'
        ) {
          continue;
        }

        const colMeta = snapshot?.collectionMeta?.[colName];
        const col = colMeta ? this.getOrCreateCollection(colName, colMeta) : this.getOrCreateCollection(colName);
        if (mode === 'replace') {
          col.clear();
        }

        const targetDim = colMeta?.expectedDimensions ?? col.expectedDimensions ?? CHROMA_VECTOR_DIMENSIONS;
        for (const rawDoc of docs) {
          if (!rawDoc || typeof rawDoc.id !== 'string') continue;
          const hasValid =
            isFiniteVector(rawDoc.embedding) &&
            (targetDim === null || rawDoc.embedding.length === targetDim);

          if (!hasValid && Array.isArray(rawDoc.embedding) && rawDoc.embedding.length > 0) {
            repairsPerformed++;
            this.dimensionMismatchesFixed++;
          }

          if (!hasValid && !col.allowLocalFallback) {
            // Preserve mismatched dense vector document safely in quarantined state without dropping data
            col._hydrate([...col.getAll().filter((x) => x.id !== rawDoc.id), rawDoc]);
          } else {
            col.upsert({
              id: rawDoc.id,
              text: String(rawDoc.text || ''),
              metadata: rawDoc.metadata || {},
              embedding: hasValid ? rawDoc.embedding : undefined,
              embeddingModel: rawDoc.embeddingModel || col.embedderModel,
              embeddingVersion: rawDoc.embeddingVersion || col.embedderVersion,
            });
          }
          restoredVectors++;
        }
        restoredCollections.push(colName);
      }

      this.flushSync();
      return {
        restoredCollections,
        restoredVectors,
        repairsPerformed,
        checksumVerified: validation.checksumVerified,
        safetyBackupPath,
      };
    } catch (err) {
      // Automatic full rollback on restore failure (recreate deleted collections & drop spurious new ones)
      const rollbackColNames = new Set(Object.keys(rollbackSnapshot.collections));
      for (const curName of Array.from(this.collections.keys())) {
        if (!rollbackColNames.has(curName)) {
          this.collections.delete(curName);
        }
      }
      for (const [name, origDocs] of Object.entries(rollbackSnapshot.collections)) {
        const meta = rollbackSnapshot.collectionMeta?.[name];
        const col = this.getOrCreateCollection(name, meta);
        col._hydrate(origDocs);
      }
      throw err;
    }
  }

  public getStoreFilePayload(kind: 'primary' | 'backup' = 'primary'): {
    filename: string;
    path: string;
    content: string;
  } {
    this.flushSync();
    const primaryPath = this.activePath || this.customStorePath || PRIMARY_STORE_PATH;
    const backupPath = `${primaryPath}.bak`;
    const targetPath = kind === 'backup' ? backupPath : primaryPath;
    const containedCheck = resolveContainedPath(targetPath, getAllowedStoreRoots());
    if (!containedCheck.safe || !containedCheck.resolvedPath) {
      throw new Error(containedCheck.reason || 'Blocked unsafe ChromaDB export path.');
    }
    const safeTargetPath = containedCheck.resolvedPath;
    const filename =
      kind === 'backup' ? 'mitra-chroma-vector-store.bak.json' : 'mitra-chroma-vector-store.json';

    try {
      if (fs.existsSync(safeTargetPath)) {
        const raw = fs.readFileSync(safeTargetPath, 'utf8');
        JSON.parse(raw);
        return { filename, path: safeTargetPath, content: raw };
      }
    } catch {
      // Fall through to self-heal from live in-memory store
    }

    const fallbackSerialized = JSON.stringify(this.exportBackup(), null, 2);
    try {
      this.atomicWriteFileSync(safeTargetPath, fallbackSerialized);
    } catch {
      // Best-effort disk heal
    }
    return { filename, path: safeTargetPath, content: fallbackSerialized };
  }

  public flushSync(): void {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    this.dirty = true;
    this.saveToDiskSync();
  }

  public async flushAsync(): Promise<void> {
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    this.dirty = true;
    this.writeQueue = this.writeQueue.then(() => this.saveToDiskAsync(), () => this.saveToDiskAsync());
    await this.writeQueue;
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }
    this.saveTimeout = setTimeout(() => {
      this.writeQueue = this.writeQueue.then(
        () => this.saveToDiskAsync(),
        () => this.saveToDiskAsync()
      );
    }, 80);
  }

  private atomicWriteFileSync(targetPath: string, payload: string, createBackup = true): boolean {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const seq = ++this.writeSeq;
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${seq}`;
    const bakPath = `${targetPath}.bak`;

    try {
      const fd = fs.openSync(tmpPath, 'w', 0o600);
      try {
        fs.writeFileSync(fd, payload, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (createBackup && fs.existsSync(targetPath)) {
        try {
          fs.copyFileSync(targetPath, bakPath);
        } catch {
          // backup copy best-effort
        }
      }
      fs.renameSync(tmpPath, targetPath);
      if (createBackup && !fs.existsSync(bakPath)) {
        try {
          fs.copyFileSync(targetPath, bakPath);
        } catch {
          // initial backup seed best-effort
        }
      }
      return true;
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  private async atomicWriteFileAsync(targetPath: string, payload: string): Promise<boolean> {
    const dir = path.dirname(targetPath);
    await fs.promises.mkdir(dir, { recursive: true });
    const seq = ++this.writeSeq;
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${seq}`;
    const bakPath = `${targetPath}.bak`;

    try {
      const fh = await fs.promises.open(tmpPath, 'w', 0o600);
      try {
        await fh.writeFile(payload, 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      if (fs.existsSync(targetPath)) {
        await fs.promises.copyFile(targetPath, bakPath).catch(() => {});
      }
      await fs.promises.rename(tmpPath, targetPath);
      if (!fs.existsSync(bakPath)) {
        await fs.promises.copyFile(targetPath, bakPath).catch(() => {});
      }
      return true;
    } finally {
      if (fs.existsSync(tmpPath)) {
        await fs.promises.unlink(tmpPath).catch(() => {});
      }
    }
  }

  private saveToDiskSync(): void {
    if (this.isWriting) {
      this.dirty = true;
      return;
    }

    this.isWriting = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        const envelope = this.buildSnapshotEnvelope();
        const serialized = JSON.stringify(envelope);

        const targetPrimary = this.customStorePath || PRIMARY_STORE_PATH;
        try {
          this.atomicWriteFileSync(targetPrimary, serialized);
          this.activePath = targetPrimary;
          this.lastPersistedAt = envelope.exportedAt;
          this.totalWrites += 1;
          this.lastWriteError = null;
        } catch (primaryErr: unknown) {
          const primaryMsg = primaryErr instanceof Error ? primaryErr.message : 'Disk persistence failed';
          if (this.customStorePath) {
            this.lastWriteError = primaryMsg;
          } else {
            try {
              this.atomicWriteFileSync(FALLBACK_STORE_PATH, serialized);
              this.activePath = FALLBACK_STORE_PATH;
              this.lastPersistedAt = envelope.exportedAt;
              this.totalWrites += 1;
              this.lastWriteError = null;
            } catch (fallbackErr: unknown) {
              this.lastWriteError =
                fallbackErr instanceof Error ? fallbackErr.message : primaryMsg;
            }
          }
        }
      }
    } finally {
      this.isWriting = false;
    }
  }

  private async saveToDiskAsync(): Promise<void> {
    if (this.isWriting) {
      this.dirty = true;
      return;
    }

    this.isWriting = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        const envelope = this.buildSnapshotEnvelope();
        const serialized = JSON.stringify(envelope);

        const targetPrimary = this.customStorePath || PRIMARY_STORE_PATH;
        try {
          await this.atomicWriteFileAsync(targetPrimary, serialized);
          this.activePath = targetPrimary;
          this.lastPersistedAt = envelope.exportedAt;
          this.totalWrites += 1;
          this.lastWriteError = null;
        } catch (primaryErr: unknown) {
          const primaryMsg = primaryErr instanceof Error ? primaryErr.message : 'Disk persistence failed';
          if (this.customStorePath) {
            this.lastWriteError = primaryMsg;
          } else {
            try {
              await this.atomicWriteFileAsync(FALLBACK_STORE_PATH, serialized);
              this.activePath = FALLBACK_STORE_PATH;
              this.lastPersistedAt = envelope.exportedAt;
              this.totalWrites += 1;
              this.lastWriteError = null;
            } catch (fallbackErr: unknown) {
              this.lastWriteError =
                fallbackErr instanceof Error ? fallbackErr.message : primaryMsg;
            }
          }
        }
      }
    } finally {
      this.isWriting = false;
    }
  }

  private loadFromDisk(): void {
    const pathsToTry = this.customStorePath
      ? [this.customStorePath, `${this.customStorePath}.bak`, `${this.customStorePath}.pre-migration.bak`]
      : [
          PRIMARY_STORE_PATH,
          `${PRIMARY_STORE_PATH}.bak`,
          `${PRIMARY_STORE_PATH}.pre-migration.bak`,
          FALLBACK_STORE_PATH,
          `${FALLBACK_STORE_PATH}.bak`,
        ];

    for (const storePath of pathsToTry) {
      try {
        if (!fs.existsSync(storePath)) continue;
        const raw = fs.readFileSync(storePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') continue;

        const check = verifyBackupSnapshot(parsed);
        if (!check.valid) continue;

        const collectionMap =
          parsed.collections && typeof parsed.collections === 'object' && !Array.isArray(parsed.collections)
            ? parsed.collections
            : parsed;
        const metaMap =
          parsed.collectionMeta && typeof parsed.collectionMeta === 'object' ? parsed.collectionMeta : {};

        let loadedAny = false;
        for (const [name, docs] of Object.entries(collectionMap)) {
          if (Array.isArray(docs)) {
            const colMeta = metaMap[name];
            const col = this.getOrCreateCollection(name, colMeta);
            const repairs = col._hydrate(docs);
            this.dimensionMismatchesFixed += repairs;
            loadedAny = true;
          }
        }

        if (loadedAny || parsed.schemaVersion >= 2) {
          this.activePath = storePath.replace(/(?:\.pre-migration)?\.bak$/, '');
          this.lastPersistedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;
          return;
        }
      } catch {
        // Try backup / next candidate path automatically
      }
    }
  }

  public async persistVectorMemoryAsync<M = Record<string, unknown>>(
    doc: ChromaVectorDocument<M>,
    collectionName = 'memories'
  ): Promise<boolean> {
    const uid = extractDocumentUid(doc.metadata);
    if (!uid || isDisallowedUserKey(uid)) {
      throw new Error('Valid authenticated Firebase UID required to persist vector memory');
    }
    const col = this.getOrCreateCollection<M>(collectionName);
    await col.upsertAsync({
      id: doc.id,
      text: doc.text,
      metadata: doc.metadata,
      embedding: doc.embedding,
      embeddingModel: doc.embeddingModel,
      embeddingVersion: doc.embeddingVersion,
    });
    return true;
  }

  public async upsertDurable<M = Record<string, unknown>>(
    item: {
      id: string;
      text: string;
      metadata?: M;
      embedding?: number[];
      embeddingModel?: string;
      embeddingVersion?: string;
    },
    collectionName = 'memories'
  ): Promise<DurableUpsertResult<M>> {
    const col = this.getOrCreateCollection<M>(collectionName);
    return await col.upsertDurable(item);
  }

  public async queryVectorMemoriesAsync<M = Record<string, unknown>>(options: {
    uid: string;
    queryText?: string;
    queryEmbedding?: number[];
    nResults?: number;
    offset?: number;
    collectionName?: string;
    sessionId?: string;
    where?: (doc: ChromaVectorDocument<M>) => boolean;
  }): Promise<ChromaQueryResult<M>[]> {
    const { uid, collectionName = 'memories', ...rest } = options;
    if (isDisallowedUserKey(uid)) return [];
    const col = this.getOrCreateCollection<M>(collectionName);
    return await col.queryAsync({
      userId: uid,
      ...rest,
    });
  }

  public async getVectorMemoriesByUserAsync<M = Record<string, unknown>>(
    uid: string,
    collectionName = 'memories'
  ): Promise<ChromaVectorDocument<M>[]> {
    if (isDisallowedUserKey(uid)) return [];
    const col = this.getOrCreateCollection<M>(collectionName);
    return await col.getByUserAsync(uid);
  }

  public async deleteVectorMemoryAsync(
    uid: string,
    id: string,
    collectionName = 'memories'
  ): Promise<boolean> {
    if (isDisallowedUserKey(uid)) return false;
    const col = this.getOrCreateCollection(collectionName);
    return await col.deleteAsync(id, uid);
  }

  public async deleteVectorMemoriesByUserAsync(
    uid: string,
    collectionName = 'memories'
  ): Promise<number> {
    if (isDisallowedUserKey(uid)) return 0;
    const col = this.getOrCreateCollection(collectionName);
    return await col.deleteByUserAsync(uid);
  }

  public async hydrateFromSupabase(): Promise<{ loaded: number; collections: number }> {
    const client = getSupabaseAdmin();
    if (!client) {
      return { loaded: 0, collections: 0 };
    }

    const BATCH_SIZE = 1000;
    let from = 0;
    let loaded = 0;
    const collectionsTouched = new Set<string>();

    while (true) {
      const query = client.from('vector_memories').select('*');
      let data: unknown = null;
      let error: { message: string } | null = null;
      try {
        const res = (await Promise.race([
          query,
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Supabase hydration statement timeout (8000ms)')), 8000)),
        ])) as { data?: unknown; error?: { message: string } | null };
        data = res?.data;
        error = res?.error ?? null;
      } catch (err: unknown) {
        error = { message: err instanceof Error ? err.message : 'Query timed out or failed' };
      }

      if (error) {
        recordSupabaseFailure('hydrate', error.message);
        console.warn('[ChromaDB Supabase] Startup hydration query skipped/timed out gracefully:', error.message);
        break;
      }
      recordSupabaseSuccess('hydrate');
      if (!Array.isArray(data) || data.length === 0) {
        break;
      }

      const grouped = new Map<string, unknown[]>();
      for (const row of data) {
        const colNameRaw =
          row && typeof row === 'object' && 'collection_name' in row
            ? (row as { collection_name?: unknown }).collection_name
            : undefined;
        const colName =
          typeof colNameRaw === 'string' && colNameRaw.trim()
            ? colNameRaw.trim()
            : 'memories';
        let bucket = grouped.get(colName);
        if (!bucket) {
          bucket = [];
          grouped.set(colName, bucket);
        }
        bucket.push(row);
      }

      for (const [colName, rows] of grouped.entries()) {
        const col = this.getOrCreateCollection(colName);
        for (const row of rows) {
          const doc = mapSupabaseRowToDocument(row, col);
          if (doc && col._mergeHydratedDocument(doc)) {
            loaded += 1;
            collectionsTouched.add(colName);
          }
        }
      }

      if (data.length < BATCH_SIZE) {
        break;
      }
      from += data.length;
    }

    if (loaded > 0) {
      this.scheduleSave();
    }

    return { loaded, collections: collectionsTouched.size };
  }
}

declare global {
  var _mitraChromaClient: ChromaClient | undefined;
}

export function getChromaClient(): ChromaClient {
  if (!global._mitraChromaClient) {
    global._mitraChromaClient = new ChromaClient();
  }
  return global._mitraChromaClient;
}

export const chromaDb = getChromaClient();

export async function persistVectorMemory<M = Record<string, unknown>>(
  doc: ChromaVectorDocument<M>,
  collectionName = 'memories'
): Promise<boolean> {
  return await chromaDb.persistVectorMemoryAsync(doc, collectionName);
}

export async function queryVectorMemories<M = Record<string, unknown>>(options: {
  uid: string;
  queryText?: string;
  queryEmbedding?: number[];
  nResults?: number;
  offset?: number;
  collectionName?: string;
  sessionId?: string;
  where?: (doc: ChromaVectorDocument<M>) => boolean;
}): Promise<ChromaQueryResult<M>[]> {
  return await chromaDb.queryVectorMemoriesAsync(options);
}

export async function getVectorMemoriesByUser<M = Record<string, unknown>>(
  uid: string,
  collectionName = 'memories'
): Promise<ChromaVectorDocument<M>[]> {
  return await chromaDb.getVectorMemoriesByUserAsync(uid, collectionName);
}

export async function deleteVectorMemory(
  uid: string,
  id: string,
  collectionName = 'memories'
): Promise<boolean> {
  return await chromaDb.deleteVectorMemoryAsync(uid, id, collectionName);
}

export async function deleteVectorMemoriesByUser(
  uid: string,
  collectionName = 'memories'
): Promise<number> {
  return await chromaDb.deleteVectorMemoriesByUserAsync(uid, collectionName);
}

export async function upsertDurable<M = Record<string, unknown>>(
  item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
    embeddingModel?: string;
    embeddingVersion?: string;
  },
  collectionName = 'memories'
): Promise<DurableUpsertResult<M>> {
  return await chromaDb.upsertDurable<M>(item, collectionName);
}

/**
 * Reciprocal Rank Fusion (RRF) combiner for Hybrid RAG (Section 10).
 * Fuses dense vector ranking and BM25/keyword ranking with standard smoothing constant k=60.
 */
export function computeReciprocalRankFusion<T extends { id: string }>(
  vectorRanked: T[],
  lexicalRanked: T[],
  k = 60
): Array<{ item: T; rrfScore: number; vectorRank: number | null; lexicalRank: number | null }> {
  const safeK = Number.isFinite(k) && k > 0 ? k : 60;
  const map = new Map<string, { item: T; rrfScore: number; vectorRank: number | null; lexicalRank: number | null }>();

  vectorRanked.forEach((item, idx) => {
    const rank = idx + 1;
    const score = 1 / (safeK + rank);
    const existing = map.get(item.id);
    if (existing) {
      existing.rrfScore += score;
      existing.vectorRank = rank;
    } else {
      map.set(item.id, { item, rrfScore: score, vectorRank: rank, lexicalRank: null });
    }
  });

  lexicalRanked.forEach((item, idx) => {
    const rank = idx + 1;
    const score = 1 / (safeK + rank);
    const existing = map.get(item.id);
    if (existing) {
      existing.rrfScore += score;
      existing.lexicalRank = rank;
    } else {
      map.set(item.id, { item, rrfScore: score, vectorRank: null, lexicalRank: rank });
    }
  });

  return Array.from(map.values()).sort((a, b) => b.rrfScore - a.rrfScore);
}

/**
 * Deduplicates near-identical retrieved chunks by normalized SHA-256 content hash
 * before injecting context into LLM prompts (Section 10).
 */
export function deduplicateByContentHash<T extends { text: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const normalized = String(item?.text || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized) continue;
    const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
    if (seen.has(hash)) continue;
    seen.add(hash);
    unique.push(item);
  }
  return unique;
}

