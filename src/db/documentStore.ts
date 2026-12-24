/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  CHROMA_VECTOR_DIMENSIONS,
  chromaDb,
  tokenizeText,
  type ChromaCollection,
  type ChromaVectorDocument,
  type EmbeddingKind,
} from './chromaVectorStore.ts';
import { rerankWithNvidiaNim, resolveNvidiaApiKey } from '../lib/nvidiaGateway.ts';
import {
  rerankWithCloudflare,
  resolveCloudflareCredentials,
  type CloudflareCredentials,
} from '../lib/cloudflareGateway.ts';
import {
  EMBEDDER_COLLECTION_MAP,
  computeContentHash,
  embedTextsCascade,
  getPerEmbedderCollection,
  isStrictUserOwner,
  normalizeAuthenticatedUserId,
} from './embeddings.ts';
import { getLongTermPersistentMemory } from './memoryStore.ts';
import {
  artifactsCol,
  sessionFilesCol,
  type SessionFileRecord,
  type StoredDocumentArtifact,
  type StoredMemory,
  type StructuredChunk,
} from './storeTypes.ts';

/**
 * Structure- and sentence-aware document chunker.
 * Preserves Markdown section headings as context and avoids mid-sentence cuts.
 */
export function splitDocumentIntoSemanticChunks(
  text: string,
  chunkSize?: number,
  overlap?: number,
  maxChunks?: number
): string[];
export function splitDocumentIntoSemanticChunks(
  text: string,
  chunkSize: number,
  overlap: number,
  maxChunks: number,
  detailed: true
): StructuredChunk[];
export function splitDocumentIntoSemanticChunks(
  text: string,
  chunkSize = 1100,
  overlap = 160,
  maxChunks = 200,
  detailed = false
): string[] | StructuredChunk[] {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= chunkSize) {
    const firstHeading = normalized.match(/^#{1,4}\s+(.+)$/m)?.[1]?.trim();
    return detailed
      ? [{ text: normalized, sectionHeading: firstHeading, charStart: 0, charEnd: normalized.length }]
      : [normalized];
  }

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: StructuredChunk[] = [];
  let buffer = '';
  let currentHeading: string | undefined;
  let bufferHeading: string | undefined;
  let cursorOffset = 0;
  let bufferStart = 0;

  const pushChunk = (raw: string, start: number, heading?: string) => {
    const trimmed = raw.trim();
    if (trimmed && chunks.length < maxChunks) {
      chunks.push({
        text: trimmed,
        sectionHeading: heading,
        charStart: start,
        charEnd: start + trimmed.length,
      });
    }
  };

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) {
      cursorOffset += para.length + 2;
      continue;
    }

    const headingMatch = p.match(/^#{1,4}\s+([^\n]+)/m);
    const paraHeading = headingMatch ? headingMatch[1].trim().slice(0, 140) : undefined;
    if (paraHeading) {
      currentHeading = paraHeading;
    }

    if (buffer.length + p.length + 2 <= chunkSize) {
      if (!buffer) {
        bufferStart = cursorOffset;
        bufferHeading = currentHeading;
      }
      buffer = buffer ? `${buffer}\n\n${p}` : p;
    } else {
      if (buffer) {
        pushChunk(buffer, bufferStart, bufferHeading);
        const tailOverlap = buffer.slice(Math.max(0, buffer.length - overlap));
        if (tailOverlap.length + p.length + 2 <= chunkSize) {
          bufferStart = Math.max(0, cursorOffset - tailOverlap.length);
          bufferHeading = currentHeading;
          buffer = `${tailOverlap}\n\n${p}`;
          cursorOffset += para.length + 2;
          continue;
        }
      }

      if (p.length > chunkSize) {
        const sentences = p.split(/(?<=[.!?।])\s+/);
        let sentBuf = '';
        let sentStart = cursorOffset;
        for (const sent of sentences) {
          if (sentBuf.length + sent.length + 1 <= chunkSize) {
            sentBuf = sentBuf ? `${sentBuf} ${sent}` : sent;
          } else {
            if (sentBuf) {
              pushChunk(sentBuf, sentStart, currentHeading);
              sentStart += sentBuf.length;
            }
            if (sent.length > chunkSize) {
              let pos = 0;
              while (pos < sent.length && chunks.length < maxChunks) {
                pushChunk(sent.slice(pos, pos + chunkSize), sentStart + pos, currentHeading);
                pos += Math.max(200, chunkSize - overlap);
              }
              sentBuf = '';
            } else {
              sentBuf = sent;
            }
          }
          if (chunks.length >= maxChunks) break;
        }
        if (sentBuf && chunks.length < maxChunks) {
          pushChunk(sentBuf, sentStart, currentHeading);
        }
        buffer = '';
        bufferHeading = undefined;
      } else {
        bufferStart = cursorOffset;
        bufferHeading = currentHeading;
        buffer = p;
      }
    }
    cursorOffset += para.length + 2;
    if (chunks.length >= maxChunks) break;
  }

  if (buffer && chunks.length < maxChunks) {
    pushChunk(buffer, bufferStart, bufferHeading ?? currentHeading);
  }

  return detailed ? chunks : chunks.map((c) => c.text);
}

