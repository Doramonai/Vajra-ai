/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Chroma-compatible Vector Collection with Strict Vector Dimension Safety & Secondary Indexes.
 */

import {
  CHROMA_VECTOR_DIMENSIONS,
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  type ChromaVectorDocument,
  type ChromaCollectionOptions,
  type ChromaQueryResult,
  type EmbeddingKind,
  type DurableUpsertResult,
  classifyEmbedderModel,
  isDisallowedUserKey,
  extractDocumentUid,
} from './chromaVectorTypes.ts';
import {
  generateEmbedding,
  isFiniteVector,
} from './chromaVectorUtils.ts';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  persistDocToSupabase,
  deleteDocFromSupabase,
  deleteUserDocsFromSupabase,
  mapSupabaseRowToDocument,
  recordSupabaseSuccess,
  recordSupabaseFailure,
} from './chromaSupabaseSync.ts';
import {
  executeCollectionQuery,
  executeCollectionQueryAsync,
  executeGetByUser,
  executeGetByUserSession,
  executeFindByContentHash,
  executeHasLocalScopeDocs,
  type ChromaQueryOptions,
} from './chromaCollectionQuery.ts';
import {
  executeEnsureHydratedForScope,
  executeUpsertBatchAsync,
  executeUpsertDurable,
  hydrateCollectionDocuments,
} from './chromaCollectionHydration.ts';
import {
  executeDeleteDoc,
  executeDeleteDocAsync,
  executeDeleteWhere,
  executeDeleteWhereAsync,
  executeDeleteByUser,
  executeDeleteByUserAsync,
} from './chromaCollectionDeletion.ts';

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

  public triggerDimensionRepair(): void {
    this.onDimensionRepair?.();
  }

  public notifyMutate(): void {
    this.onMutate?.();
  }

  public indexDoc(doc: ChromaVectorDocument<M>): void {
    this.indexDocument(doc);
  }

  public getDocuments(): Map<string, ChromaVectorDocument<M>> {
    return this.documents;
  }

  public getDocument(id: string): ChromaVectorDocument<M> | undefined {
    return this.documents.get(id);
  }

  public getUserIndex(): Map<string, Set<string>> {
    return this.userIndex;
  }

  public getSessionIndex(): Map<string, Set<string>> {
    return this.sessionIndex;
  }

  public getHashIndex(): Map<string, Set<string>> {
    return this.hashIndex;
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

  public _upsertLocal(item: {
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
    return await executeUpsertDurable(this, item);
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
  ) {
    return executeUpsertBatchAsync(this, items);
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
    return executeGetByUser(this, userId);
  }

  public hasLocalScopeDocs(scope: { userId?: string; sessionId?: string }): boolean {
    return executeHasLocalScopeDocs(this, scope);
  }

  public async ensureHydratedForScope(scope: {
    userId?: string;
    sessionId?: string;
    forceRefresh?: boolean;
  }): Promise<boolean> {
    return executeEnsureHydratedForScope(this, scope);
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
    return executeGetByUserSession(this, userId, sessionId);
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
    return executeFindByContentHash(this, userId, contentHash);
  }

  public query(options: ChromaQueryOptions<M>): ChromaQueryResult<M>[] {
    return executeCollectionQuery(this, options);
  }

  public async queryAsync(
    options: ChromaQueryOptions<M> & { forceRefresh?: boolean }
  ): Promise<ChromaQueryResult<M>[]> {
    return executeCollectionQueryAsync(this, options);
  }

  public get(id: string): ChromaVectorDocument<M> | undefined {
    return this.documents.get(id);
  }

  public getAll(): ChromaVectorDocument<M>[] {
    return Array.from(this.documents.values());
  }

  public _deleteLocal(id: string): ChromaVectorDocument<M> | null {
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
    return executeDeleteDoc(this, id);
  }

  public async deleteAsync(id: string, userId?: string): Promise<boolean> {
    return await executeDeleteDocAsync(this, id, userId);
  }

  public _deleteWhereLocal(predicate: (doc: ChromaVectorDocument<M>) => boolean): Array<{ id: string; uid: string }> {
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
    return executeDeleteWhere(this, predicate);
  }

  public async deleteWhereAsync(predicate: (doc: ChromaVectorDocument<M>) => boolean): Promise<number> {
    return await executeDeleteWhereAsync(this, predicate);
  }

  public _deleteByUserLocal(userId: string, predicate?: (doc: ChromaVectorDocument<M>) => boolean): string[] {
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
    return executeDeleteByUser(this, userId, predicate);
  }

  public async deleteByUserAsync(userId: string, predicate?: (doc: ChromaVectorDocument<M>) => boolean): Promise<number> {
    return await executeDeleteByUserAsync(this, userId, predicate);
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
    return hydrateCollectionDocuments(this, docs);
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
