/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Safe deletion operations and Supabase synchronization for ChromaCollection.
 */

import {
  type ChromaVectorDocument,
  isDisallowedUserKey,
  extractDocumentUid,
} from './chromaVectorTypes.ts';
import {
  deleteDocFromSupabase,
  deleteUserDocsFromSupabase,
  recordSupabaseFailure,
} from './chromaSupabaseSync.ts';
import type { ChromaCollection } from './chromaCollection.ts';

export function executeDeleteDoc<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  id: string
): boolean {
  const removed = collection._deleteLocal(id);
  if (!removed) return false;
  const uid = extractDocumentUid(removed.metadata);
  if (uid && !isDisallowedUserKey(uid)) {
    void deleteDocFromSupabase(collection.name, id, uid).catch((err) => {
      const msg = err?.message || String(err);
      recordSupabaseFailure('delete', msg);
      console.error(`[ChromaDB Supabase] Background delete failed for doc ${id}:`, msg);
    });
  }
  return true;
}

export async function executeDeleteDocAsync<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  id: string,
  userId?: string
): Promise<boolean> {
  const removed = collection._deleteLocal(id);
  const explicitUid = userId && !isDisallowedUserKey(userId) ? userId.trim() : '';
  const uid = explicitUid || (removed ? extractDocumentUid(removed.metadata) : '');
  if (uid && !isDisallowedUserKey(uid)) {
    try {
      await deleteDocFromSupabase(collection.name, id, uid);
    } catch (err) {
      if (removed) {
        collection.getDocuments().set(id, removed);
        collection.indexDoc(removed);
        collection.notifyMutate();
      }
      throw err;
    }
  }
  return Boolean(removed);
}

export function executeDeleteWhere<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  predicate: (doc: ChromaVectorDocument<M>) => boolean
): number {
  const removed = collection._deleteWhereLocal(predicate);
  for (const item of removed) {
    if (item.uid && !isDisallowedUserKey(item.uid)) {
      void deleteDocFromSupabase(collection.name, item.id, item.uid).catch((err) => {
        const msg = err?.message || String(err);
        recordSupabaseFailure('delete', msg);
        console.error(`[ChromaDB Supabase] Background deleteWhere failed for doc ${item.id}:`, msg);
      });
    }
  }
  return removed.length;
}

export async function executeDeleteWhereAsync<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  predicate: (doc: ChromaVectorDocument<M>) => boolean
): Promise<number> {
  const removed = collection._deleteWhereLocal(predicate);
  for (const item of removed) {
    if (item.uid && !isDisallowedUserKey(item.uid)) {
      await deleteDocFromSupabase(collection.name, item.id, item.uid);
    }
  }
  return removed.length;
}

export function executeDeleteByUser<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  userId: string,
  predicate?: (doc: ChromaVectorDocument<M>) => boolean
): number {
  if (isDisallowedUserKey(userId)) return 0;
  const safeUid = userId.trim();
  const deletedIds = collection._deleteByUserLocal(safeUid, predicate);
  if (!predicate) {
    void deleteUserDocsFromSupabase(collection.name, safeUid).catch((err) => {
      const msg = err?.message || String(err);
      recordSupabaseFailure('delete', msg);
      console.error(`[ChromaDB Supabase] Background user delete failed for "${safeUid}":`, msg);
    });
  } else {
    for (const id of deletedIds) {
      void deleteDocFromSupabase(collection.name, id, safeUid).catch((err) => {
        const msg = err?.message || String(err);
        recordSupabaseFailure('delete', msg);
        console.error(`[ChromaDB Supabase] Background deleteByUser item failed for doc ${id}:`, msg);
      });
    }
  }
  return deletedIds.length;
}

export async function executeDeleteByUserAsync<M = Record<string, unknown>>(
  collection: ChromaCollection<M>,
  userId: string,
  predicate?: (doc: ChromaVectorDocument<M>) => boolean
): Promise<number> {
  if (isDisallowedUserKey(userId)) return 0;
  const safeUid = userId.trim();
  const deletedIds = collection._deleteByUserLocal(safeUid, predicate);
  if (!predicate) {
    await deleteUserDocsFromSupabase(collection.name, safeUid);
  } else {
    for (const id of deletedIds) {
      await deleteDocFromSupabase(collection.name, id, safeUid);
    }
  }
  return deletedIds.length;
}
