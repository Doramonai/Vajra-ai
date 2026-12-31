/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Chroma-compatible In-Memory Vector Store with Persistence, Strict Dimension Validation,
 * and Supabase Cloud Synchronization (Modular Facade).
 */

import fs from 'node:fs';
import {
  CHROMA_SCHEMA_VERSION,
  CHROMA_VECTOR_DIMENSIONS,
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  classifyEmbedderModel,
  isDisallowedUserKey,
  extractDocumentUid,
  type ChromaVectorDocument,
  type ChromaCollectionOptions,
  type ChromaQueryResult,
  type ChromaBackupSnapshot,
  type DurableUpsertResult,
} from './chromaVectorTypes.ts';
import {
  isFiniteVector,
  verifyBackupSnapshot,
} from './chromaVectorUtils.ts';
import { resolveContainedPath } from '../lib/securityShield.ts';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.ts';
import {
  mapSupabaseRowToDocument,
  recordSupabaseSuccess,
  recordSupabaseFailure,
  getSupabasePersistenceHealth,
} from './chromaSupabaseSync.ts';
import {
  ChromaCollection,
} from './chromaCollection.ts';
import {
  getAllowedStoreRoots,
  resolveSafePrimaryStorePath,
  PRIMARY_STORE_PATH,
  FALLBACK_STORE_PATH,
  atomicWriteFileSync,
  atomicWriteFileAsync,
  buildCollectionsSnapshot,
  writeSafetyBackupFile as writeSafetyBackupDiskFile,
  restoreCollectionsBackup,
  getStoreFilePayload as getDiskStoreFilePayload,
} from './chromaDiskStorage.ts';

// Re-export core modules and contracts
export * from './chromaVectorTypes.ts';
export * from './chromaVectorUtils.ts';
export * from './chromaSupabaseSync.ts';
export * from './chromaDiskStorage.ts';
export * from './chromaCollection.ts';
export * from './chromaCollectionQuery.ts';

/**
 * Chroma Vector Database Persistent Client
 */
