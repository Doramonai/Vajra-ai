/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseAdmin, isSupabaseConfigured } from '../lib/supabaseAdmin.ts';
import type { CloudflareCredentials } from '../lib/cloudflareGateway.ts';
import {
  CHROMA_SCHEMA_VERSION,
  chromaDb,
  classifyEmbedderModel,
  extractDocumentUid,
  persistDocToSupabase,
  type ChromaCollection,
  type ChromaVectorDocument,
  type EmbeddingKind,
} from './chromaVectorStore.ts';
import {
  computeContentHash,
  embedTextsCascade,
  getGeminiKeyForEmbeddings,
  getNeuralEmbedderOverrideForTests,
  getNeuralMemoryCollectionName,
  getPerEmbedderMemoryCollection,
  normalizeAuthenticatedUserId,
} from './embeddings.ts';
import { consolidateUserMemories } from './memoryStore.ts';
import {
  memoriesCol,
  type DatabaseVerificationState,
  type MigrationIntegrityValidation,
  type StoredMemory,
} from './storeTypes.ts';

interface MigrationDocMetadata {
  userId?: string;
  memoryTier?: string;
  category?: string;
  contentHash?: string;
  userQuery?: string;
  aiResponse?: string;
  consolidatedCount?: number;
  importanceScore?: number;
  content?: string;
}

function isEligibleForNeuralMemoryMigration(doc: ChromaVectorDocument<StoredMemory>): boolean {
  return (
    normalizeAuthenticatedUserId(doc.metadata?.userId) !== '' &&
    doc.metadata?.memoryTier !== 'short_term' &&
    doc.metadata?.category !== 'weak_topics' &&
    Boolean((doc.text || '').trim())
  );
}

async function detectMixedEmbeddingSpaces(userId?: string): Promise<Array<{ collection: string; reason: string }>> {
  const verifiedUid = userId ? normalizeAuthenticatedUserId(userId) : '';
  const issues: Array<{ collection: string; reason: string }> = [];

  for (const colName of chromaDb.getCollectionNames()) {
    const col = chromaDb.getOrCreateCollection<MigrationDocMetadata>(colName);
    const docs = verifiedUid ? await col.getByUserAsync(verifiedUid) : col.getAll();
    if (docs.length === 0) continue;

    const dimsSeen = new Set<number>();
    const kindsSeen = new Set<string>();
    const expected = col.expectedDimensions;

    for (const d of docs) {
      if (Array.isArray(d.embedding) && d.embedding.length > 0) {
        dimsSeen.add(d.embedding.length);
      }
      if (d.embeddingKind) {
        kindsSeen.add(d.embeddingKind);
      }
      if (expected !== null && Array.isArray(d.embedding) && d.embedding.length !== expected) {
        issues.push({
          collection: colName,
          reason: `Document ${d.id} has ${d.embedding.length}-dim vector in ${expected}-dim collection`,
        });
      }
    }

    if (dimsSeen.size > 1) {
      issues.push({
        collection: colName,
        reason: `Heterogeneous vector dimensions detected (${Array.from(dimsSeen).join(', ')})`,
      });
    }
    if ((colName.startsWith('memories_neural_') || colName.startsWith('docs_')) && kindsSeen.has('lexical_hash_v2')) {
      issues.push({
        collection: colName,
        reason: 'Lexical hash vector found inside neural-only collection',
      });
    }
  }

  return issues;
}

export interface CollectionMigrationStats {
  count: number;
  embeddingKind: EmbeddingKind;
  embedderModel: string;
  embedderVersion: string;
  expectedDimensions: number | null;
  missingProvenanceCount: number;
  mismatchCount: number;
}

/**
 * Inspects migration readiness across all stored collections without mutating any data.
 */
