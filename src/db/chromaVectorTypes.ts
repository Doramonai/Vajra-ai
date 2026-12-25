/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared types, constants, provenance classification, and UID guards for ChromaVectorStore v3.
 */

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
  const lower = rawModel.toLowerCase();
  const vIdx = lower.lastIndexOf('-v');
  const eIdx = lower.lastIndexOf('embed-');
  let suffix = '';
  if (eIdx !== -1 && eIdx > vIdx) {
    suffix = rawModel.slice(eIdx + 6);
  } else if (vIdx !== -1) {
    suffix = rawModel.slice(vIdx + 2);
  }
  const hasValidVer = /^\d+$/.test(suffix) || /^\d+\.\d+$/.test(suffix) || /^\d+[a-z]$/i.test(suffix);
  return {
    embeddingModel: rawModel,
    embeddingVersion: hasValidVer ? `v${suffix}` : 'v1',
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
  similarity: number;
  vectorSimilarity: number;
  distance: number;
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

export function isDisallowedUserKey(uid?: unknown): boolean {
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
