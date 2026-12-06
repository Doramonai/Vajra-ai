/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Embedded Chroma-Compatible Persistent Vector Database (ChromaVectorStore v2)
 * Features:
 * - Atomic temp-file + rename disk persistence (.chroma-vector-store.json + .bak recovery)
 * - Write-coalescing concurrency lock to prevent mid-write corruption
 * - 128-dim L2-normalized hybrid semantic embeddings (English, Hinglish, Hindi Devanagari)
 * - Automatic embedding dimension mismatch detection & safe re-embedding
 * - Full CRUD (add, upsert, update, delete, query) + JSON Backup & Validated Restore
 * - Zero external SQL server dependencies
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveContainedPath } from '../lib/securityShield.ts';

const ALLOWED_STORE_ROOTS = [process.cwd(), '/tmp', os.tmpdir()];

function resolveSafePrimaryStorePath(): string {
  const defaultPath = path.join(process.cwd(), '.chroma-vector-store.json');
  const raw = (process.env.CHROMA_PERSIST_PATH || '').trim();
  if (!raw) return defaultPath;
  const check = resolveContainedPath(raw, ALLOWED_STORE_ROOTS);
  if (check.safe && check.resolvedPath) {
    return check.resolvedPath;
  }
  return defaultPath;
}

const PRIMARY_STORE_PATH = resolveSafePrimaryStorePath();
const FALLBACK_STORE_PATH = '/tmp/mitra-chroma-vector-store.json';
export const CHROMA_VECTOR_DIMENSIONS = 128;
export const CHROMA_SCHEMA_VERSION = 2;

export interface ChromaVectorDocument<M = Record<string, any>> {
  id: string;
  text: string;
  embedding: number[];
  metadata: M;
  createdAt: string;
  updatedAt: string;
}

export interface ChromaQueryResult<M = Record<string, any>> {
  document: ChromaVectorDocument<M>;
  similarity: number; // 0.0 to 1.0 (hybrid cosine + lexical + recency relevance)
  vectorSimilarity: number; // pure cosine similarity
  distance: number; // 1.0 - similarity
}

export interface ChromaBackupSnapshot {
  schemaVersion: number;
  vectorDimensions: number;
  exportedAt: string;
  totalVectors: number;
  collectionMeta?: Record<string, { expectedDimensions: number | null; embedderModel: string; allowLocalFallback: boolean }>;
  collections: Record<string, ChromaVectorDocument<any>[]>;
}

export interface ChromaCollectionOptions {
  expectedDimensions?: number | null;
  embedderModel?: string;
  allowLocalFallback?: boolean;
}

function tokenizeText(text: string): string[] {
  if (!text || typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s\u0900-\u097F]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Deterministic semantic dense vector embedding generator.
 * Produces an L2-normalized 128-dimensional dense vector from unigrams, bigrams,
 * and character trigrams (supporting English, Hinglish, and Devanagari Hindi).
 */
export function generateEmbedding(text: string, dimensions: number = CHROMA_VECTOR_DIMENSIONS): number[] {
  const vector = new Float32Array(dimensions);
  if (!text || typeof text !== 'string') {
    return Array.from(vector);
  }

  const clean = text.toLowerCase().trim();
  const tokens = tokenizeText(clean);

  // 1. Word unigram hashing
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

  // 2. Word bigram hashing for phrase-level RAG accuracy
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
 * Calculates Cosine Similarity between two normalized vectors safely.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    const av = Number.isFinite(a[i]) ? a[i] : 0;
    const bv = Number.isFinite(b[i]) ? b[i] : 0;
    dot += av * bv;
  }
  return Math.max(0, Math.min(1, dot));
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
  const qTokens = tokenizeText(queryText);
  if (qTokens.length === 0 || !docText) return 0;
  const docLower = docText.toLowerCase();
  let hits = 0;
  for (const qt of qTokens) {
    if (docLower.includes(qt)) hits += 1;
  }
  return Math.min(1, hits / qTokens.length);
}

/**
 * Chroma-compatible Vector Collection with Strict Vector Dimension Safety
 */