export async function inspectMemoryMigrationStatus(userId?: string): Promise<{
  schemaVersion: number;
  totalVectors: number;
  recordsMissingMetadata: number;
  dimensionMismatches: number;
  eligibleForNeuralCount: number;
  alreadyNeuralIndexedCount: number;
  remainingNeuralEligibleCount: number;
  ineligibleCount: number;
  anonymousLegacyMemoriesCount: number;
  dimensionIsolationVerified: boolean;
  mixedEmbeddingSpaces: Array<{ collection: string; reason: string }>;
  neuralMemoryCollections: string[];
  neuralDocCollections: string[];
  collections: Record<string, CollectionMigrationStats>;
}> {
  const verifiedUid = userId ? normalizeAuthenticatedUserId(userId) : '';
  let recordsMissingMetadata = 0;
  let dimensionMismatches = 0;
  const collectionsMap = new Map<string, CollectionMigrationStats>();
  const neuralMemoryCollections: string[] = [];
  const neuralDocCollections: string[] = [];

  for (const colName of chromaDb.getCollectionNames()) {
    const col = chromaDb.getOrCreateCollection<MigrationDocMetadata>(colName);
    const docs = verifiedUid ? await col.getByUserAsync(verifiedUid) : col.getAll();
    let missing = 0;
    let mismatch = 0;
    for (const d of docs) {
      if (!d.embeddingModel || !d.embeddingVersion || !d.embeddingKind) missing++;
      if (colName === 'memories' && (!d.metadata?.memoryTier || !d.metadata?.contentHash)) missing++;
      if (colName === 'messages' && (!d.metadata?.memoryTier || !d.metadata?.contentHash)) missing++;
      if (colName === 'live_memories' && (!d.metadata?.memoryTier || !d.metadata?.contentHash)) missing++;
      if (colName === 'document_artifacts' && !d.metadata?.contentHash) missing++;
      if (d.dimensionMismatch) mismatch++;
    }
    recordsMissingMetadata += missing;
    dimensionMismatches += mismatch;
    if (colName.startsWith('memories_neural_')) neuralMemoryCollections.push(colName);
    if (colName.startsWith('docs_')) neuralDocCollections.push(colName);
    const meta = col.getMeta();
    collectionsMap.set(colName, {
      count: docs.length,
      embeddingKind: meta.embeddingKind,
      embedderModel: meta.embedderModel,
      embedderVersion: meta.embedderVersion,
      expectedDimensions: meta.expectedDimensions,
      missingProvenanceCount: missing,
      mismatchCount: mismatch,
    });
  }

  const allMemories = verifiedUid ? await memoriesCol.getByUserAsync(verifiedUid) : memoriesCol.getAll();
  const eligibleDocs = allMemories.filter(isEligibleForNeuralMemoryMigration);
  const ineligibleCount = allMemories.length - eligibleDocs.length;
  const anonymousLegacyMemoriesCount = allMemories.filter(
    (d) => normalizeAuthenticatedUserId(d.metadata?.userId) === ''
  ).length;

  const indexedIds = new Set<string>();
  for (const ncName of neuralMemoryCollections) {
    const nc = chromaDb.getOrCreateCollection<StoredMemory>(ncName, { allowLocalFallback: false });
    const nDocs = verifiedUid ? await nc.getByUserAsync(verifiedUid) : nc.getAll();
    for (const nd of nDocs) {
      if (!nd.dimensionMismatch && Array.isArray(nd.embedding) && nd.embedding.length > 0) {
        indexedIds.add(nd.id);
      }
    }
  }
  const alreadyNeuralIndexedCount = eligibleDocs.filter((d) => indexedIds.has(d.id)).length;
  const remainingNeuralEligibleCount = Math.max(0, eligibleDocs.length - alreadyNeuralIndexedCount);
  const mixedEmbeddingSpaces = await detectMixedEmbeddingSpaces(verifiedUid || undefined);

  return {
    schemaVersion: CHROMA_SCHEMA_VERSION,
    totalVectors: chromaDb.countTotalVectors(),
    recordsMissingMetadata,
    dimensionMismatches,
    eligibleForNeuralCount: eligibleDocs.length,
    alreadyNeuralIndexedCount,
    remainingNeuralEligibleCount,
    ineligibleCount,
    anonymousLegacyMemoriesCount,
    dimensionIsolationVerified: dimensionMismatches === 0 && mixedEmbeddingSpaces.length === 0,
    mixedEmbeddingSpaces,
    neuralMemoryCollections,
    neuralDocCollections,
    collections: Object.fromEntries(collectionsMap),
  };
}

