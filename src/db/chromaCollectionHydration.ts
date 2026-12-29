/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Hydration, Supabase synchronization, and batch upsert helpers for ChromaCollection.
 */

import {
  CHROMA_VECTOR_DIMENSIONS,
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  classifyEmbedderModel,
  isDisallowedUserKey,
  extractDocumentUid,
  type ChromaVectorDocument,
  type DurableUpsertResult,
} from './chromaVectorTypes.ts';
import {
  generateEmbedding,
  isFiniteVector,
} from './chromaVectorUtils.ts';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  persistDocToSupabase,
  mapSupabaseRowToDocument,
  recordSupabaseSuccess,
  recordSupabaseFailure,
  isSupabaseQuotaRestrictedError,
  isSupabaseInQuotaCooldown,
  activateSupabaseQuotaCooldown,
} from './chromaSupabaseSync.ts';
import type { ChromaCollection } from './chromaCollection.ts';

export async function executeEnsureHydratedForScope<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  scope: {
    userId?: string;
    sessionId?: string;
    forceRefresh?: boolean;
  }
): Promise<boolean> {
  const client = getSupabaseAdmin();
  if (!client) return false;

  if (isSupabaseInQuotaCooldown() && process.env.STRICT_SUPABASE_DURABILITY !== 'true') {
    return false;
  }

  if (scope.userId !== undefined && isDisallowedUserKey(scope.userId)) {
    return false;
  }

  const safeUid = typeof scope.userId === 'string' ? scope.userId.trim() : '';
  const safeSid = typeof scope.sessionId === 'string' ? scope.sessionId.trim() : '';
  if (!safeUid && !safeSid) return false;

  if (
    !scope.forceRefresh &&
    collection.hasLocalScopeDocs({ userId: safeUid || undefined, sessionId: safeSid || undefined })
  ) {
    return false;
  }

  let hydratedAny = false;
  try {
    let hasMore = true;
    while (hasMore) {
      const baseSelect = client.from('vector_memories').select('*');
      const scopedSelect = safeUid ? baseSelect.eq('uid', safeUid) : baseSelect;
      const { data, error } = await scopedSelect;
      if (error) {
        recordSupabaseFailure('read', error.message, safeUid || undefined, collection.name);
        if (isSupabaseQuotaRestrictedError(error.message)) {
          activateSupabaseQuotaCooldown(error.message);
        } else {
          console.error(
            `[ChromaDB Supabase] Failed to hydrate vector_memories (${safeUid ? `user "${safeUid}"` : `session "${safeSid}"`}):`,
            error.message
          );
        }
        if (process.env.STRICT_SUPABASE_DURABILITY === 'true') {
          throw new Error(`[ChromaDB Supabase] Read failed: ${error.message}`);
        }
        break;
      }
      if (Array.isArray(data)) {
        recordSupabaseSuccess('read', safeUid || undefined, collection.name);
        for (const row of data) {
          const doc = mapSupabaseRowToDocument<M>(row, collection);
          if (doc) {
            const rowColName =
              row && typeof row === 'object' && 'collection_name' in row
                ? String((row as { collection_name?: unknown }).collection_name || '')
                : '';
            if (collection.name && rowColName && rowColName !== collection.name) continue;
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
            if (collection._mergeHydratedDocument(doc)) {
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
    recordSupabaseFailure('read', msg, safeUid || undefined, collection.name);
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

export async function executeUpsertBatchAsync<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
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
      doc = collection._upsertLocal(item);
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
        const persistRes = await persistDocToSupabase(collection.name, doc, uid);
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
      ? true
      : supabaseConfigured
        ? uidDurableCount === uidTargetCount
        : true);

  return {
    durable,
    total: items.length,
    succeededIds,
    failedItems,
    docs,
  };
}

export function hydrateCollectionDocuments<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  docs: ChromaVectorDocument<M>[]
): number {
  collection.clear();
  let repairs = 0;

  for (const d of docs) {
    if (!d || typeof d.id !== 'string') continue;
    if (isFiniteVector(d.embedding)) {
      if (collection.expectedDimensions === null) {
        collection.expectedDimensions = d.embedding.length;
      }
      if (d.embedding.length === collection.expectedDimensions) {
        const prov = classifyEmbedderModel(d.embeddingModel || collection.embedderModel, d.embedding.length);
        const hydratedDoc: ChromaVectorDocument<M> = {
          ...d,
          embeddingModel: d.embeddingModel || prov.embeddingModel,
          embeddingVersion: d.embeddingVersion || prov.embeddingVersion,
          embeddingKind: d.embeddingKind || prov.embeddingKind,
          embeddingDimensions: d.embeddingDimensions || d.embedding.length,
          dimensionMismatch: false,
        };
        collection.getDocuments().set(d.id, hydratedDoc);
        collection.indexDoc(hydratedDoc);
        continue;
      }
    }

    if (!collection.allowLocalFallback) {
      repairs++;
      const actualDims = Array.isArray(d.embedding) ? d.embedding.length : 0;
      const quarantinedDoc: ChromaVectorDocument<M> = {
        ...d,
        embedding: isFiniteVector(d.embedding) ? d.embedding : [],
        embeddingModel: d.embeddingModel || collection.embedderModel,
        embeddingVersion: d.embeddingVersion || collection.embedderVersion,
        embeddingKind: d.embeddingKind || collection.embeddingKind,
        embeddingDimensions: actualDims,
        dimensionMismatch: true,
      };
      collection.getDocuments().set(d.id, quarantinedDoc);
      collection.indexDoc(quarantinedDoc);
      continue;
    }

    if (Array.isArray(d.embedding) && d.embedding.length > 0) {
      repairs++;
    }
    const targetDims = collection.expectedDimensions || CHROMA_VECTOR_DIMENSIONS;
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
    collection.getDocuments().set(d.id, repairedDoc);
    collection.indexDoc(repairedDoc);
  }
  return repairs;
}

export async function executeUpsertDurable<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  item: {
    id: string;
    text: string;
    metadata?: M;
    embedding?: number[];
    embeddingModel?: string;
    embeddingVersion?: string;
  }
): Promise<DurableUpsertResult<M>> {
  let doc: ChromaVectorDocument<M>;
  try {
    doc = collection._upsertLocal(item);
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
    const res = await persistDocToSupabase(collection.name, doc, uid, { requireDurable: true });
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