export class ChromaCollection<M = Record<string, any>> {
  public name: string;
  public expectedDimensions: number | null;
  public embedderModel: string;
  public allowLocalFallback: boolean;
  private documents: Map<string, ChromaVectorDocument<M>> = new Map();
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
    const isDenseExternalCol = name.startsWith('docs_');
    this.allowLocalFallback = options?.allowLocalFallback ?? !isDenseExternalCol;
    this.expectedDimensions =
      options?.expectedDimensions !== undefined
        ? options.expectedDimensions
        : isDenseExternalCol
          ? null
          : CHROMA_VECTOR_DIMENSIONS;
    this.embedderModel =
      options?.embedderModel || (isDenseExternalCol ? 'external-dense' : 'chroma-hybrid-128d-v2');
  }

  public getMeta(): { expectedDimensions: number | null; embedderModel: string; allowLocalFallback: boolean } {
    return {
      expectedDimensions: this.expectedDimensions,
      embedderModel: this.embedderModel,
      allowLocalFallback: this.allowLocalFallback,
    };
  }

  private resolveEmbeddingForWrite(itemEmbedding: unknown, text: string): number[] {
    if (isFiniteVector(itemEmbedding)) {
      if (this.expectedDimensions === null) {
        this.expectedDimensions = itemEmbedding.length;
        return itemEmbedding;
      }
      if (itemEmbedding.length === this.expectedDimensions) {
        return itemEmbedding;
      }
      this.onDimensionRepair?.();
      if (!this.allowLocalFallback) {
        throw new Error(
          `ChromaDB Dimension Guard: Collection "${this.name}" (${this.embedderModel}) locks at ${this.expectedDimensions}-dim; cannot mix ${itemEmbedding.length}-dim vector.`
        );
      }
      const targetDims = this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS;
      return generateEmbedding(text, targetDims);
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
    return generateEmbedding(text, targetDims);
  }

  public add(items: Array<{
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
  }>): void {
    const now = new Date().toISOString();
    for (const item of items) {
      const emb = this.resolveEmbeddingForWrite(item.embedding, item.text);
      this.documents.set(item.id, {
        id: item.id,
        text: item.text,
        embedding: emb,
        metadata: (item.metadata || {}) as M,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.onMutate?.();
  }

  public upsert(item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
  }): ChromaVectorDocument<M> {
    const existing = this.documents.get(item.id);
    const now = new Date().toISOString();
    const emb = this.resolveEmbeddingForWrite(item.embedding, item.text);

    const doc: ChromaVectorDocument<M> = {
      id: item.id,
      text: item.text,
      embedding: emb,
      metadata: {
        ...(existing?.metadata || {}),
        ...(item.metadata || {}),
      } as M,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    this.documents.set(item.id, doc);
    this.onMutate?.();
    return doc;
  }

  public update(id: string, patch: { text?: string; metadata?: Partial<M>; embedding?: number[] }): ChromaVectorDocument<M> | null {
    const existing = this.documents.get(id);
    if (!existing) return null;
    const nextText = typeof patch.text === 'string' ? patch.text : existing.text;
    let nextEmb = existing.embedding;
    if (patch.embedding) {
      nextEmb = this.resolveEmbeddingForWrite(patch.embedding, nextText);
    } else if (typeof patch.text === 'string' && this.allowLocalFallback) {
      nextEmb = generateEmbedding(nextText, this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS);
    }
    const updated: ChromaVectorDocument<M> = {
      ...existing,
      text: nextText,
      embedding: nextEmb,
      metadata: {
        ...existing.metadata,
        ...(patch.metadata || {}),
      } as M,
      updatedAt: new Date().toISOString(),
    };
    this.documents.set(id, updated);
    this.onMutate?.();
    return updated;
  }

  public query(options: {
    queryText?: string;
    queryEmbedding?: number[];
    nResults?: number;
    where?: (doc: ChromaVectorDocument<M>) => boolean;
  }): ChromaQueryResult<M>[] {
    const nResults = options.nResults || 10;
    let queryEmb: number[] | null = null;
    if (isFiniteVector(options.queryEmbedding)) {
      if (this.expectedDimensions !== null && options.queryEmbedding.length !== this.expectedDimensions) {
        console.warn(
          `[ChromaDB Dimension Guard] Query vector (${options.queryEmbedding.length}-dim) does not match collection "${this.name}" (${this.expectedDimensions}-dim, ${this.embedderModel}); skipping incompatible vector dot product.`
        );
        this.onDimensionRepair?.();
      } else {
        queryEmb = options.queryEmbedding;
      }
    } else if (options.queryText && this.allowLocalFallback) {
      if ((options.queryEmbedding as number[] | undefined)?.length) {
        this.onDimensionRepair?.();
      }
      queryEmb = generateEmbedding(options.queryText, this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS);
    }

    const allDocs = Array.from(this.documents.values());
    const candidates = options.where ? allDocs.filter(options.where) : allDocs;

    if (!queryEmb) {
      // Pure lexical + recency ranking when dense query embedding is unavailable
      if (options.queryText) {
        return candidates
          .map((doc) => {
            const lex = lexicalOverlapBoost(options.queryText!, doc.text);
            return {
              document: doc,
              similarity: lex,
              vectorSimilarity: 0,
              distance: Math.max(0, 1.0 - lex),
            };
          })
          .sort((a, b) => b.similarity - a.similarity)
          .slice(0, nResults);
      }
      return candidates
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, nResults)
        .map((doc) => ({
          document: doc,
          similarity: 1.0,
          vectorSimilarity: 1.0,
          distance: 0.0,
        }));
    }

    const nowMs = Date.now();
    const scored: ChromaQueryResult<M>[] = candidates.map((doc) => {
      let docEmb = doc.embedding;
      if (!isValidVector(docEmb, queryEmb!.length)) {
        if (this.allowLocalFallback && queryEmb!.length === CHROMA_VECTOR_DIMENSIONS) {
          this.onDimensionRepair?.();
          docEmb = generateEmbedding(doc.text, CHROMA_VECTOR_DIMENSIONS);
          doc.embedding = docEmb;
        } else {
          // Never compare vectors of different lengths
          const lexOnly = options.queryText ? lexicalOverlapBoost(options.queryText, doc.text) : 0;
          return {
            document: doc,
            similarity: lexOnly * 0.25,
            vectorSimilarity: 0,
            distance: 1.0 - lexOnly * 0.25,
          };
        }
      }

      const vectorSim = cosineSimilarity(queryEmb!, docEmb);
      const lexBoost = options.queryText ? lexicalOverlapBoost(options.queryText, doc.text) : 0;
      const ageHours = Math.max(0, (nowMs - new Date(doc.updatedAt).getTime()) / 3600000);
      const recencyBoost = Math.exp(-ageHours / 168) * 0.08;
      const combinedSim = Math.min(1, vectorSim * 0.72 + lexBoost * 0.2 + recencyBoost);

      return {
        document: doc,
        similarity: combinedSim,
        vectorSimilarity: vectorSim,
        distance: Math.max(0, 1.0 - combinedSim),
      };
    });

    return scored
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, nResults);
  }

  public get(id: string): ChromaVectorDocument<M> | undefined {
    return this.documents.get(id);
  }

  public getAll(): ChromaVectorDocument<M>[] {
    return Array.from(this.documents.values());
  }

  public delete(id: string): boolean {
    const existed = this.documents.delete(id);
    if (existed) {
      this.onMutate?.();
    }
    return existed;
  }

  public deleteWhere(predicate: (doc: ChromaVectorDocument<M>) => boolean): number {
    let deletedCount = 0;
    for (const [id, doc] of this.documents.entries()) {
      if (predicate(doc)) {
        this.documents.delete(id);
        deletedCount++;
      }
    }
    if (deletedCount > 0) {
      this.onMutate?.();
    }
    return deletedCount;
  }

  public count(): number {
    return this.documents.size;
  }

  public clear(): void {
    this.documents.clear();
    this.onMutate?.();
  }

  public _hydrate(docs: ChromaVectorDocument<M>[]): number {
    this.documents.clear();
    let repairs = 0;
    for (const d of docs) {
      if (isFiniteVector(d.embedding)) {
        if (this.expectedDimensions === null) {
          this.expectedDimensions = d.embedding.length;
        }
        if (d.embedding.length === this.expectedDimensions) {
          this.documents.set(d.id, d);
          continue;
        }
      }
      if (!this.allowLocalFallback) {
        // Drop invalid/mismatched vectors in strict dense collections rather than polluting dimensions
        repairs++;
        continue;
      }
      if (Array.isArray(d.embedding) && d.embedding.length > 0) {
        repairs++;
      }
      const normalizedEmb = generateEmbedding(d.text || '', this.expectedDimensions || CHROMA_VECTOR_DIMENSIONS);
      this.documents.set(d.id, {
        ...d,
        embedding: normalizedEmb,
      });
    }
    return repairs;
  }
}

/**
 * Chroma Vector Database Persistent Client
 */
export class ChromaClient {
  private collections: Map<string, ChromaCollection<any>> = new Map();
  private saveTimeout: NodeJS.Timeout | null = null;
  private isWriting = false;
  private dirty = false;
  private activePath: string = PRIMARY_STORE_PATH;
  private readonly customStorePath?: string;
  private lastPersistedAt: string | null = null;
  private totalWrites = 0;
  private dimensionMismatchesFixed = 0;
  private lastWriteError: string | null = null;

  constructor(customStorePath?: string) {
    if (customStorePath) {
      const check = resolveContainedPath(customStorePath, ALLOWED_STORE_ROOTS);
      if (!check.safe || !check.resolvedPath) {
        throw new Error(check.reason || 'Blocked unsafe ChromaDB storage path.');
      }
      this.customStorePath = check.resolvedPath;
      this.activePath = check.resolvedPath;
    }
    this.loadFromDisk();
  }

  public getOrCreateCollection<M = Record<string, any>>(
    name: string,
    options?: ChromaCollectionOptions
  ): ChromaCollection<M> {
    let col = this.collections.get(name);
    if (!col) {
      col = new ChromaCollection<M>(
        name,
        () => this.scheduleSave(),
        () => {
          this.dimensionMismatchesFixed += 1;
        },
        options
      );
      this.collections.set(name, col);
    } else if (options) {
      if (options.embedderModel && col.embedderModel === 'external-dense') {
        col.embedderModel = options.embedderModel;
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

  public getPersistenceTelemetry() {
    const externalChromaUrl = (process.env.CHROMA_SERVER_URL || '').trim();
    const isUsingCustomPersistPath = Boolean(process.env.CHROMA_PERSIST_PATH);
    const collectionDimensions: Record<string, { dimensions: number | null; embedder: string; count: number }> = {};
    this.collections.forEach((col, name) => {
      collectionDimensions[name] = {
        dimensions: col.expectedDimensions,
        embedder: col.embedderModel,
        count: col.count(),
      };
    });
    return {
      schemaVersion: CHROMA_SCHEMA_VERSION,
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      collectionDimensions,
      deploymentMode: externalChromaUrl ? 'http_client_configured' : 'embedded_persistent_client',
      storagePath: this.activePath,
      persistenceVerified: fs.existsSync(this.activePath),
      lastPersistedAt: this.lastPersistedAt,
      totalWrites: this.totalWrites,
      dimensionMismatchesFixed: this.dimensionMismatchesFixed,
      lastWriteError: this.lastWriteError,
      volumeStrategy: isUsingCustomPersistPath
        ? 'Mounted CHROMA_PERSIST_PATH persistent volume'
        : 'Local workspace file store (.chroma-vector-store.json + .bak); survives server process restarts. Mount a persistent volume and set CHROMA_PERSIST_PATH or CHROMA_SERVER_URL for immutable container redeployments.',
    };
  }

  public exportBackup(): ChromaBackupSnapshot {
    const collections: Record<string, ChromaVectorDocument<any>[]> = {};
    const collectionMeta: Record<string, { expectedDimensions: number | null; embedderModel: string; allowLocalFallback: boolean }> = {};
    this.collections.forEach((col, name) => {
      collections[name] = col.getAll();
      collectionMeta[name] = col.getMeta();
    });
    return {
      schemaVersion: CHROMA_SCHEMA_VERSION,
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      exportedAt: new Date().toISOString(),
      totalVectors: this.countTotalVectors(),
      collectionMeta,
      collections,
    };
  }

  public restoreBackup(
    snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, any[]> },
    mode: 'merge' | 'replace' = 'merge'
  ): { restoredCollections: string[]; restoredVectors: number; repairsPerformed: number } {
    const rawCollections = snapshot?.collections || (snapshot as any);
    if (!rawCollections || typeof rawCollections !== 'object') {
      throw new Error('Invalid ChromaDB backup snapshot format');
    }

    const restoredCollections: string[] = [];
    let restoredVectors = 0;
    let repairsPerformed = 0;

    for (const [colName, docs] of Object.entries(rawCollections)) {
      if (!Array.isArray(docs)) continue;
      if (
        colName === 'schemaVersion' ||
        colName === 'vectorDimensions' ||
        colName === 'exportedAt' ||
        colName === 'totalVectors' ||
        colName === 'collectionMeta'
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
          Array.isArray(rawDoc.embedding) &&
          rawDoc.embedding.length === targetDim &&
          rawDoc.embedding.every((n: any) => typeof n === 'number' && Number.isFinite(n));
        if (!hasValid && Array.isArray(rawDoc.embedding) && rawDoc.embedding.length > 0) {
          repairsPerformed++;
          this.dimensionMismatchesFixed++;
        }
        col.upsert({
          id: rawDoc.id,
          text: String(rawDoc.text || ''),
          metadata: rawDoc.metadata || {},
          embedding: hasValid ? rawDoc.embedding : undefined,
        });
        restoredVectors++;
      }
      restoredCollections.push(colName);
    }

    this.flushSync();
    return { restoredCollections, restoredVectors, repairsPerformed };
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
    const containedCheck = resolveContainedPath(targetPath, ALLOWED_STORE_ROOTS);
    if (!containedCheck.safe || !containedCheck.resolvedPath) {
      throw new Error(containedCheck.reason || 'Blocked unsafe ChromaDB export path.');
    }
    const safeTargetPath = containedCheck.resolvedPath;
    const filename =
      kind === 'backup' ? 'mitra-chroma-vector-store.bak.json' : 'mitra-chroma-vector-store.json';

    try {
      if (fs.existsSync(safeTargetPath)) {
        const raw = fs.readFileSync(safeTargetPath, 'utf8');
        // Validate JSON integrity before serving
        JSON.parse(raw);
        return { filename, path: safeTargetPath, content: raw };
      }
    } catch {
      // Fall through to self-heal from live in-memory store
    }

    const fallbackSerialized = JSON.stringify(this.exportBackup(), null, 2);
    try {
      this.atomicWriteFile(safeTargetPath, fallbackSerialized);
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
    this.saveToDisk();
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }
    this.saveTimeout = setTimeout(() => {
      this.saveToDisk();
    }, 80);
  }

  private atomicWriteFile(targetPath: string, payload: string): boolean {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    const bakPath = `${targetPath}.bak`;

    try {
      fs.writeFileSync(tmpPath, payload, 'utf8');
      if (fs.existsSync(targetPath)) {
        try {
          fs.copyFileSync(targetPath, bakPath);
        } catch {
          // backup copy best-effort
        }
      }
      fs.renameSync(tmpPath, targetPath);
      if (!fs.existsSync(bakPath)) {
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

  private saveToDisk(): void {
    if (this.isWriting) {
      // Marked dirty; next pass will flush
      this.dirty = true;
      return;
    }

    this.isWriting = true;
    try {
      while (this.dirty) {
        this.dirty = false;
        const collections: Record<string, ChromaVectorDocument<any>[]> = {};
        const collectionMeta: Record<string, { expectedDimensions: number | null; embedderModel: string; allowLocalFallback: boolean }> = {};
        this.collections.forEach((col, name) => {
          collections[name] = col.getAll();
          collectionMeta[name] = col.getMeta();
        });

        const envelope: ChromaBackupSnapshot = {
          schemaVersion: CHROMA_SCHEMA_VERSION,
          vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
          exportedAt: new Date().toISOString(),
          totalVectors: this.countTotalVectors(),
          collectionMeta,
          collections,
        };
        const serialized = JSON.stringify(envelope);

        const targetPrimary = this.customStorePath || PRIMARY_STORE_PATH;
        try {
          this.atomicWriteFile(targetPrimary, serialized);
          this.activePath = targetPrimary;
          this.lastPersistedAt = envelope.exportedAt;
          this.totalWrites += 1;
          this.lastWriteError = null;
        } catch (primaryErr: any) {
          if (this.customStorePath) {
            this.lastWriteError = primaryErr?.message || 'Disk persistence failed';
          } else {
            try {
              this.atomicWriteFile(FALLBACK_STORE_PATH, serialized);
              this.activePath = FALLBACK_STORE_PATH;
              this.lastPersistedAt = envelope.exportedAt;
              this.totalWrites += 1;
              this.lastWriteError = null;
            } catch (fallbackErr: any) {
              this.lastWriteError = fallbackErr?.message || primaryErr?.message || 'Disk persistence failed';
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
      ? [this.customStorePath, `${this.customStorePath}.bak`]
      : [
          PRIMARY_STORE_PATH,
          `${PRIMARY_STORE_PATH}.bak`,
          FALLBACK_STORE_PATH,
          `${FALLBACK_STORE_PATH}.bak`,
        ];

    for (const storePath of pathsToTry) {
      try {
        if (!fs.existsSync(storePath)) continue;
        const raw = fs.readFileSync(storePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') continue;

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

        if (loadedAny || parsed.schemaVersion === CHROMA_SCHEMA_VERSION) {
          this.activePath = storePath.endsWith('.bak') ? storePath.slice(0, -4) : storePath;
          this.lastPersistedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;
          return;
        }
      } catch {
        // Try backup / next candidate path automatically
      }
    }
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