/**
 * Non-destructive Migration Engine for existing memory records.
 */
export async function migrateMemoryStore(options: {
  dryRun?: boolean;
  userId?: string;
  reembedMissingNeural?: boolean;
  targetEmbedder?: string;
  consolidateDuplicates?: boolean;
  geminiKey?: string;
  nvidiaKey?: string;
  cfCreds?: CloudflareCredentials;
} = {}): Promise<{
  ok: boolean;
  partialSuccess: boolean;
  dryRun: boolean;
  safetyBackupPath: string | null;
  eligibleCount: number;
  migratedMetadataCount: number;
  neuralMemoriesIndexed: number;
  skippedAlreadyIndexed: number;
  skippedIneligible: number;
  failedCount: number;
  remainingCount: number;
  duplicatesConsolidated: number;
  targetNeuralEmbedder: string | null;
  rolledBack: boolean;
  errors: string[];
  failedRecordIds: string[];
  integrityValidation: MigrationIntegrityValidation;
}> {
  const dryRun = Boolean(options.dryRun);
  const filterUid = options.userId ? normalizeAuthenticatedUserId(options.userId) : '';
  if (options.userId && !filterUid) {
    throw new Error('Invalid authenticated userId supplied for migration');
  }

  return chromaDb.withWriteLock(filterUid ? `user:${filterUid}:migrate` : '__global__:migrate', async () => {
    const rollbackSnapshot = dryRun ? null : chromaDb.exportBackup();
    const safetyBackupPath = dryRun ? null : chromaDb.writeSafetyBackupFile('pre-migration');

    let migratedMetadataCount = 0;
    let neuralMemoriesIndexed = 0;
    let duplicatesConsolidated = 0;
    let targetNeuralEmbedder: string | null = options.targetEmbedder?.trim() || null;
    let eligibleCount = 0;
    let skippedAlreadyIndexed = 0;
    let skippedIneligible = 0;
    let failedCount = 0;
    let remainingCount = 0;
    const errors: string[] = [];
    const failedRecordIds: string[] = [];
    const indexedPairsForValidation: Array<{ id: string; userId: string; colName: string }> = [];

    const pushError = (msg: string) => {
      const cleaned = msg.trim().slice(0, 260);
      if (cleaned && errors.length < 20 && !errors.includes(cleaned)) {
        errors.push(cleaned);
      }
    };
    const pushFailedId = (id: string) => {
      if (id && failedRecordIds.length < 50 && !failedRecordIds.includes(id)) {
        failedRecordIds.push(id);
      }
    };

    try {
      for (const colName of chromaDb.getCollectionNames()) {
        const col = chromaDb.getOrCreateCollection<MigrationDocMetadata>(colName);
        const docs = filterUid ? await col.getByUserAsync(filterUid) : col.getAll();
        const colMeta = col.getMeta();

        for (const [idx, d] of docs.entries()) {
          const actualDims = Array.isArray(d.embedding) ? d.embedding.length : 0;
          const prov = classifyEmbedderModel(d.embeddingModel || colMeta.embedderModel, actualDims || undefined);
          let needsPatch = false;
          const metaPatch: Partial<MigrationDocMetadata> = {};

          if (!d.embeddingModel || !d.embeddingVersion || !d.embeddingKind) {
            needsPatch = true;
          }
          if (colName === 'messages' && (!d.metadata?.memoryTier || !d.metadata?.contentHash)) {
            metaPatch.memoryTier = 'short_term';
            metaPatch.contentHash = d.metadata?.contentHash || computeContentHash(d.text || '');
            needsPatch = true;
          } else if (colName === 'memories' && (!d.metadata?.memoryTier || !d.metadata?.contentHash)) {
            metaPatch.memoryTier = 'long_term';
            metaPatch.contentHash =
              d.metadata?.contentHash ||
              computeContentHash(`${d.metadata?.userQuery || ''}\n${d.metadata?.aiResponse || ''}`);
            metaPatch.consolidatedCount = d.metadata?.consolidatedCount || 1;
            metaPatch.importanceScore = d.metadata?.importanceScore ?? 0.6;
            needsPatch = true;
          } else if (colName === 'live_memories' && (!d.metadata?.memoryTier || !d.metadata?.contentHash)) {
            metaPatch.memoryTier = 'long_term';
            metaPatch.contentHash = d.metadata?.contentHash || computeContentHash(d.text || '');
            needsPatch = true;
          } else if (colName === 'document_artifacts' && !d.metadata?.contentHash) {
            metaPatch.contentHash = computeContentHash(d.metadata?.content || d.text || '');
            needsPatch = true;
          }

          if (needsPatch) {
            migratedMetadataCount++;
            if (!dryRun) {
              d.embeddingModel = d.embeddingModel || prov.embeddingModel;
              d.embeddingVersion = d.embeddingVersion || prov.embeddingVersion;
              d.embeddingKind = d.embeddingKind || prov.embeddingKind;
              d.embeddingDimensions = d.embeddingDimensions || actualDims || prov.embeddingDimensions;
              if (Object.keys(metaPatch).length > 0) {
                d.metadata = { ...(d.metadata || {}), ...metaPatch };
              }
              const docUid = extractDocumentUid(d.metadata);
              if (docUid) {
                await persistDocToSupabase(colName, d, docUid);
              }
            }
          }

          if (idx > 0 && idx % 100 === 0) {
            await new Promise<void>((r) => setImmediate(r));
          }
        }
      }

      if (options.consolidateDuplicates) {
        const userIdsToConsolidate = filterUid
          ? [filterUid]
          : Array.from(
              new Set(
                memoriesCol
                  .getAll()
                  .map((d) => normalizeAuthenticatedUserId(d.metadata?.userId))
                  .filter(Boolean)
              )
            );
        for (const uid of userIdsToConsolidate) {
          const res = await consolidateUserMemories(uid, { dryRun });
          duplicatesConsolidated += dryRun ? res.duplicatesDetected : res.consolidatedRemoved;
        }
      }

      if (options.reembedMissingNeural) {
        const allScopedMems = filterUid ? await memoriesCol.getByUserAsync(filterUid) : memoriesCol.getAll();
        const memDocs = allScopedMems.filter(isEligibleForNeuralMemoryMigration);
        eligibleCount = memDocs.length;
        skippedIneligible = Math.max(0, allScopedMems.length - eligibleCount);

        const existingColNames = new Set(chromaDb.getCollectionNames());
        const isAlreadyInCollection = (colName: string, docId: string): boolean => {
          if (!existingColNames.has(colName)) return false;
          const col = chromaDb.getOrCreateCollection<StoredMemory>(colName, { allowLocalFallback: false });
          const found = col.get(docId);
          return Boolean(
            found &&
              !found.dimensionMismatch &&
              Array.isArray(found.embedding) &&
              found.embedding.length > 0 &&
              (col.expectedDimensions === null || found.embedding.length === col.expectedDimensions)
          );
        };

        const isAlreadyIndexed = (docId: string, activeNeuralCol?: ChromaCollection<StoredMemory>): boolean => {
          if (activeNeuralCol) {
            const found = activeNeuralCol.get(docId);
            return Boolean(
              found &&
                !found.dimensionMismatch &&
                Array.isArray(found.embedding) &&
                found.embedding.length > 0 &&
                (activeNeuralCol.expectedDimensions === null ||
                  found.embedding.length === activeNeuralCol.expectedDimensions)
            );
          }
          if (targetNeuralEmbedder) {
            return isAlreadyInCollection(getNeuralMemoryCollectionName(targetNeuralEmbedder), docId);
          }
          for (const colName of existingColNames) {
            if (colName.startsWith('memories_neural_') && isAlreadyInCollection(colName, docId)) {
              return true;
            }
          }
          return false;
        };

        const pendingDocs: ChromaVectorDocument<StoredMemory>[] = [];
        for (const doc of memDocs) {
          if (isAlreadyIndexed(doc.id)) {
            skippedAlreadyIndexed++;
          } else {
            pendingDocs.push(doc);
          }
        }

        if (dryRun) {
          remainingCount = pendingDocs.length;
        } else {
          const isGeminiTarget = !targetNeuralEmbedder || targetNeuralEmbedder.startsWith('gemini-');
          if (isGeminiTarget && !getGeminiKeyForEmbeddings(options.geminiKey) && !getNeuralEmbedderOverrideForTests()) {
            failedCount += pendingDocs.length;
            for (const p of pendingDocs) pushFailedId(p.id);
            pushError('Neural migration halted: GEMINI_API_KEY is missing or unconfigured. Cannot generate dense neural vectors.');
            remainingCount = pendingDocs.length;
            return {
              ok: false,
              partialSuccess: false,
              dryRun,
              safetyBackupPath,
              eligibleCount,
              migratedMetadataCount,
              neuralMemoriesIndexed: 0,
              skippedAlreadyIndexed,
              skippedIneligible,
              failedCount,
              remainingCount,
              rolledBack: false,
              errors,
              failedRecordIds,
              duplicatesConsolidated,
              targetNeuralEmbedder,
              integrityValidation: {
                passed: false,
                checkedCollections: 0,
                totalVectorsVerified: 0,
                dimensionMismatches: 0,
                mixedEmbeddingSpaces: 0,
                missingProvenanceRemaining: 0,
                ownerPreservedCount: 0,
                idPreservedCount: 0,
                details: ['GEMINI_API_KEY missing'],
              },
            };
          }

          const BATCH_SIZE = 16;
          let resolvedNeuralCol: ChromaCollection<StoredMemory> | undefined;
          let cursor = 0;

          while (cursor < pendingDocs.length) {
            const batch: ChromaVectorDocument<StoredMemory>[] = [];
            while (cursor < pendingDocs.length && batch.length < BATCH_SIZE) {
              const candidate = pendingDocs.at(cursor++);
              if (!candidate) break;
              if (resolvedNeuralCol && isAlreadyIndexed(candidate.id, resolvedNeuralCol)) {
                skippedAlreadyIndexed++;
                continue;
              }
              batch.push(candidate);
            }

            if (batch.length === 0) break;

            let dense: Awaited<ReturnType<typeof embedTextsCascade>> = null;
            let batchErr = '';
            const MAX_BATCH_ATTEMPTS = 3;
            for (let attempt = 1; attempt <= MAX_BATCH_ATTEMPTS; attempt++) {
              try {
                dense = await embedTextsCascade(
                  batch.map((d) => d.text),
                  {
                    geminiKey: options.geminiKey,
                    nvidiaKey: options.nvidiaKey,
                    cfCreds: options.cfCreds,
                    inputType: 'passage',
                    targetEmbedder: targetNeuralEmbedder || undefined,
                  }
                );
                if (dense && Array.isArray(dense.vectors) && dense.vectors.length === batch.length) {
                  batchErr = '';
                  break;
                }
              } catch (err: unknown) {
                const errObj = err as { message?: string; status?: number };
                batchErr = errObj?.message || String(err);
                const isRetryable =
                  /429|503|rate limit|resource_exhausted|timeout/i.test(batchErr) ||
                  errObj?.status === 429 ||
                  errObj?.status === 503;
                if (isRetryable && attempt < MAX_BATCH_ATTEMPTS) {
                  const backoffMs = Math.min(2000, 100 * Math.pow(2, attempt - 1));
                  await new Promise((r) => setTimeout(r, backoffMs));
                  continue;
                }
                break;
              }
            }

            if (!dense || !Array.isArray(dense.vectors) || dense.vectors.length !== batch.length) {
              failedCount += batch.length;
              for (const bDoc of batch) pushFailedId(bDoc.id);
              pushError(
                batchErr ||
                  `Embedding provider unavailable or rate-limited (${dense?.vectors?.length ?? 0}/${batch.length} vectors returned)`
              );
              break;
            }

            targetNeuralEmbedder = dense.modelId;
            const neuralCol = getPerEmbedderMemoryCollection(dense.modelId, dense.dimensions);
            resolvedNeuralCol = neuralCol;
            existingColNames.add(neuralCol.name);

            for (const [i, orig] of batch.entries()) {
              const vec = dense.vectors.at(i);
              if (!Array.isArray(vec) || vec.length === 0 || vec.length !== dense.dimensions) {
                failedCount++;
                pushFailedId(orig.id);
                pushError(`Invalid embedding dimension (${vec?.length ?? 0} vs expected ${dense.dimensions}) for ${orig.id}`);
                continue;
              }
              if (neuralCol.expectedDimensions !== null && vec.length !== neuralCol.expectedDimensions) {
                failedCount++;
                pushFailedId(orig.id);
                pushError(
                  `Dimension isolation block: vector (${vec.length}d) does not match ${neuralCol.name} (${neuralCol.expectedDimensions}d)`
                );
                continue;
              }
              if (isAlreadyIndexed(orig.id, neuralCol)) {
                skippedAlreadyIndexed++;
                continue;
              }

              try {
                await neuralCol.upsertAsync({
                  id: orig.id,
                  text: orig.text,
                  metadata: {
                    ...orig.metadata,
                    embeddingModel: dense.modelId,
                    embeddingVersion: dense.embeddingVersion,
                    embeddingKind: 'neural_dense',
                  },
                  embedding: vec,
                  embeddingModel: dense.modelId,
                  embeddingVersion: dense.embeddingVersion,
                });
                neuralMemoriesIndexed++;
                indexedPairsForValidation.push({
                  id: orig.id,
                  userId: String(orig.metadata?.userId || ''),
                  colName: neuralCol.name,
                });
              } catch (upsertErr: unknown) {
                failedCount++;
                pushFailedId(orig.id);
                const msg = upsertErr instanceof Error ? upsertErr.message : `Failed to store neural record ${orig.id}`;
                pushError(msg);
              }
            }

            if (cursor < pendingDocs.length) {
              await new Promise<void>((r) => setImmediate(r));
            }
          }

          remainingCount = Math.max(0, eligibleCount - skippedAlreadyIndexed - neuralMemoriesIndexed);
        }
      }

      const statusPost = await inspectMemoryMigrationStatus(filterUid || undefined);
      const integrityDetails: string[] = [];
      let ownerPreservedCount = 0;
      let idPreservedCount = 0;
      let ownerMismatchDetected = false;

      for (const pair of indexedPairsForValidation) {
        const orig = memoriesCol.get(pair.id);
        const neuralDoc = chromaDb
          .getOrCreateCollection<StoredMemory>(pair.colName, { allowLocalFallback: false })
          .get(pair.id);
        if (orig && neuralDoc) {
          idPreservedCount++;
          if (orig.metadata?.userId === pair.userId && neuralDoc.metadata?.userId === pair.userId) {
            ownerPreservedCount++;
          } else {
            ownerMismatchDetected = true;
            integrityDetails.push(`Ownership mismatch on migrated record ${pair.id}`);
          }
        } else {
          integrityDetails.push(`Missing post-migration record pair for ${pair.id}`);
        }
      }

      if (statusPost.mixedEmbeddingSpaces.length > 0) {
        for (const m of statusPost.mixedEmbeddingSpaces.slice(0, 5)) {
          integrityDetails.push(`${m.collection}: ${m.reason}`);
        }
      }

      const validationPassed =
        !ownerMismatchDetected &&
        statusPost.mixedEmbeddingSpaces.length === 0 &&
        (dryRun || statusPost.recordsMissingMetadata === 0) &&
        indexedPairsForValidation.length === idPreservedCount;

      const integrityValidation: MigrationIntegrityValidation = {
        passed: validationPassed,
        checkedCollections: Object.keys(statusPost.collections).length,
        totalVectorsVerified: statusPost.totalVectors,
        dimensionMismatches: statusPost.dimensionMismatches,
        mixedEmbeddingSpaces: statusPost.mixedEmbeddingSpaces.length,
        missingProvenanceRemaining: statusPost.recordsMissingMetadata,
        ownerPreservedCount,
        idPreservedCount,
        details: integrityDetails,
      };

      if (!dryRun && (ownerMismatchDetected || statusPost.mixedEmbeddingSpaces.length > 0)) {
        if (rollbackSnapshot) {
          chromaDb.restoreBackup(rollbackSnapshot, 'replace');
          chromaDb.flushSync();
        }
        pushError('Post-migration integrity validation failed; rolled back changes safely.');
        return {
          ok: false,
          partialSuccess: false,
          dryRun,
          safetyBackupPath,
          eligibleCount,
          migratedMetadataCount: 0,
          neuralMemoriesIndexed: 0,
          skippedAlreadyIndexed: 0,
          skippedIneligible,
          failedCount: Math.max(1, eligibleCount),
          remainingCount: eligibleCount,
          duplicatesConsolidated: 0,
          targetNeuralEmbedder,
          rolledBack: true,
          errors,
          failedRecordIds,
          integrityValidation: { ...integrityValidation, passed: false },
        };
      }

      if (!dryRun) {
        chromaDb.flushSync();
      }

      const ok = dryRun ? true : failedCount === 0 && remainingCount === 0 && integrityValidation.passed;
      const partialSuccess =
        !ok && (migratedMetadataCount > 0 || neuralMemoriesIndexed > 0 || duplicatesConsolidated > 0);

      return {
        ok,
        partialSuccess,
        dryRun,
        safetyBackupPath,
        eligibleCount,
        migratedMetadataCount,
        neuralMemoriesIndexed,
        skippedAlreadyIndexed,
        skippedIneligible,
        failedCount,
        remainingCount,
        duplicatesConsolidated,
        targetNeuralEmbedder,
        rolledBack: false,
        errors,
        failedRecordIds,
        integrityValidation,
      };
    } catch (err: unknown) {
      if (!dryRun && rollbackSnapshot) {
        try {
          chromaDb.restoreBackup(rollbackSnapshot, 'replace');
          chromaDb.flushSync();
        } catch {
          // rollback best effort
        }
      }
      const errMsg = err instanceof Error ? err.message : String(err) || 'Migration aborted due to unexpected error';
      pushError(errMsg);
      const statusFallback = await inspectMemoryMigrationStatus(filterUid || undefined);
      return {
        ok: false,
        partialSuccess: false,
        dryRun,
        safetyBackupPath,
        eligibleCount,
        migratedMetadataCount: dryRun ? migratedMetadataCount : 0,
        neuralMemoriesIndexed: dryRun ? neuralMemoriesIndexed : 0,
        skippedAlreadyIndexed,
        skippedIneligible,
        failedCount: Math.max(1, eligibleCount || 1),
        remainingCount: eligibleCount,
        duplicatesConsolidated: 0,
        targetNeuralEmbedder,
        rolledBack: !dryRun,
        errors,
        failedRecordIds,
        integrityValidation: {
          passed: false,
          checkedCollections: Object.keys(statusFallback.collections).length,
          totalVectorsVerified: statusFallback.totalVectors,
          dimensionMismatches: statusFallback.dimensionMismatches,
          mixedEmbeddingSpaces: statusFallback.mixedEmbeddingSpaces.length,
          missingProvenanceRemaining: statusFallback.recordsMissingMetadata,
          ownerPreservedCount: 0,
          idPreservedCount: 0,
          details: [errMsg],
        },
      };
    }
  });
}

