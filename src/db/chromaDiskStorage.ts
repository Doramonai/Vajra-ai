/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Disk persistence, atomic I/O, backup snapshots, and safe path resolution for ChromaDB.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  CHROMA_SCHEMA_VERSION,
  CHROMA_VECTOR_DIMENSIONS,
  type ChromaVectorDocument,
  type ChromaBackupSnapshot,
} from './chromaVectorTypes.ts';
import {
  computeSnapshotChecksum,
  verifyBackupSnapshot,
} from './chromaVectorUtils.ts';
import { resolveContainedPath } from '../lib/securityShield.ts';
import type { ChromaCollection } from './chromaCollection.ts';

export function getAllowedStoreRoots(): string[] {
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

export function isSupabaseConfiguredForPersistence(): boolean {
  return Boolean(
    (process.env.SUPABASE_URL || '').trim() &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  );
}

export function isTestRunnerEnv(): boolean {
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

export const PRIMARY_STORE_PATH = resolveSafePrimaryStorePath();
export const FALLBACK_STORE_PATH = '/tmp/mitra-chroma-vector-store.json';

let globalWriteSeq = 0;

function assertContainedStorePath(targetPath: string): string {
  const check = resolveContainedPath(targetPath, getAllowedStoreRoots());
  if (!check.safe || !check.resolvedPath) {
    throw new Error(check.reason || 'Blocked unsafe ChromaDB persistence path.');
  }
  return check.resolvedPath;
}

export function atomicWriteFileSync(targetPath: string, payload: string, createBackup = true): boolean {
  const safeTargetPath = assertContainedStorePath(targetPath);
  const dir = path.dirname(safeTargetPath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
  if (!fs.existsSync(dir)) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    fs.mkdirSync(dir, { recursive: true });
  }
  const seq = ++globalWriteSeq;
  const tmpPath = assertContainedStorePath(`${safeTargetPath}.tmp-${process.pid}-${Date.now()}-${seq}`);
  const bakPath = assertContainedStorePath(`${safeTargetPath}.bak`);

  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    const fd = fs.openSync(tmpPath, 'w', 0o600);
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- numeric fd already opened safely
      fs.writeFileSync(fd, payload, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    if (createBackup && fs.existsSync(safeTargetPath)) {
      try {
        fs.copyFileSync(safeTargetPath, bakPath);
      } catch {
        // backup copy best-effort
      }
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths validated by assertContainedStorePath
    fs.renameSync(tmpPath, safeTargetPath);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    if (createBackup && !fs.existsSync(bakPath)) {
      try {
        fs.copyFileSync(safeTargetPath, bakPath);
      } catch {
        // initial backup seed best-effort
      }
    }
    return true;
  } finally {
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

export async function atomicWriteFileAsync(targetPath: string, payload: string): Promise<boolean> {
  const safeTargetPath = assertContainedStorePath(targetPath);
  const dir = path.dirname(safeTargetPath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
  await fs.promises.mkdir(dir, { recursive: true });
  const seq = ++globalWriteSeq;
  const tmpPath = assertContainedStorePath(`${safeTargetPath}.tmp-${process.pid}-${Date.now()}-${seq}`);
  const bakPath = assertContainedStorePath(`${safeTargetPath}.bak`);

  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    const fh = await fs.promises.open(tmpPath, 'w', 0o600);
    try {
      await fh.writeFile(payload, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    if (fs.existsSync(safeTargetPath)) {
      await fs.promises.copyFile(safeTargetPath, bakPath).catch(() => {});
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- paths validated by assertContainedStorePath
    await fs.promises.rename(tmpPath, safeTargetPath);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    if (!fs.existsSync(bakPath)) {
      await fs.promises.copyFile(safeTargetPath, bakPath).catch(() => {});
    }
    return true;
  } finally {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
    if (fs.existsSync(tmpPath)) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated by assertContainedStorePath
      await fs.promises.unlink(tmpPath).catch(() => {});
    }
  }
}

export function buildCollectionsSnapshot(
  collections: Map<string, ChromaCollection<Record<string, unknown>>>
): ChromaBackupSnapshot {
  const colEntries = new Map<string, ChromaVectorDocument<Record<string, unknown>>[]>();
  const metaEntries = new Map<string, NonNullable<ChromaBackupSnapshot['collectionMeta']>[string]>();
  let totalVectors = 0;

  collections.forEach((col, name) => {
    colEntries.set(
      name,
      col.getAll().map((d) => ({
        ...d,
        embedding: Array.isArray(d.embedding) ? [...d.embedding] : d.embedding,
        metadata: d.metadata && typeof d.metadata === 'object' ? { ...d.metadata } : {},
      }))
    );
    metaEntries.set(name, { ...col.getMeta() });
    totalVectors += col.count();
  });

  const colMap = Object.fromEntries(colEntries);
  const collectionMeta = Object.fromEntries(metaEntries);

  const checksum = computeSnapshotChecksum({
    schemaVersion: CHROMA_SCHEMA_VERSION,
    vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
    totalVectors,
    collectionMeta,
    collections: colMap,
  });

  return {
    schemaVersion: CHROMA_SCHEMA_VERSION,
    vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
    exportedAt: new Date().toISOString(),
    totalVectors,
    checksum,
    collectionMeta,
    collections: colMap,
  };
}

export function writeSafetyBackupFile(
  targetPrimary: string,
  snapshot: ChromaBackupSnapshot,
  label = 'pre-migration'
): string | null {
  try {
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'safety';
    const safetyPath = `${targetPrimary}.${safeLabel}.bak`;
    const check = resolveContainedPath(safetyPath, getAllowedStoreRoots());
    if (!check.safe || !check.resolvedPath) return null;
    atomicWriteFileSync(check.resolvedPath, JSON.stringify(snapshot), false);
    return check.resolvedPath;
  } catch {
    return null;
  }
}

export function restoreCollectionsBackup(
  collections: Map<string, ChromaCollection<Record<string, unknown>>>,
  snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, unknown[]> },
  mode: 'merge' | 'replace' = 'merge',
  helpers: {
    writeSafetyBackupFile: (label: string) => string | null;
    getOrCreateCollection: (name: string, meta?: Record<string, unknown>) => ChromaCollection<Record<string, unknown>>;
    flushSync: () => void;
    onRepair?: () => void;
  }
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
  const rollbackSnapshot = buildCollectionsSnapshot(collections);
  const safetyBackupPath = mode === 'replace' ? helpers.writeSafetyBackupFile('pre-restore') : null;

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
      for (const [existingName, existingCol] of Array.from(collections.entries())) {
        if (!incomingColNames.has(existingName)) {
          if (existingName.startsWith('docs_') || existingName.startsWith('memories_neural_')) {
            collections.delete(existingName);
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

      const colMeta = snapshot?.collectionMeta
        ? (Object.getOwnPropertyDescriptor(snapshot.collectionMeta, colName)?.value as
            | NonNullable<ChromaBackupSnapshot['collectionMeta']>[string]
            | undefined)
        : undefined;
      const col = colMeta ? helpers.getOrCreateCollection(colName, colMeta) : helpers.getOrCreateCollection(colName);
      if (mode === 'replace') {
        col.clear();
      }

      const targetDim = colMeta?.expectedDimensions ?? col.expectedDimensions ?? CHROMA_VECTOR_DIMENSIONS;
      for (const rawDoc of docs) {
        if (!rawDoc || typeof rawDoc.id !== 'string') continue;
        const hasValid =
          Array.isArray(rawDoc.embedding) &&
          rawDoc.embedding.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) &&
          (targetDim === null || rawDoc.embedding.length === targetDim);

        if (!hasValid && Array.isArray(rawDoc.embedding) && rawDoc.embedding.length > 0) {
          repairsPerformed++;
          helpers.onRepair?.();
        }

        if (!hasValid && !col.allowLocalFallback) {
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

    helpers.flushSync();
    return {
      restoredCollections,
      restoredVectors,
      repairsPerformed,
      checksumVerified: validation.checksumVerified,
      safetyBackupPath,
    };
  } catch (err) {
    const rollbackColNames = new Set(Object.keys(rollbackSnapshot.collections));
    for (const curName of Array.from(collections.keys())) {
      if (!rollbackColNames.has(curName)) {
        collections.delete(curName);
      }
    }
    for (const [name, origDocs] of Object.entries(rollbackSnapshot.collections)) {
      const meta = rollbackSnapshot.collectionMeta
        ? (Object.getOwnPropertyDescriptor(rollbackSnapshot.collectionMeta, name)?.value as
            | NonNullable<ChromaBackupSnapshot['collectionMeta']>[string]
            | undefined)
        : undefined;
      const col = helpers.getOrCreateCollection(name, meta);
      col._hydrate(origDocs);
    }
    throw err;
  }
}

export function getStoreFilePayload(
  activePath: string,
  customStorePath: string | undefined,
  primaryStorePath: string,
  exportBackup: () => ChromaBackupSnapshot,
  flushSync: () => void,
  kind: 'primary' | 'backup' = 'primary'
): {
  filename: string;
  path: string;
  content: string;
} {
  flushSync();
  const primaryPath = activePath || customStorePath || primaryStorePath;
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
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- safeTargetPath validated by resolveContainedPath
    if (fs.existsSync(safeTargetPath)) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- safeTargetPath validated by resolveContainedPath
      const raw = fs.readFileSync(safeTargetPath, 'utf8');
      JSON.parse(raw);
      return { filename, path: safeTargetPath, content: raw };
    }
  } catch {
    // Fall through to self-heal
  }

  const fallbackSerialized = JSON.stringify(exportBackup(), null, 2);
  try {
    atomicWriteFileSync(safeTargetPath, fallbackSerialized);
  } catch {
    // Best-effort disk heal
  }
  return { filename, path: safeTargetPath, content: fallbackSerialized };
}