/**
 * Indexes an uploaded book/PDF/document OR analyzed/generated/edited image into ChromaDB
 * as searchable multi-chunk artifacts scoped to userId & sessionId.
 */
export async function archiveDocumentArtifact(input: {
  userId: string;
  sessionId: string;
  conversationId?: string;
  artifactType: 'book_document' | 'image_analysis' | 'generated_image' | 'edited_image';
  fileName: string;
  content: string;
  geminiKey?: string;
  nvidiaKey?: string;
  cfCreds?: CloudflareCredentials;
  multimodalInlineParts?: Array<{ mimeType: string; data: string }>;
}): Promise<{
  chunksStored: number;
  neuralChunksIndexed: number;
  embedderModel: string;
  embeddingKind: EmbeddingKind;
  vectorDimensions: number;
  contentHash: string;
  deduplicated?: boolean;
}> {
  const cleanContent = (input.content || '').trim();
  const contentHash = computeContentHash(cleanContent);
  if (!cleanContent) {
    return {
      chunksStored: 0,
      neuralChunksIndexed: 0,
      embedderModel: BASELINE_EMBEDDER_MODEL,
      embeddingKind: 'lexical_hash_v2',
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      contentHash,
    };
  }

  const uid = normalizeAuthenticatedUserId(input.userId);
  if (!uid) {
    return {
      chunksStored: 0,
      neuralChunksIndexed: 0,
      embedderModel: BASELINE_EMBEDDER_MODEL,
      embeddingKind: 'lexical_hash_v2',
      vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
      contentHash,
    };
  }

  return chromaDb.withWriteLock(`user:${uid}:doc:${input.conversationId || input.sessionId || 'session-default'}`, async () => {
    const convId = input.conversationId || input.sessionId || 'session-default';
    const safeName = (
      input.fileName ||
      (input.artifactType === 'book_document' ? 'uploaded-document.txt' : 'uploaded-image.png')
    ).slice(0, 140);

    const existingForFile = (await artifactsCol.getByUserSessionAsync(uid, convId))
      .filter((d) => d.metadata.fileName === safeName && d.metadata.artifactType === input.artifactType);
    if (existingForFile.length > 0 && existingForFile[0].metadata.contentHash === contentHash) {
      return {
        chunksStored: existingForFile.length,
        neuralChunksIndexed: existingForFile.filter((d) => d.embeddingKind === 'neural_dense').length,
        embedderModel: existingForFile[0].embeddingModel || BASELINE_EMBEDDER_MODEL,
        embeddingKind: existingForFile[0].embeddingKind || 'lexical_hash_v2',
        vectorDimensions: existingForFile[0].embeddingDimensions || CHROMA_VECTOR_DIMENSIONS,
        contentHash,
        deduplicated: true,
      };
    }

    if (existingForFile.length > 0 && input.artifactType === 'book_document') {
      const replacePred = (d: ChromaVectorDocument<StoredDocumentArtifact>) =>
        isStrictUserOwner(uid, d.metadata.userId) &&
        (d.metadata.conversationId === convId || d.metadata.sessionId === convId) &&
        d.metadata.fileName === safeName &&
        d.metadata.artifactType === 'book_document';
      await artifactsCol.deleteByUserAsync(uid, replacePred);
      for (const colName of chromaDb.getCollectionNames()) {
        if (colName.startsWith('docs_')) {
          await chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, { allowLocalFallback: false }).deleteByUserAsync(uid, replacePred);
        }
      }
    }

    const now = new Date().toISOString();
    const baseId = `art-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const structuredChunks = splitDocumentIntoSemanticChunks(cleanContent, 1100, 160, 200, true);
    if (structuredChunks.length === 0) {
      return {
        chunksStored: 0,
        neuralChunksIndexed: 0,
        embedderModel: BASELINE_EMBEDDER_MODEL,
        embeddingKind: 'lexical_hash_v2',
        vectorDimensions: CHROMA_VECTOR_DIMENSIONS,
        contentHash,
      };
    }

    const extractKw = (txt: string) =>
      txt
        .toLowerCase()
        .replace(/[^\w\s\u0900-\u097F]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
        .slice(0, 18)
        .join(' ');

    const chunkPayloads = structuredChunks.map((chunk, i) => {
      const headingPrefix = chunk.sectionHeading ? ` | Section: ${chunk.sectionHeading}` : '';
      const header = `[${input.artifactType.toUpperCase()} | Conversation: ${convId} | File: ${safeName}${headingPrefix} | Chunk ${i + 1}/${structuredChunks.length}]`;
      const id = `${baseId}-c${i}`;
      return {
        id,
        fullText: `${header}\n${chunk.text}`,
        metadata: {
          id,
          userId: uid,
          sessionId: convId,
          conversationId: convId,
          artifactType: input.artifactType,
          fileName: safeName,
          chunkIndex: i,
          totalChunks: structuredChunks.length,
          content: chunk.text,
          keywords: extractKw(`${safeName} ${chunk.sectionHeading || ''} ${chunk.text}`),
          sectionHeading: chunk.sectionHeading,
          charStart: chunk.charStart,
          charEnd: chunk.charEnd,
          contentHash,
          embeddingModel: BASELINE_EMBEDDER_MODEL,
          embeddingVersion: BASELINE_EMBEDDER_VERSION,
          embeddingKind: 'lexical_hash_v2' as EmbeddingKind,
          createdAt: now,
        } as StoredDocumentArtifact,
      };
    });

    for (const item of chunkPayloads) {
      await artifactsCol.upsertAsync({
        id: item.id,
        text: item.fullText,
        metadata: item.metadata,
      });
    }

    let usedEmbedder = BASELINE_EMBEDDER_MODEL;
    let usedKind: EmbeddingKind = 'lexical_hash_v2';
    let usedDims = CHROMA_VECTOR_DIMENSIONS;
    let neuralChunksIndexed = 0;

    try {
      const BATCH_SIZE = 16;
      for (let start = 0; start < chunkPayloads.length; start += BATCH_SIZE) {
        const batch = chunkPayloads.slice(start, start + BATCH_SIZE);
        const dense = await embedTextsCascade(
          batch.map((p) => p.fullText),
          {
            geminiKey: input.geminiKey,
            nvidiaKey: input.nvidiaKey,
            cfCreds: input.cfCreds,
            inputType: 'passage',
            targetEmbedder: usedKind === 'neural_dense' ? usedEmbedder : undefined,
            multimodalInlineParts: start === 0 ? input.multimodalInlineParts : undefined,
          }
        );

        if (!dense || dense.vectors.length !== batch.length) {
          break;
        }

        const denseCol = getPerEmbedderCollection(dense.modelId, dense.dimensions);
        for (const [i, item] of batch.entries()) {
          const vec = dense.vectors.at(i);
          if (!vec) continue;
          const updatedMeta: StoredDocumentArtifact = {
            ...item.metadata,
            embeddingModel: dense.modelId,
            embeddingVersion: dense.embeddingVersion,
            embeddingKind: 'neural_dense',
          };
          await denseCol.upsertAsync({
            id: item.id,
            text: item.fullText,
            metadata: updatedMeta,
            embedding: vec,
            embeddingModel: dense.modelId,
            embeddingVersion: dense.embeddingVersion,
          });
        }
        usedEmbedder = dense.modelId;
        usedKind = 'neural_dense';
        usedDims = dense.dimensions;
        neuralChunksIndexed += batch.length;

        if (start + BATCH_SIZE < chunkPayloads.length) {
          await new Promise<void>((r) => setImmediate(r));
        }
      }

      if (neuralChunksIndexed > 0) {
        console.info(
          `[RAG Index] Indexed ${neuralChunksIndexed}/${chunkPayloads.length} neural chunk(s) (embedder=${usedEmbedder}, dims=${usedDims}, file="${safeName}")`
        );
      }
    } catch (denseErr: unknown) {
      const msg = denseErr instanceof Error ? denseErr.message : String(denseErr);
      console.warn(`[RAG Index] Dense neural embedding skipped cleanly (using 128d lexical_hash_v2 baseline): ${msg}`);
    }

    return {
      chunksStored: structuredChunks.length,
      neuralChunksIndexed,
      embedderModel: usedEmbedder,
      embeddingKind: usedKind,
      vectorDimensions: usedDims,
      contentHash,
    };
  });
}

function normalizeFileKind(fileName: string, mimeType: string): SessionFileRecord['fileType'] {
  const lower = `${fileName} ${mimeType}`.toLowerCase();
  if (lower.includes('pdf')) return 'pdf';
  if (lower.includes('wordprocessingml') || /\.docx?\b/i.test(fileName)) return 'docx';
  if (lower.includes('csv') || /\.csv\b/i.test(fileName)) return 'csv';
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)\b/i.test(fileName)) return 'image';
  if (mimeType.startsWith('text/') || /\.(txt|md|json|log)\b/i.test(fileName)) return 'txt';
  return 'other';
}

function summarizeFileText(fileName: string, fullText: string, fileType: SessionFileRecord['fileType']): string {
  const cleaned = (fullText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return `${fileType.toUpperCase()} file "${fileName}" uploaded in this conversation.`;
  }
  return cleaned.slice(0, 260) + (cleaned.length > 260 ? '...' : '');
}

/**
 * Registers an uploaded file into persistent `sessionFiles` tied to `conversationId`
 * and indexes its chunks into ChromaDB tagged with `conversationId` and `fileName`.
 */
export async function registerSessionFile(input: {
  conversationId: string;
  userId?: string;
  fileName: string;
  mimeType: string;
  fullText: string;
  summary?: string;
  geminiFileUri?: string;
  artifactType?: 'book_document' | 'image_analysis';
  geminiKey?: string;
  nvidiaKey?: string;
  cfCreds?: CloudflareCredentials;
  multimodalInlineParts?: Array<{ mimeType: string; data: string }>;
}): Promise<SessionFileRecord> {
  const convId = (input.conversationId || 'default-session').trim() || 'default-session';
  const uid = normalizeAuthenticatedUserId(input.userId);
  if (!uid) {
    throw new Error('Authenticated userId is required to register session files');
  }
  const safeName = (input.fileName || 'uploaded-file').trim().slice(0, 140);
  const safeMime = (input.mimeType || 'application/octet-stream').trim();
  const fileType = normalizeFileKind(safeName, safeMime);
  const cleanText = (input.fullText || '').trim();
  const shortSummary = (input.summary || summarizeFileText(safeName, cleanText, fileType)).trim();
  const now = new Date().toISOString();
  const contentHash = computeContentHash(cleanText || shortSummary);

  const existing = (await sessionFilesCol.getByUserSessionAsync(uid, convId))
    .find(
      (d) =>
        isStrictUserOwner(uid, d.metadata.userId) &&
        d.metadata.conversationId === convId &&
        d.metadata.fileName === safeName
    );

  const recId = existing?.id || `sfile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  let chunksStored = existing?.metadata.chunkCount || 0;
  let embedderModel = existing?.metadata.embedderModel || BASELINE_EMBEDDER_MODEL;
  let embeddingKind: EmbeddingKind = existing?.metadata.embeddingKind || 'lexical_hash_v2';
  let neuralChunksIndexed = existing?.metadata.neuralChunksIndexed || 0;
  let reused = false;

  if (cleanText) {
    const res = await archiveDocumentArtifact({
      userId: uid,
      sessionId: convId,
      conversationId: convId,
      artifactType: input.artifactType || (fileType === 'image' ? 'image_analysis' : 'book_document'),
      fileName: safeName,
      content: cleanText,
      geminiKey: input.geminiKey,
      nvidiaKey: input.nvidiaKey,
      cfCreds: input.cfCreds,
      multimodalInlineParts: input.multimodalInlineParts,
    });
    reused = Boolean(res.deduplicated);
    chunksStored = reused ? Math.max(chunksStored, res.chunksStored) : res.chunksStored;
    embedderModel = res.embedderModel;
    embeddingKind = res.embeddingKind;
    neuralChunksIndexed = res.neuralChunksIndexed;
  }

  const record: SessionFileRecord = {
    id: recId,
    conversationId: convId,
    sessionId: convId,
    userId: uid,
    fileName: safeName,
    fileType,
    mimeType: safeMime,
    summary: shortSummary,
    fullText: cleanText ? cleanText.slice(0, 60000) : existing?.metadata.fullText || '',
    geminiFileUri: input.geminiFileUri || existing?.metadata.geminiFileUri,
    chunkCount: chunksStored,
    contentHash,
    embedderModel,
    embedderUsed: embedderModel,
    embeddingKind,
    neuralChunksIndexed,
    reused,
    uploadedAt: existing?.metadata.uploadedAt || now,
  };

  await sessionFilesCol.upsertAsync({
    id: recId,
    text: `[Session File: ${safeName} (${fileType}) | conversationId=${convId}]\nSummary: ${record.summary}\n${record.fullText.slice(0, 2400)}`,
    metadata: record,
  });

  return record;
}

/**
 * Updates/enriches an existing sessionFile summary & fullText (e.g. after Image VLM or PDF analysis completes).
 */
export async function updateSessionFileSummary(
  conversationId: string,
  fileName: string,
  summary: string,
  appendedFullText?: string,
  userId?: string
): Promise<void> {
  const uid = normalizeAuthenticatedUserId(userId);
  if (!uid) return;

  const convId = (conversationId || 'default-session').trim();
  const safeName = (fileName || 'uploaded-image.png').trim().slice(0, 140);
  const existing = (await sessionFilesCol.getByUserSessionAsync(uid, convId))
    .find(
      (d) =>
        isStrictUserOwner(uid, d.metadata.userId) &&
        d.metadata.conversationId === convId &&
        d.metadata.fileName === safeName
    );

  const mergedFullText = [existing?.metadata.fullText || '', appendedFullText || '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 60000);

  await registerSessionFile({
    conversationId: convId,
    userId: uid,
    fileName: safeName,
    mimeType: existing?.metadata.mimeType || (safeName.endsWith('.pdf') ? 'application/pdf' : 'image/png'),
    fullText: mergedFullText || summary,
    summary: (summary || existing?.metadata.summary || '').slice(0, 320),
    geminiFileUri: existing?.metadata.geminiFileUri,
    artifactType: existing?.metadata.fileType === 'image' ? 'image_analysis' : 'book_document',
  });
}

/**
 * Lists active `sessionFiles` uploaded across `conversationId` using O(1) user+session index.
 */
export async function getSessionFiles(conversationId: string, userId?: string): Promise<SessionFileRecord[]> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) return [];

  const convId = (conversationId || 'default-session').trim();
  return (await sessionFilesCol.getByUserSessionAsync(verifiedUid, convId))
    .filter((d) => (d.metadata.conversationId === convId || d.metadata.sessionId === convId) && isStrictUserOwner(verifiedUid, d.metadata.userId))
    .map((d) => d.metadata)
    .sort((a, b) => new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime());
}

