/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Vector similarity and lexical query execution for ChromaCollection.
 */

import {
  CHROMA_VECTOR_DIMENSIONS,
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  isDisallowedUserKey,
  type ChromaVectorDocument,
  type ChromaQueryResult,
  type EmbeddingKind,
} from './chromaVectorTypes.ts';
import {
  cosineSimilarity,
  generateEmbedding,
  isFiniteVector,
  isValidVector,
  lexicalOverlapBoost,
} from './chromaVectorUtils.ts';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.ts';
import type { ChromaCollection } from './chromaCollection.ts';

export interface ChromaQueryOptions<M = Record<string, unknown>> {
  queryText?: string;
  queryEmbedding?: number[];
  nResults?: number;
  offset?: number;
  userId?: string;
  sessionId?: string;
  where?: (doc: ChromaVectorDocument<M>) => boolean;
}

export function executeCollectionQuery<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  options: ChromaQueryOptions<M>
): ChromaQueryResult<M>[] {
  const nResults = Math.max(1, options.nResults || 10);
  const offset = Math.max(0, options.offset || 0);

  let queryEmb: number[] | null = null;
  let queryKind: EmbeddingKind = collection.embeddingKind;
  if (isFiniteVector(options.queryEmbedding)) {
    if (collection.expectedDimensions !== null && options.queryEmbedding.length !== collection.expectedDimensions) {
      console.warn(
        `[ChromaDB Dimension Guard] Query vector (${options.queryEmbedding.length}-dim) does not match collection "${collection.name}" (${collection.expectedDimensions}-dim, ${collection.embedderModel}); skipping incompatible vector dot product.`
      );
      collection.triggerDimensionRepair();
    } else {
      queryEmb = options.queryEmbedding;
      queryKind = collection.embeddingKind;
    }
  } else if (options.queryText && collection.allowLocalFallback) {
    if ((options.queryEmbedding as number[] | undefined)?.length) {
      collection.triggerDimensionRepair();
    }
    queryEmb = generateEmbedding(options.queryText, collection.expectedDimensions || CHROMA_VECTOR_DIMENSIONS);
    queryKind = 'lexical_hash_v2';
  }

  // Use indexed user/session narrowing first so we NEVER scan other users' records when userId is provided
  let baseDocs: ChromaVectorDocument<M>[];
  if (options.userId !== undefined) {
    if (isDisallowedUserKey(options.userId)) {
      return [];
    }
    baseDocs = options.sessionId
      ? collection.getByUserSession(options.userId, options.sessionId)
      : collection.getByUser(options.userId);
  } else if (options.sessionId) {
    const sids = collection.getSessionIndex().get(options.sessionId.trim());
    baseDocs = [];
    if (sids) {
      for (const id of sids) {
        const d = collection.getDocument(id);
        if (d) baseDocs.push(d);
      }
    }
  } else {
    baseDocs = Array.from(collection.getDocuments().values());
  }

  const candidates = options.where ? baseDocs.filter(options.where) : baseDocs;
  if (candidates.length === 0) {
    if ((options.userId || options.sessionId) && getSupabaseAdmin()) {
      void collection.ensureHydratedForScope({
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
            embeddingKind: doc.embeddingKind || collection.embeddingKind,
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
        embeddingKind: doc.embeddingKind || collection.embeddingKind,
      }));
  }

  const nowMs = Date.now();
  const scored: ChromaQueryResult<M>[] = candidates.map((doc) => {
    let docEmb = doc.embedding;
    if (doc.dimensionMismatch || !isValidVector(docEmb, queryEmb!.length)) {
      if (collection.allowLocalFallback && queryEmb!.length === CHROMA_VECTOR_DIMENSIONS) {
        collection.triggerDimensionRepair();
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
          embeddingKind: doc.embeddingKind || collection.embeddingKind,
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

export async function executeCollectionQueryAsync<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  options: ChromaQueryOptions<M> & { forceRefresh?: boolean }
): Promise<ChromaQueryResult<M>[]> {
  if (options.userId !== undefined && isDisallowedUserKey(options.userId)) {
    return [];
  }
  const hadLocalBefore = collection.hasLocalScopeDocs({
    userId: options.userId,
    sessionId: options.sessionId,
  });
  if (options.userId || options.sessionId) {
    await collection.ensureHydratedForScope({
      userId: options.userId,
      sessionId: options.sessionId,
      forceRefresh: options.forceRefresh,
    });
  }
  const results = collection.query(options);
  if (
    results.length === 0 &&
    hadLocalBefore &&
    !options.forceRefresh &&
    (options.userId || options.sessionId) &&
    getSupabaseAdmin()
  ) {
    const refreshed = await collection.ensureHydratedForScope({
      userId: options.userId,
      sessionId: options.sessionId,
      forceRefresh: true,
    });
    if (refreshed) {
      return collection.query(options);
    }
  }
  return results;
}

export function executeGetByUser<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  userId: string
): ChromaVectorDocument<M>[] {
  if (isDisallowedUserKey(userId)) return [];
  const ids = collection.getUserIndex().get(userId.trim());
  if (!ids || ids.size === 0) return [];
  const docs = collection.getDocuments();
  const out: ChromaVectorDocument<M>[] = [];
  for (const id of ids) {
    const doc = docs.get(id);
    if (doc) out.push(doc);
  }
  return out;
}

export function executeHasLocalScopeDocs<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  scope: { userId?: string; sessionId?: string }
): boolean {
  const uid = typeof scope.userId === 'string' ? scope.userId.trim() : '';
  const sid = typeof scope.sessionId === 'string' ? scope.sessionId.trim() : '';
  if (uid) {
    if (isDisallowedUserKey(uid)) return false;
    if (sid) {
      return collection.getByUserSession(uid, sid).length > 0;
    }
    return collection.countByUser(uid) > 0;
  }
  if (sid) {
    return (collection.getSessionIndex().get(sid)?.size || 0) > 0;
  }
  return collection.getDocuments().size > 0;
}

export function executeGetByUserSession<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  userId: string,
  sessionId: string
): ChromaVectorDocument<M>[] {
  if (isDisallowedUserKey(userId)) return [];
  const uid = userId.trim();
  const sid = (sessionId || '').trim();
  if (!sid) return collection.getByUser(uid);

  const userIds = collection.getUserIndex().get(uid);
  const sessionIds = collection.getSessionIndex().get(sid);
  if (!userIds || !sessionIds || userIds.size === 0 || sessionIds.size === 0) return [];

  const docs = collection.getDocuments();
  const out: ChromaVectorDocument<M>[] = [];
  if (userIds.size <= sessionIds.size) {
    for (const id of userIds) {
      if (sessionIds.has(id)) {
        const doc = docs.get(id);
        if (doc) out.push(doc);
      }
    }
  } else {
    for (const id of sessionIds) {
      if (userIds.has(id)) {
        const doc = docs.get(id);
        if (doc) out.push(doc);
      }
    }
  }
  return out;
}

export function executeFindByContentHash<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  userId: string,
  contentHash: string
): ChromaVectorDocument<M>[] {
  if (isDisallowedUserKey(userId) || !contentHash.trim()) return [];
  const ids = collection.getHashIndex().get(`${userId.trim()}:${contentHash.trim()}`);
  if (!ids || ids.size === 0) return [];
  const docs = collection.getDocuments();
  const out: ChromaVectorDocument<M>[] = [];
  for (const id of ids) {
    const doc = docs.get(id);
    if (doc) out.push(doc);
  }
  return out;
}
