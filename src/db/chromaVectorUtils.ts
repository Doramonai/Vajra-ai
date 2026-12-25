/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure vector math, tokenization, snapshot checksum/verification, RRF, and deduplication
 * utilities extracted from ChromaVectorStore v3.
 */

import crypto from 'node:crypto';
import {
  CHROMA_SCHEMA_VERSION,
  CHROMA_VECTOR_DIMENSIONS,
  type ChromaBackupSnapshot,
  type ChromaVectorDocument,
} from './chromaVectorTypes.ts';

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
    vector.fill((vector.at(idx) ?? 0) + weight, idx, idx + 1);
  }

  // 2. Word bigram hashing for phrase-level lexical matching
  for (let i = 0; i < tokens.length - 1; i++) {
    const bigram = `${tokens.at(i) ?? ''}_${tokens.at(i + 1) ?? ''}`;
    let hash = 0x811c9dc5;
    for (let j = 0; j < bigram.length; j++) {
      hash ^= bigram.charCodeAt(j);
      hash = Math.imul(hash, 0x01000193);
    }
    const idx = Math.abs(hash) % dimensions;
    vector.fill((vector.at(idx) ?? 0) + 1.35, idx, idx + 1);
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
      vector.fill((vector.at(idx) ?? 0) + 0.35, idx, idx + 1);
    }
  }

  // 4. L2 Normalization so dot product == cosine similarity
  let norm = 0;
  for (const val of vector) {
    norm += val * val;
  }
  norm = Math.sqrt(norm);

  if (norm > 0) {
    return Array.from(vector, (v) => v / norm);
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
    const rawA = a.at(i) ?? 0;
    const rawB = b.at(i) ?? 0;
    const av = Number.isFinite(rawA) ? rawA : 0;
    const bv = Number.isFinite(rawB) ? rawB : 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA <= 0 || normB <= 0) return 0;
  const cos = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, cos));
}

export function isFiniteVector(emb: unknown): emb is number[] {
  return (
    Array.isArray(emb) &&
    emb.length > 0 &&
    emb.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

export function isValidVector(emb: unknown, expectedDims: number | null = CHROMA_VECTOR_DIMENSIONS): emb is number[] {
  if (!isFiniteVector(emb)) return false;
  if (expectedDims === null) return emb.length > 0;
  return emb.length === expectedDims;
}

export function lexicalOverlapBoost(queryText: string, docText: string): number {
  const qTokens = Array.from(new Set(tokenizeText(queryText)));
  if (qTokens.length === 0 || !docText) return 0;
  const docLower = docText.toLowerCase();
  const docTokens = tokenizeText(docLower);
  const docLenNorm = docTokens.length > 0 ? Math.max(0.6, Math.min(1.4, 120 / (docTokens.length + 60))) : 1;

  let weightedHits = 0;
  let maxWeight = 0;
  for (const qt of qTokens) {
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

export function canonicalJsonValue(val: unknown): string {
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
  const colsMap = new Map(Object.entries(payload.collections || {}));
  const sortedColNames = Array.from(colsMap.keys()).sort();
  for (const colName of sortedColNames) {
    hash.update('|C:');
    hash.update(colName);
    const docs = colsMap.get(colName) || [];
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
  const colsMap = new Map(Object.entries(payload.collections || {}));
  const sortedColNames = Array.from(colsMap.keys()).sort();
  for (const colName of sortedColNames) {
    hash.update('|C:');
    hash.update(colName);
    const docs = colsMap.get(colName) || [];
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
        const mid = emb.at(Math.floor(emb.length / 2));
        const last = emb.at(emb.length - 1);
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
  const normalizedEntries: Array<[string, ChromaVectorDocument<Record<string, unknown>>[]]> = [];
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
      if (!d || typeof d !== 'object' || typeof (d as Record<string, unknown>).id !== 'string' || !String((d as Record<string, unknown>).id).trim()) {
        return { valid: false, reason: `Invalid document entry in collection "${colName}"`, checksumVerified: false };
      }
      const emb = (d as Record<string, unknown>).embedding;
      if (emb !== undefined && !Array.isArray(emb)) {
        return { valid: false, reason: `Invalid embedding array for doc "${String((d as Record<string, unknown>).id)}" in "${colName}"`, checksumVerified: false };
      }
      docCount++;
    }
    normalizedEntries.push([colName, docs as ChromaVectorDocument<Record<string, unknown>>[]]);
  }
  const normalizedCols = Object.fromEntries(normalizedEntries);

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
 * Reciprocal Rank Fusion (RRF) combiner for Hybrid RAG.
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
 * before injecting context into LLM prompts.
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