export async function getSessionFilesPaginated(
  conversationId: string,
  userId?: string,
  options: { limit?: number; offset?: number } = {}
): Promise<{
  items: SessionFileRecord[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}> {
  const all = await getSessionFiles(conversationId, userId);
  const limit = Math.max(1, Math.min(100, Number(options.limit) || 25));
  const offset = Math.max(0, Number(options.offset) || 0);
  const items = all.slice(offset, offset + limit);
  return {
    items,
    total: all.length,
    limit,
    offset,
    hasMore: offset + items.length < all.length,
  };
}

/**
 * Returns inventory of uploaded documents, books, and analyzed images in a session.
 */
export async function getSessionUploadedInventory(
  userId?: string,
  sessionId?: string
): Promise<Array<{ fileName: string; artifactType: string; totalChunks: number; preview: string; createdAt: string }>> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) return [];

  const sessionDocs = sessionId
    ? await artifactsCol.getByUserSessionAsync(verifiedUid, sessionId)
    : await artifactsCol.getByUserAsync(verifiedUid);

  const seen = new Map<string, { fileName: string; artifactType: string; totalChunks: number; preview: string; createdAt: string }>();
  for (const d of sessionDocs) {
    if (!isStrictUserOwner(verifiedUid, d.metadata.userId)) continue;
    const key = `${d.metadata.sessionId}:${d.metadata.fileName}:${d.metadata.createdAt.slice(0, 16)}`;
    if (!seen.has(key) || d.metadata.chunkIndex === 0) {
      seen.set(key, {
        fileName: d.metadata.fileName,
        artifactType: d.metadata.artifactType,
        totalChunks: d.metadata.totalChunks,
        preview: d.metadata.content.slice(0, 240),
        createdAt: d.createdAt,
      });
    }
  }
  return Array.from(seen.values()).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Retrieves top candidate chunks from ChromaDB (isolated per-embedder neural dense collections +
 * 128-dim lexical-hash baseline), runs neural Reranker when configured, and returns top matching chunks.
 */