export class ChromaClient {
  private collections: Map<string, ChromaCollection<Record<string, unknown>>> = new Map();
  private saveTimeout: NodeJS.Timeout | null = null;
  private isWriting = false;
  private dirty = false;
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
    let sum = 0;
    for (const c of this.collections.values()) {
      sum += c.count();
    }
    return sum;
  }

  public getCollectionNames(): string[] {
    return Array.from(this.collections.keys());
  }

  public getCollectionCounts(): Record<string, number> {
    const out = new Map<string, number>();
    for (const [name, col] of this.collections.entries()) {
      out.set(name, col.count());
    }
    return Object.fromEntries(out);
  }

  public getActiveStoragePath(): string {
    return this.activePath;
  }

  public getPersistPath(): string {
    return this.activePath;
  }

  public setExternalHttpReachable(verified: boolean, url?: string | null, err?: string | null): void {
    this.externalHttpVerified = verified;
    this.externalHttpUrl = url ?? (verified ? this.externalHttpUrl : null);
    this.externalHttpLastCheckedAt = new Date().toISOString();
    this.externalHttpError = err ?? null;
  }

  public async probeExternalChromaHealth(timeoutMs: number = 3000): Promise<boolean> {
    const endpoint = (process.env.CHROMA_SERVER_URL || process.env.CHROMA_HTTP_URL || '').trim();
    if (!endpoint) {
      this.setExternalHttpReachable(false, null, 'No external CHROMA_SERVER_URL configured');
      return false;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const probeUrl = endpoint.replace(/\/+$/, '') + '/api/v1/heartbeat';
      const res = await fetch(probeUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      clearTimeout(timer);
      if (res.ok) {
        this.setExternalHttpReachable(true, endpoint, null);
        return true;
      }
      const statusText = `HTTP ${res.status} ${res.statusText}`;
      this.setExternalHttpReachable(false, endpoint, statusText);
      return false;
    } catch (err: unknown) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : String(err);
      this.setExternalHttpReachable(false, endpoint, msg);
      return false;
    }
  }

  public getPersistenceTelemetry(scope?: { uid?: string; collectionName?: string; staleAfterMs?: number }) {
    let totalDimensionMismatches = 0;
    for (const c of this.collections.values()) {
      totalDimensionMismatches += c.countDimensionMismatches();
    }
    const supHealth = getSupabasePersistenceHealth(scope);
    const externalConfigured = Boolean(
      process.env.CHROMA_SERVER_URL || process.env.CHROMA_HTTP_URL
    );
    const persistenceType: 'supabase_verified' | 'local_fallback_degraded' | 'local_only' =
      supHealth.supabaseConfigured
        ? supHealth.writeVerified && !supHealth.lastError
          ? 'supabase_verified'
          : 'local_fallback_degraded'
        : 'local_only';
    const deploymentMode:
      | 'embedded_persistent_client'
      | 'http_client_configured_unverified'
      | 'http_client_verified' = externalConfigured
      ? this.externalHttpVerified
        ? 'http_client_verified'
        : 'http_client_configured_unverified'
      : 'embedded_persistent_client';
    return {
      activePath: this.activePath,
      customStorePathConfigured: Boolean(this.customStorePath),
      totalWrites: this.totalWrites,
      dimensionMismatchesFixed: this.dimensionMismatchesFixed,
      currentDimensionMismatches: totalDimensionMismatches,
      lastPersistedAt: this.lastPersistedAt,
      lastWriteError: this.lastWriteError,
      isWriting: this.isWriting,
      isDirty: this.dirty,
      collectionsCount: this.collections.size,
      totalVectors: this.countTotalVectors(),
      externalHttpReachable: this.externalHttpVerified,
      externalHttpVerified: this.externalHttpVerified,
      remoteConnectionVerified: this.externalHttpVerified,
      externalHttpUrl: this.externalHttpUrl,
      externalHttpLastCheckedAt: this.externalHttpLastCheckedAt,
      externalHttpError: this.externalHttpError,
      externalHttpConfigured: externalConfigured,
      externalChromaUrlConfigured: externalConfigured,
      externalChromaWarning:
        externalConfigured && !this.externalHttpVerified
          ? 'CHROMA_SERVER_URL configured but unverified/unreachable; using embedded JSON store fallback.'
          : null,
      storageEngineKind: 'embedded_json_persistent_store',
      deploymentMode,
      persistenceType,
      persistenceVerified:
        !this.lastWriteError &&
        !supHealth.lastError &&
        Boolean(this.lastPersistedAt || supHealth.writeVerified),
      supabaseConfigured: supHealth.supabaseConfigured,
      supabaseReadVerified: supHealth.readVerified,
      supabaseWriteVerified: supHealth.writeVerified,
      supabaseLastError: supHealth.lastError,
      supabaseLastWriteAt: supHealth.lastWriteAt,
      supabaseFailureCount: supHealth.failureCount,
    };
  }

  private buildSnapshotEnvelope(): ChromaBackupSnapshot {
    return buildCollectionsSnapshot(this.collections);
  }

  public exportBackup(): ChromaBackupSnapshot {
    return this.buildSnapshotEnvelope();
  }

  public writeSafetyBackupFile(label = 'pre-migration'): string | null {
    const targetPrimary = this.customStorePath || PRIMARY_STORE_PATH;
    const envelope = this.buildSnapshotEnvelope();
    return writeSafetyBackupDiskFile(targetPrimary, envelope, label);
  }

  public restoreBackup(
    snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, unknown[]> },
    mode: 'merge' | 'replace' = 'merge'
  ) {
    return restoreCollectionsBackup(this.collections, snapshot, mode, {
      writeSafetyBackupFile: (label: string) => this.writeSafetyBackupFile(label),
      getOrCreateCollection: (name: string, meta?: ChromaCollectionOptions) =>
        this.getOrCreateCollection(name, meta),
      flushSync: () => this.flushSync(),
      onRepair: () => {
        this.dimensionMismatchesFixed += 1;
      },
    });
  }

  public getStoreFilePayload(kind: 'primary' | 'backup' = 'primary'): {
    filename: string;
    path: string;
    content: string;
  } {
    return getDiskStoreFilePayload(
      this.activePath,
      this.customStorePath,
      PRIMARY_STORE_PATH,
      () => this.exportBackup(),
      () => this.flushSync(),
      kind
    );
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
          atomicWriteFileSync(targetPrimary, serialized);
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
              atomicWriteFileSync(FALLBACK_STORE_PATH, serialized);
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
          await atomicWriteFileAsync(targetPrimary, serialized);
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
              await atomicWriteFileAsync(FALLBACK_STORE_PATH, serialized);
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
        const contained = resolveContainedPath(storePath, getAllowedStoreRoots());
        if (!contained.safe || !contained.resolvedPath) continue;
        const safeStorePath = contained.resolvedPath;
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated via resolveContainedPath against getAllowedStoreRoots()
        if (!fs.existsSync(safeStorePath)) continue;
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated via resolveContainedPath against getAllowedStoreRoots()
        const raw = fs.readFileSync(safeStorePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') continue;

        const check = verifyBackupSnapshot(parsed);
        if (!check.valid) continue;

        const collectionMap =
          parsed.collections && typeof parsed.collections === 'object' && !Array.isArray(parsed.collections)
            ? parsed.collections
            : parsed;
        const metaMap =
          parsed.collectionMeta && typeof parsed.collectionMeta === 'object'
            ? (parsed.collectionMeta as Record<string, ChromaCollectionOptions>)
            : {};

        let loadedAny = false;
        for (const [name, docs] of Object.entries(collectionMap)) {
          if (Array.isArray(docs)) {
            const colMeta = Object.getOwnPropertyDescriptor(metaMap, name)?.value as
              | ChromaCollectionOptions
              | undefined;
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
          const doc = mapSupabaseRowToDocument<Record<string, unknown>>(row, col);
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