interface SupabaseProbeQuery {
  limit?: (count: number) => Promise<{ error?: { message: string } | null }> | SupabaseProbeQuery;
  then?: PromiseLike<{ error?: { message: string } | null }>['then'];
}

/**
 * Genuine non-destructive database health check verifying Supabase SQL (if configured)
 * and local Chroma vector persistence without lying about availability.
 */
export async function checkDatabaseHealth() {
  const t0 = Date.now();
  const totalVectors = chromaDb.countTotalVectors();
  const telemetry = chromaDb.getPersistenceTelemetry();
  const persistPath = chromaDb.getPersistPath();

  let localReadable = false;
  let localWritable = false;
  try {
    const dir = path.dirname(persistPath);
    let checkedPersist = false;
    try {
      fs.accessSync(persistPath, fs.constants.R_OK);
      localReadable = true;
      checkedPersist = true;
    } catch {
      // fall back to checking directory readability
    }
    if (!checkedPersist) {
      fs.accessSync(dir, fs.constants.R_OK);
      localReadable = true;
    }
    fs.accessSync(dir, fs.constants.W_OK);
    localWritable = true;
  } catch {
    localReadable = false;
    localWritable = false;
  }

  const supabaseConfigured = isSupabaseConfigured();
  const client = getSupabaseAdmin();
  const supabaseStates: DatabaseVerificationState[] = [];
  let supabaseState: DatabaseVerificationState = 'UNAVAILABLE';
  let supabaseConnectionVerified = false;
  let supabaseReadVerified = false;
  let supabaseSchemaVerified = false;
  const supabaseWriteVerified = Boolean(telemetry.supabaseWriteVerified);
  let supabaseError: string | null = telemetry.supabaseLastError || null;

  if (supabaseConfigured && client) {
    supabaseStates.push('CLIENT_CONFIGURED');
    try {
      let vmQuery = client.from('vector_memories').select('id') as unknown as SupabaseProbeQuery;
      if (typeof vmQuery.limit === 'function') {
        vmQuery = vmQuery.limit(1) as SupabaseProbeQuery;
      }
      const vmRes = await (vmQuery as unknown as Promise<{ error?: { message: string } | null }>);
      if (vmRes?.error) {
        throw new Error(`vector_memories probe failed: ${vmRes.error.message}`);
      }

      let upsQuery = client.from('user_provider_settings').select('uid') as unknown as SupabaseProbeQuery;
      if (typeof upsQuery.limit === 'function') {
        upsQuery = upsQuery.limit(1) as SupabaseProbeQuery;
      }
      const upsRes = await (upsQuery as unknown as Promise<{ error?: { message: string } | null }>);
      if (upsRes?.error) {
        throw new Error(`user_provider_settings probe failed: ${upsRes.error.message}`);
      }

      supabaseConnectionVerified = true;
      supabaseReadVerified = true;
      supabaseSchemaVerified = true;
      supabaseStates.push('CONNECTION_VERIFIED', 'READ_VERIFIED', 'SCHEMA_VERIFIED');
      if (supabaseWriteVerified && !telemetry.supabaseLastError) {
        supabaseStates.push('WRITE_VERIFIED');
        supabaseState = 'WRITE_VERIFIED';
      } else if (telemetry.supabaseLastError) {
        supabaseStates.push('DEGRADED');
        supabaseState = 'DEGRADED';
      } else {
        supabaseState = 'SCHEMA_VERIFIED';
      }
    } catch (err: unknown) {
      supabaseError = err instanceof Error ? err.message : String(err);
      supabaseState = 'DEGRADED';
      supabaseStates.push('DEGRADED');
    }
  } else {
    supabaseStates.push('UNAVAILABLE');
  }

  const localHealthy = localReadable && !telemetry.lastWriteError;
  const localState: DatabaseVerificationState =
    localHealthy && localWritable
      ? telemetry.lastPersistedAt
        ? 'WRITE_VERIFIED'
        : 'READ_VERIFIED'
      : localReadable
      ? 'DEGRADED'
      : 'UNAVAILABLE';

  const strictSupabase = process.env.STRICT_SUPABASE_DURABILITY === 'true';
  const available = strictSupabase
    ? supabaseConnectionVerified && supabaseReadVerified && !supabaseError
    : Boolean(supabaseConnectionVerified || localHealthy);

  const overallState: DatabaseVerificationState =
    supabaseConfigured
      ? supabaseState
      : localState;

  return {
    available,
    state: overallState,
    states: supabaseConfigured ? supabaseStates : [localState],
    mode: 'chroma_vector_db' as const,
    engine: 'Chroma Vector DB v3 (Hybrid Neural + Lexical Persistent RAG Engine)',
    totalVectors,
    collections: chromaDb.getCollectionNames(),
    collectionCounts: chromaDb.getCollectionCounts(),
    supabaseHealth: {
      configured: supabaseConfigured,
      state: supabaseState,
      states: supabaseStates,
      connectionVerified: supabaseConnectionVerified,
      readVerified: supabaseReadVerified,
      writeVerified: supabaseWriteVerified,
      schemaVerified: supabaseSchemaVerified,
      error: supabaseError,
    },
    localStoreHealth: {
      state: localState,
      readable: localReadable,
      writable: localWritable,
      path: persistPath,
      totalVectors,
      lastWriteError: telemetry.lastWriteError,
    },
    ...telemetry,
    latencyMs: Date.now() - t0,
  };
}