export async function querySessionArtifactChunks(
  userId: string,
  sessionId: string,
  queryText: string,
  limit = 5,
  options: {
    offset?: number;
    fileName?: string;
    artifactType?: StoredDocumentArtifact['artifactType'];
    geminiKey?: string;
    nvidiaKey?: string;
    cfCreds?: CloudflareCredentials;
    skipRerank?: boolean;
  } = {}
): Promise<
  Array<
    StoredDocumentArtifact & {
      similarity: number;
      rerankScore?: number;
      embedderUsed?: string;
      embeddingKind?: EmbeddingKind;
      rerankerUsed?: string;
    }
  >
> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) return [];

  const matchesMeta = (d: { metadata: StoredDocumentArtifact }) => {
    if (!isStrictUserOwner(verifiedUid, d.metadata.userId)) return false;
    if (options.fileName && d.metadata.fileName !== options.fileName) return false;
    if (options.artifactType && d.metadata.artifactType !== options.artifactType) return false;
    return true;
  };
  const matchesConv = (d: { metadata: StoredDocumentArtifact }) =>
    !sessionId || d.metadata.conversationId === sessionId || d.metadata.sessionId === sessionId;

  const offset = Math.max(0, Number(options.offset) || 0);
  const finalLimit = Math.max(1, Math.min(limit, 20));
  const candidateTarget = Math.max(14, finalLimit + offset + 6);

  const sessionScopedPool = (sessionId
    ? await artifactsCol.getByUserSessionAsync(verifiedUid, sessionId)
    : await artifactsCol.getByUserAsync(verifiedUid)
  ).filter((d) => matchesMeta(d) && matchesConv(d));

  const pool =
    sessionScopedPool.length > 0
      ? sessionScopedPool
      : (await artifactsCol.getByUserAsync(verifiedUid)).filter(matchesMeta);

  if (pool.length === 0) return [];

  const q = (queryText || '').trim();
  const qTokens = tokenizeText(q);
  const scoreMap = new Map<
    string,
    { doc: ChromaVectorDocument<StoredDocumentArtifact>; score: number; embedderUsed: string; embeddingKind: EmbeddingKind }
  >();

  let primaryEmbedderUsed = BASELINE_EMBEDDER_MODEL;
  let primaryEmbeddingKind: EmbeddingKind = 'lexical_hash_v2';
  const activeDenseCollections: Array<{ col: ChromaCollection<StoredDocumentArtifact>; embedder: string }> = [];

  for (const colName of chromaDb.getCollectionNames()) {
    if (!colName.startsWith('docs_')) continue;
    const mappedEmbedder =
      Object.entries(EMBEDDER_COLLECTION_MAP).find(([, name]) => name === colName)?.[0] ||
      colName.replace(/^docs_/, '');
    const dCol = chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, {
      embedderModel: mappedEmbedder,
      allowLocalFallback: false,
    });
    if (dCol.count() > 0) {
      activeDenseCollections.push({ col: dCol, embedder: dCol.embedderModel || mappedEmbedder });
    }
  }

  if (q && activeDenseCollections.length > 0) {
    for (const { col, embedder } of activeDenseCollections) {
      const userColDocs = sessionScopedPool.length > 0 && sessionId
        ? await col.getByUserSessionAsync(verifiedUid, sessionId)
        : await col.getByUserAsync(verifiedUid);
      const hasMatchingDocs = userColDocs.some((d) => matchesMeta(d) && (sessionScopedPool.length === 0 || matchesConv(d)));
      if (!hasMatchingDocs) continue;

      const qDense = await embedTextsCascade([q], {
        geminiKey: options.geminiKey,
        nvidiaKey: options.nvidiaKey,
        cfCreds: options.cfCreds,
        inputType: 'query',
        targetEmbedder: embedder,
      }).catch(() => null);

      if (qDense && qDense.vectors[0] && (col.expectedDimensions === null || qDense.vectors[0].length === col.expectedDimensions)) {
        const denseHits = await col.queryAsync({
          userId: verifiedUid,
          sessionId: sessionScopedPool.length > 0 && sessionId ? sessionId : undefined,
          queryText: q,
          queryEmbedding: qDense.vectors[0],
          nResults: candidateTarget,
          where: (d) => matchesMeta(d) && (sessionScopedPool.length === 0 || matchesConv(d)),
        });
        if (denseHits.length > 0) {
          primaryEmbedderUsed = `${embedder} (${col.expectedDimensions}d)`;
          primaryEmbeddingKind = 'neural_dense';
        }
        for (const r of denseHits) {
          const prev = scoreMap.get(r.document.id);
          const boosted = r.similarity + 0.18;
          if (!prev || boosted > prev.score) {
            scoreMap.set(r.document.id, {
              doc: r.document,
              score: boosted,
              embedderUsed: primaryEmbedderUsed,
              embeddingKind: 'neural_dense',
            });
          }
        }
      }
    }
  }

  const vectorMatches = q
    ? await artifactsCol.queryAsync({
        userId: verifiedUid,
        sessionId: sessionScopedPool.length > 0 && sessionId ? sessionId : undefined,
        queryText: q,
        nResults: candidateTarget,
        where: (d) => matchesMeta(d) && (sessionScopedPool.length === 0 || matchesConv(d)),
      })
    : [];

  for (const r of vectorMatches) {
    if (!scoreMap.has(r.document.id)) {
      scoreMap.set(r.document.id, {
        doc: r.document,
        score: r.similarity,
        embedderUsed: BASELINE_EMBEDDER_MODEL,
        embeddingKind: 'lexical_hash_v2',
      });
    }
  }

  for (const d of pool) {
    const hay = `${d.metadata.fileName} ${d.metadata.sectionHeading || ''} ${d.metadata.content}`.toLowerCase();
    let kwHits = 0;
    for (const tok of qTokens) {
      if (hay.includes(tok)) kwHits++;
    }
    const lexicalScore = qTokens.length > 0 ? (kwHits / qTokens.length) * 0.65 : 0;
    const headingMatch =
      d.metadata.sectionHeading &&
      qTokens.some((t) => d.metadata.sectionHeading!.toLowerCase().includes(t))
        ? 0.08
        : 0;
    const recencyBoost = sessionId && d.metadata.sessionId === sessionId ? 0.12 : 0;
    const prev = scoreMap.get(d.id);
    const combined = (prev ? prev.score : 0.1) + lexicalScore + headingMatch + recencyBoost;
    scoreMap.set(d.id, {
      doc: d,
      score: combined,
      embedderUsed: prev?.embedderUsed || primaryEmbedderUsed,
      embeddingKind: prev?.embeddingKind || primaryEmbeddingKind,
    });
  }

  const candidates = Array.from(scoreMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, candidateTarget);

  let rerankerUsed = 'lexical-vector-fallback';
  const rerankScores = new Map<string, number>();
  const nvKey = (options.nvidiaKey || resolveNvidiaApiKey() || '').trim();
  const cfCreds = options.cfCreds?.accountId ? options.cfCreds : resolveCloudflareCredentials();
  let ranked = candidates;

  if (!options.skipRerank && q && candidates.length >= 2) {
    const passages = candidates.map(
      (c) => `File: ${c.doc.metadata.fileName} (Section ${c.doc.metadata.chunkIndex + 1}/${c.doc.metadata.totalChunks})\n${c.doc.metadata.content}`
    );
    let reranked: { rankings: Array<{ index: number; score: number }>; modelId: string } | null = null;
    if (nvKey) {
      reranked = await rerankWithNvidiaNim(q, passages, nvKey).catch(() => null);
    }
    if ((!reranked || reranked.rankings.length === 0) && cfCreds.accountId && cfCreds.apiToken) {
      reranked = await rerankWithCloudflare(q, passages, cfCreds).catch(() => null);
    }
    if (reranked && reranked.rankings.length > 0) {
      rerankerUsed = reranked.modelId;
      const reordered: typeof candidates = [];
      const seenIdx = new Set<number>();
      for (const rr of reranked.rankings) {
        const cand = candidates.at(rr.index);
        if (!cand || seenIdx.has(rr.index)) continue;
        seenIdx.add(rr.index);
        rerankScores.set(cand.doc.id, rr.score);
        reordered.push({ ...cand, score: rr.score });
      }
      for (const [i, cand] of candidates.entries()) {
        if (!seenIdx.has(i)) reordered.push(cand);
      }
      ranked = reordered;
    }
  }

  const finalSelection = ranked.slice(offset, offset + finalLimit);

  if (offset === 0) {
    const hasIntro = finalSelection.some((r) => r.doc.metadata.chunkIndex === 0);
    if (!hasIntro && sessionScopedPool.length > 0 && finalSelection.length > 0 && finalLimit >= 2) {
      const latestIntro = sessionScopedPool
        .filter((d) => d.metadata.chunkIndex === 0)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
      if (latestIntro) {
        finalSelection.push({
          doc: latestIntro,
          score: 0.72,
          embedderUsed: primaryEmbedderUsed,
          embeddingKind: primaryEmbeddingKind,
        });
        if (finalSelection.length > finalLimit) {
          finalSelection.splice(finalLimit - 1, 1);
        }
      }
    }
  }

  console.info(
    `[RAG Pipeline] embedder=${primaryEmbedderUsed} (${primaryEmbeddingKind}), reranker=${rerankerUsed}, candidates=${candidates.length}, selected=${finalSelection.length}, conv=${sessionId || 'all'}`
  );

  return finalSelection.map((r) => ({
    ...r.doc.metadata,
    similarity: Number(Math.min(1, r.score).toFixed(3)),
    rerankScore: rerankScores.get(r.doc.id),
    embedderUsed: r.embedderUsed,
    embeddingKind: r.embeddingKind,
    rerankerUsed,
  }));
}

/**
 * Semantic Vector Search across long-term memories using Chroma Vector DB
 */
export async function queryRagMemoryRecords(
  tokens: string[],
  userId?: string,
  sessionId?: string
): Promise<Array<Omit<StoredMemory, 'createdAt'> & { similarity: number; retrievalKind: EmbeddingKind; createdAt: Date }>> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) return [];

  const queryText = tokens.join(' ').trim();
  const lt = await getLongTermPersistentMemory(verifiedUid, queryText || undefined, {
    limit: 8,
    offset: 0,
    sessionId,
  });

  return lt.items.map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt),
  }));
}
