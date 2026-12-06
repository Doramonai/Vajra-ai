/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mitra AI Chroma Vector DB & RAG Memory Store
 *
 * 100% Chroma Vector Database powered semantic memory & RAG engine.
 * Session lists are stored local-first in browser IndexedDB (via localforage),
 * while Chroma Vector DB persistently indexes semantic turns, live-call memories, and RAG context.
 */

import { GoogleGenAI } from '@google/genai';
import { chromaDb, type ChromaBackupSnapshot, type ChromaCollection } from './chromaVectorStore.ts';
import { embedWithNvidiaNim, rerankWithNvidiaNim, resolveNvidiaApiKey } from '../lib/nvidiaGateway.ts';
import {
  embedWithCloudflare,
  rerankWithCloudflare,
  resolveCloudflareCredentials,
  type CloudflareCredentials,
} from '../lib/cloudflareGateway.ts';

export interface StoredUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoUrl: string | null;
  createdAt: string;
}

export interface StoredMessageVector {
  id: string;
  userId: string;
  sessionId: string;
  role: string;
  text: string;
  modelUsed: string | null;
  fileMeta: string | null;
  attribution: string | null;
  createdAt: string;
}

export interface StoredMemory {
  id: string;
  userId: string;
  sessionId: string | null;
  sourceType: string;
  userQuery: string;
  aiResponse: string;
  keywords: string | null;
  summary: string | null;
  category: string | null;
  createdAt: string;
}

export interface StoredLiveMemory {
  id: string;
  userId: string;
  sessionId: string;
  summary: string;
  transcriptText: string;
  sourceType: string;
  durationSec: number;
  createdAt: string;
}

export interface StoredDocumentArtifact {
  id: string;
  userId: string;
  sessionId: string;
  conversationId: string;
  artifactType: 'book_document' | 'image_analysis' | 'generated_image' | 'edited_image';
  fileName: string;
  chunkIndex: number;
  totalChunks: number;
  content: string;
  keywords: string;
  createdAt: string;
}

export interface SessionFileRecord {
  id: string;
  conversationId: string;
  sessionId: string;
  userId: string;
  fileName: string;
  fileType: 'pdf' | 'docx' | 'txt' | 'csv' | 'image' | 'other';
  mimeType: string;
  summary: string;
  fullText: string;
  geminiFileUri?: string;
  chunkCount: number;
  uploadedAt: string;
}

export interface StoredReactionFeedback {
  id: string;
  userId: string;
  sessionId: string;
  messageId: string;
  emoji: string;
  sentiment:
    | 'positive_enthusiastic'
    | 'warm_affection'
    | 'insightful_helpful'
    | 'playful_fun'
    | 'reflective_support'
    | 'dissatisfied_correction';
  toneTrait: string;
  aiResponseExcerpt: string;
  userPromptExcerpt: string;
  modelName: string | null;
  createdAt: string;
}

export interface AdaptiveUserProfile {
  id: string;
  userId: string;
  preferredStyleSummary: string;
  encouragementStyle: string;
  recentTopics: string[];
  positiveTraits: string[];
  avoidTraits: string[];
  totalReactions: number;
  positiveRatio: number;
  lastEmoji: string;
  updatedAt: string;
}

// Chroma Vector Collections
const usersCol = chromaDb.getOrCreateCollection<StoredUser>('users');
const messagesCol = chromaDb.getOrCreateCollection<StoredMessageVector>('messages');
const memoriesCol = chromaDb.getOrCreateCollection<StoredMemory>('memories');
const liveMemoriesCol = chromaDb.getOrCreateCollection<StoredLiveMemory>('live_memories');
const artifactsCol = chromaDb.getOrCreateCollection<StoredDocumentArtifact>('document_artifacts');
const sessionFilesCol = chromaDb.getOrCreateCollection<SessionFileRecord>('session_files');
const reactionFeedbackCol = chromaDb.getOrCreateCollection<StoredReactionFeedback>('user_reaction_feedback');
const adaptiveProfilesCol = chromaDb.getOrCreateCollection<AdaptiveUserProfile>('user_adaptive_profiles');

export const EMBEDDER_COLLECTION_MAP: Record<string, string> = {
  'gemini-embedding-2': 'docs_gemini_embed2',
  'gemini-embedding-001': 'docs_gemini_embed001',
  'nvidia/nemotron-3.5-embed-8b': 'docs_nemotron_embed8b',
  'nvidia/nemotron-3.5-embed-1b': 'docs_nemotron_embed1b',
  '@cf/google/embeddinggemma-2': 'docs_cf_embeddinggemma_2',
  '@cf/baai/bge-m3': 'docs_cf_bge_m3',
  '@cf/baai/bge-large-en-v1.5': 'docs_cf_bge_large_en',
  '@cf/qwen/qwen3-embedding-0.6b': 'docs_cf_qwen3_emb_06b',
  '@cf/google/embeddinggemma-300m': 'docs_cf_embeddinggemma_300m',
};

export function getPerEmbedderCollection(
  embedderModel: string,
  expectedDimensions?: number
): ChromaCollection<StoredDocumentArtifact> {
  const colName =
    EMBEDDER_COLLECTION_MAP[embedderModel] ||
    `docs_${embedderModel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
  return chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, {
    embedderModel,
    expectedDimensions: expectedDimensions ?? null,
    allowLocalFallback: false,
  });
}

function getGeminiKeyForEmbeddings(customKey?: string): string {
  const candidates = [
    customKey,
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.AI_STUDIO_GEMINI_API_KEY,
  ];
  for (const c of candidates) {
    const k = (c || '').trim();
    if (k && k.length > 8 && k !== 'undefined' && k !== 'null' && !k.includes('MY_GEMINI_API_KEY')) {
      return k;
    }
  }
  return '';
}

export async function embedTextsCascade(
  inputs: string[],
  options: {
    geminiKey?: string;
    nvidiaKey?: string;
    cfCreds?: CloudflareCredentials;
    inputType?: 'passage' | 'query';
    targetEmbedder?: string;
    multimodalInlineParts?: Array<{ mimeType: string; data: string }>;
  } = {}
): Promise<{
  vectors: number[][];
  modelId: string;
  dimensions: number;
  provider: 'gemini' | 'nvidia' | 'cloudflare';
} | null> {
  if (!inputs || inputs.length === 0) return null;
  const gemKey = getGeminiKeyForEmbeddings(options.geminiKey);
  const nvKey = (options.nvidiaKey || resolveNvidiaApiKey() || '').trim();
  const cfCreds = options.cfCreds?.accountId ? options.cfCreds : resolveCloudflareCredentials();
  const target = options.targetEmbedder;

  // 1. Google Gemini Embeddings: gemini-embedding-2 (Multimodal Primary) -> gemini-embedding-001 (Fallback)
  const shouldTryGemini =
    gemKey && (!target || target === 'gemini-embedding-2' || target === 'gemini-embedding-001');
  if (shouldTryGemini) {
    const gemAi = new GoogleGenAI({ apiKey: gemKey });
    const gemOrder =
      target === 'gemini-embedding-001'
        ? ['gemini-embedding-001']
        : options.multimodalInlineParts?.length
          ? ['gemini-embedding-2', 'gemini-embedding-001']
          : ['gemini-embedding-2', 'gemini-embedding-001'];

    for (const modelId of gemOrder) {
      try {
        const vectors: number[][] = [];
        for (let idx = 0; idx < inputs.length; idx++) {
          const textSlice = inputs[idx].slice(0, 6000);
          const contentParts: any[] = [{ text: textSlice }];
          if (idx === 0 && modelId === 'gemini-embedding-2' && options.multimodalInlineParts?.length) {
            for (const mediaPart of options.multimodalInlineParts.slice(0, 2)) {
              if (mediaPart.data && mediaPart.mimeType) {
                contentParts.push({
                  inlineData: {
                    mimeType: mediaPart.mimeType,
                    data: mediaPart.data,
                  },
                });
              }
            }
          }
          const embRes: any = await Promise.race([
            gemAi.models.embedContent({
              model: modelId,
              contents: [{ role: 'user', parts: contentParts }],
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`${modelId} embedContent timeout`)), 9000)
            ),
          ]);
          const vec = embRes?.embeddings?.[0]?.values;
          if (!Array.isArray(vec) || vec.length === 0) {
            throw new Error(`${modelId} returned empty embedding vector`);
          }
          vectors.push(vec);
        }
        if (vectors.length === inputs.length) {
          const dims = vectors[0].length;
          console.info(`[RAG Embed] Model=${modelId} (Google Gemini), dims=${dims}, count=${vectors.length}`);
          return { vectors, modelId, dimensions: dims, provider: 'gemini' };
        }
      } catch (gemErr: any) {
        console.warn(`[RAG Embed] ${modelId} failed (${gemErr?.message || gemErr}), trying fallback...`);
      }
    }
  }

  // 2. NVIDIA NIM Embeddings: nvidia/nemotron-3.5-embed-1b (Primary Fast NVIDIA) -> nvidia/nemotron-3.5-embed-8b (Secondary)
  const shouldTryNvidia =
    nvKey && (!target || target.startsWith('nvidia/nemotron-3.5-embed'));
  if (shouldTryNvidia) {
    const nvRes = await embedWithNvidiaNim(inputs, nvKey, {
      inputType: options.inputType || 'passage',
      preferredModel: target && target.startsWith('nvidia/') ? target : undefined,
      strictPreferredOnly: Boolean(target && target.startsWith('nvidia/')),
    });
    if (nvRes && nvRes.vectors.length === inputs.length) {
      return {
        vectors: nvRes.vectors,
        modelId: nvRes.modelId,
        dimensions: nvRes.dimensions,
        provider: 'nvidia',
      };
    }
  }

  // 3. Cloudflare Workers AI Embeddings: embeddinggemma-2 -> bge-m3 -> bge-large-en-v1.5 -> qwen3-embedding-0.6b
  const shouldTryCloudflare =
    cfCreds.accountId && cfCreds.apiToken && (!target || target.startsWith('@cf/'));
  if (shouldTryCloudflare) {
    const cfRes = await embedWithCloudflare(inputs, cfCreds, {
      preferredModel: target && target.startsWith('@cf/') ? target : undefined,
    });
    if (cfRes && cfRes.vectors.length === inputs.length) {
      return {
        vectors: cfRes.vectors,
        modelId: cfRes.modelId,
        dimensions: cfRes.dimensions,
        provider: 'cloudflare',
      };
    }
  }

  return null;
}

export async function upsertUserProfile(input: {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoUrl?: string | null;
}): Promise<void> {
  const existing = usersCol.get(input.uid);
  const now = new Date().toISOString();
  const profile: StoredUser = {
    uid: input.uid,
    email: input.email || null,
    displayName: input.displayName || null,
    photoUrl: input.photoUrl || null,
    createdAt: existing?.createdAt || now,
  };

  usersCol.upsert({
    id: input.uid,
    text: `${input.displayName || ''} ${input.email || ''}`.trim(),
    metadata: profile,
  });
}

/**
 * Chroma Vector Semantic Search across indexed messages and RAG memories
 */
export async function searchMemoryMessages(
  targetQuery: string,
  userId?: string
): Promise<{
  items: Array<{
    id: string;
    role: string;
    text: string;
    similarity?: number;
    createdAt: any;
    sessionId: string;
  }>;
}> {
  const matchesUser = (docUserId?: string | null) =>
    !userId ||
    userId === 'anonymous' ||
    !docUserId ||
    docUserId === 'anonymous' ||
    docUserId === userId;

  if (!targetQuery || !targetQuery.trim()) {
    const all = messagesCol
      .getAll()
      .filter((d) => matchesUser(d.metadata.userId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 15);
    return {
      items: all.map((d) => ({
        id: d.id,
        role: d.metadata.role,
        text: d.text,
        similarity: 1.0,
        createdAt: new Date(d.createdAt),
        sessionId: d.metadata.sessionId,
      })),
    };
  }

  const results = messagesCol.query({
    queryText: targetQuery,
    nResults: 20,
    where: (doc) => matchesUser(doc.metadata.userId),
  });

  return {
    items: results.map((r) => ({
      id: r.document.id,
      role: r.document.metadata.role,
      text: r.document.text,
      similarity: Number(r.similarity.toFixed(3)),
      createdAt: new Date(r.document.createdAt),
      sessionId: r.document.metadata.sessionId,
    })),
  };
}

export async function getSummarizedContextRecords(
  userId?: string,
  queryText?: string,
  sessionId?: string
): Promise<{
  dbMessages: Array<{ id: string; role: string; text: string; sessionId: string; createdAt: any; similarity?: number }>;
  memoryRecords: any[];
}> {
  const matchesUser = (docUserId?: string | null) =>
    !userId ||
    userId === 'anonymous' ||
    !docUserId ||
    docUserId === 'anonymous' ||
    docUserId === userId;

  const trimmedQuery = (queryText || '').trim();

  let dbMessages: Array<{ id: string; role: string; text: string; sessionId: string; createdAt: any; similarity?: number }>;
  if (trimmedQuery) {
    const queried = messagesCol.query({
      queryText: trimmedQuery,
      nResults: 24,
      where: (d) => matchesUser(d.metadata.userId),
    });
    // Prioritize same-session messages strongly so multi-turn memory across 15-20+ turns never drifts
    queried.sort((a, b) => {
      const aSess = sessionId && a.document.metadata.sessionId === sessionId ? 0.25 : 0;
      const bSess = sessionId && b.document.metadata.sessionId === sessionId ? 0.25 : 0;
      return b.similarity + bSess - (a.similarity + aSess);
    });
    dbMessages = queried.slice(0, 14).map((r) => ({
      id: r.document.id,
      role: r.document.metadata.role,
      text: r.document.text,
      sessionId: r.document.metadata.sessionId,
      similarity: r.similarity,
      createdAt: new Date(r.document.createdAt),
    }));
  } else {
    dbMessages = messagesCol
      .getAll()
      .filter((d) => matchesUser(d.metadata.userId) && (!sessionId || d.metadata.sessionId === sessionId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 14)
      .map((d) => ({
        id: d.id,
        role: d.metadata.role,
        text: d.text,
        sessionId: d.metadata.sessionId,
        similarity: 1.0,
        createdAt: new Date(d.createdAt),
      }));
  }

  let memoryRecords: any[];
  if (trimmedQuery) {
    const queriedMem = memoriesCol.query({
      queryText: trimmedQuery,
      nResults: 16,
      where: (d) => matchesUser(d.metadata.userId),
    });
    queriedMem.sort((a, b) => {
      const aSess = sessionId && a.document.metadata.sessionId === sessionId ? 0.25 : 0;
      const bSess = sessionId && b.document.metadata.sessionId === sessionId ? 0.25 : 0;
      return b.similarity + bSess - (a.similarity + aSess);
    });
    memoryRecords = queriedMem.slice(0, 10).map((r) => ({
      ...r.document.metadata,
      id: r.document.id,
      similarity: r.similarity,
      createdAt: new Date(r.document.createdAt),
    }));
  } else {
    memoryRecords = memoriesCol
      .getAll()
      .filter((d) => matchesUser(d.metadata.userId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 10)
      .map((d) => ({
        ...d.metadata,
        id: d.id,
        similarity: 1.0,
        createdAt: new Date(d.createdAt),
      }));
  }

  return { dbMessages, memoryRecords };
}

/**
 * Recalls relevant memories for Mitra Live multimodal voice calls using Chroma Vector Search
 */
export async function getMitraLiveRecalledMemories(userId: string): Promise<string[]> {
  const recalledSummaries: string[] = [];

  const liveResults = liveMemoriesCol
    .getAll()
    .filter((doc) => doc.metadata.userId === userId || doc.metadata.userId === 'anonymous' || userId === 'anonymous')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 6);

  for (const doc of liveResults) {
    if (doc.metadata.summary) {
      const dt = doc.createdAt ? new Date(doc.createdAt).toLocaleDateString('hi-IN') : '';
      recalledSummaries.push(`• [Chroma Live Call Memory${dt ? ` • ${dt}` : ''}]: ${String(doc.metadata.summary).trim()}`);
    }
  }

  const ragDocs = memoriesCol
    .getAll()
    .filter((doc) => doc.metadata.userId === userId || doc.metadata.userId === 'anonymous' || userId === 'anonymous')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 4);

  for (const doc of ragDocs) {
    const mem = doc.metadata;
    const line = mem.summary || `${(mem.userQuery || '').slice(0, 80)} -> ${(mem.aiResponse || '').slice(0, 120)}`;
    if (line.trim()) {
      recalledSummaries.push(`• [Chroma Vector RAG • ${mem.sourceType || 'chat'}]: ${line.trim()}`);
    }
  }

  return recalledSummaries;
}

export async function saveMitraLiveUserMemory(input: {
  userId: string;
  sessionId: string;
  summary: string;
  transcriptText: string;
  durationSec: number;
}): Promise<boolean> {
  const id = `live-mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  liveMemoriesCol.upsert({
    id,
    text: `${input.summary}\n${input.transcriptText}`,
    metadata: {
      id,
      userId: input.userId,
      sessionId: input.sessionId,
      summary: input.summary.slice(0, 4000),
      transcriptText: input.transcriptText.slice(0, 20000),
      sourceType: 'mitra_live_chroma',
      durationSec: Number(input.durationSec) || 0,
      createdAt: new Date().toISOString(),
    },
  });
  return true;
}

/**
 * Archives turn record into Chroma Vector DB with dense vector embedding for instant semantic RAG recall
 */
export async function archiveTurnRecord(input: {
  userId: string;
  sessionId: string;
  userPrompt: string;
  modelReply: string;
  modelName: string;
  provider: string;
  latencyMs: number;
  attachmentMeta?: any;
  sourceType: 'chat' | 'live_vision' | 'code_snippet';
}): Promise<void> {
  const sId = input.sessionId || 'session-default';
  const uid = input.userId || 'anonymous';
  const now = new Date().toISOString();
  const userMsgId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const aiMsgId = `ai-${Date.now() + 1}-${Math.random().toString(36).slice(2, 7)}`;
  const memoryId = `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // 1. Save User Message Vector
  messagesCol.upsert({
    id: userMsgId,
    text: input.userPrompt || '',
    metadata: {
      id: userMsgId,
      userId: uid,
      sessionId: sId,
      role: 'user',
      text: input.userPrompt || '',
      modelUsed: null,
      fileMeta: input.attachmentMeta ? JSON.stringify(input.attachmentMeta) : null,
      attribution: null,
      createdAt: now,
    },
  });

  // 2. Save AI Assistant Reply Vector
  messagesCol.upsert({
    id: aiMsgId,
    text: input.modelReply || '',
    metadata: {
      id: aiMsgId,
      userId: uid,
      sessionId: sId,
      role: 'assistant',
      text: input.modelReply || '',
      modelUsed: input.modelName,
      fileMeta: null,
      attribution: JSON.stringify({ provider: input.provider, latencyMs: input.latencyMs }),
      createdAt: new Date(Date.now() + 2).toISOString(),
    },
  });

  // 3. Save to Chroma Vector Memory Collection with Semantic Embedding for RAG
  if (input.userPrompt && input.modelReply) {
    const combinedText = `User: ${input.userPrompt}\nAI: ${input.modelReply}`;
    const keywords = input.userPrompt
      .toLowerCase()
      .replace(/[^\w\s\u0900-\u097F]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 15)
      .join(' ');

    const category =
      input.userPrompt.includes('code') || input.modelReply.includes('```') ? 'code' : input.sourceType;

    memoriesCol.upsert({
      id: memoryId,
      text: combinedText,
      metadata: {
        id: memoryId,
        userId: uid,
        sessionId: sId,
        sourceType: input.sourceType,
        userQuery: input.userPrompt.slice(0, 4000),
        aiResponse: input.modelReply.slice(0, 4000),
        keywords,
        summary: `${input.userPrompt.slice(0, 80)} -> ${input.modelReply.slice(0, 120)}`,
        category,
        createdAt: now,
      },
    });
  }
}

/**
 * Update an existing memory or message vector in ChromaDB
 */
export async function updateMemoryRecord(
  id: string,
  patch: { userQuery?: string; aiResponse?: string; text?: string; summary?: string }
): Promise<{ updated: boolean; collection?: string }> {
  const mem = memoriesCol.get(id);
  if (mem) {
    const nextUserQuery = patch.userQuery ?? mem.metadata.userQuery;
    const nextAiResponse = patch.aiResponse ?? mem.metadata.aiResponse;
    const combinedText = patch.text ?? `User: ${nextUserQuery}\nAI: ${nextAiResponse}`;
    memoriesCol.update(id, {
      text: combinedText,
      metadata: {
        userQuery: nextUserQuery,
        aiResponse: nextAiResponse,
        summary: patch.summary ?? `${nextUserQuery.slice(0, 80)} -> ${nextAiResponse.slice(0, 120)}`,
      },
    });
    return { updated: true, collection: 'memories' };
  }

  const msg = messagesCol.get(id);
  if (msg) {
    messagesCol.update(id, {
      text: patch.text ?? msg.text,
      metadata: { text: patch.text ?? msg.metadata.text },
    });
    return { updated: true, collection: 'messages' };
  }

  const liveMem = liveMemoriesCol.get(id);
  if (liveMem) {
    liveMemoriesCol.update(id, {
      text: patch.text ?? liveMem.text,
      metadata: { summary: patch.summary ?? liveMem.metadata.summary },
    });
    return { updated: true, collection: 'live_memories' };
  }

  return { updated: false };
}

/**
 * Delete a vector document by ID from ChromaDB collections
 */
export async function deleteMemoryRecord(id: string): Promise<{ deleted: boolean; collection?: string }> {
  if (memoriesCol.delete(id)) return { deleted: true, collection: 'memories' };
  if (messagesCol.delete(id)) return { deleted: true, collection: 'messages' };
  if (liveMemoriesCol.delete(id)) return { deleted: true, collection: 'live_memories' };
  return { deleted: false };
}

/**
 * Backup & Restore helpers
 */
export function getChromaBackupSnapshot(): ChromaBackupSnapshot {
  chromaDb.flushSync();
  return chromaDb.exportBackup();
}

export function getChromaStoreFilePayload(kind: 'primary' | 'backup' = 'primary') {
  return chromaDb.getStoreFilePayload(kind);
}

export function restoreChromaBackupSnapshot(
  snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, any[]> },
  mode: 'merge' | 'replace' = 'merge'
) {
  return chromaDb.restoreBackup(snapshot, mode);
}

function splitDocumentIntoSemanticChunks(text: string, chunkSize = 1100, overlap = 160, maxChunks = 120): string[] {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= chunkSize) return [normalized];

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: string[] = [];
  let buffer = '';

  const pushChunk = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed && chunks.length < maxChunks) {
      chunks.push(trimmed);
    }
  };

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;
    if (buffer.length + p.length + 2 <= chunkSize) {
      buffer = buffer ? `${buffer}\n\n${p}` : p;
    } else {
      if (buffer) {
        pushChunk(buffer);
        const tailOverlap = buffer.slice(Math.max(0, buffer.length - overlap));
        if (tailOverlap.length + p.length + 2 <= chunkSize) {
          buffer = `${tailOverlap}\n\n${p}`;
          continue;
        }
      }
      // Single huge paragraph: slice with overlap
      if (p.length > chunkSize) {
        let pos = 0;
        while (pos < p.length && chunks.length < maxChunks) {
          pushChunk(p.slice(pos, pos + chunkSize));
          pos += Math.max(200, chunkSize - overlap);
        }
        buffer = '';
      } else {
        buffer = p;
      }
    }
    if (chunks.length >= maxChunks) break;
  }

  if (buffer && chunks.length < maxChunks) {
    pushChunk(buffer);
  }
  return chunks;
}

/**
 * Indexes an uploaded book/PDF/document OR analyzed/generated/edited image into ChromaDB
 * as searchable multi-chunk artifacts scoped to userId & sessionId so Turn 20+ recalls Turn 1 faithfully.
 * Also computes real dense embeddings (Gemini Embedding 2/001 or NVIDIA Nemotron Embed 8B/1B) and
 * stores them in their dedicated per-embedder collection without mixing vector dimensions.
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
}): Promise<{ chunksStored: number; embedderModel: string; vectorDimensions: number }> {
  const cleanContent = (input.content || '').trim();
  if (!cleanContent) {
    return { chunksStored: 0, embedderModel: 'chroma-hybrid-128d-v2', vectorDimensions: 128 };
  }

  const uid = input.userId || 'anonymous';
  const convId = input.conversationId || input.sessionId || 'session-default';
  const safeName = (input.fileName || (input.artifactType === 'book_document' ? 'uploaded-document.txt' : 'uploaded-image.png')).slice(0, 140);
  const now = new Date().toISOString();
  const baseId = `art-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const chunks = splitDocumentIntoSemanticChunks(cleanContent, 1100, 160, 120);
  if (chunks.length === 0) {
    return { chunksStored: 0, embedderModel: 'chroma-hybrid-128d-v2', vectorDimensions: 128 };
  }

  const extractKw = (txt: string) =>
    txt
      .toLowerCase()
      .replace(/[^\w\s\u0900-\u097F]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 18)
      .join(' ');

  const chunkPayloads = chunks.map((chunkText, i) => {
    const header = `[${input.artifactType.toUpperCase()} | Conversation: ${convId} | File: ${safeName} | Section ${i + 1}/${chunks.length}]`;
    const id = `${baseId}-c${i}`;
    return {
      id,
      fullText: `${header}\n${chunkText}`,
      metadata: {
        id,
        userId: uid,
        sessionId: convId,
        conversationId: convId,
        artifactType: input.artifactType,
        fileName: safeName,
        chunkIndex: i,
        totalChunks: chunks.length,
        content: chunkText,
        keywords: extractKw(`${safeName} ${chunkText}`),
        createdAt: now,
      } as StoredDocumentArtifact,
    };
  });

  // Always index into baseline 128-dim local hybrid collection (guarantees offline/fast safety fallback)
  for (const item of chunkPayloads) {
    artifactsCol.upsert({
      id: item.id,
      text: item.fullText,
      metadata: item.metadata,
    });
  }

  // Index dense neural embeddings into their strictly isolated per-embedder collection (batch up to first 24 chunks)
  let usedEmbedder = 'chroma-hybrid-128d-v2';
  let usedDims = 128;
  try {
    const toEmbed = chunkPayloads.slice(0, 24);
    const dense = await embedTextsCascade(
      toEmbed.map((p) => p.fullText),
      {
        geminiKey: input.geminiKey,
        nvidiaKey: input.nvidiaKey,
        cfCreds: input.cfCreds,
        inputType: 'passage',
        multimodalInlineParts: input.multimodalInlineParts,
      }
    );
    if (dense && dense.vectors.length === toEmbed.length) {
      const denseCol = getPerEmbedderCollection(dense.modelId, dense.dimensions);
      for (let i = 0; i < toEmbed.length; i++) {
        denseCol.upsert({
          id: toEmbed[i].id,
          text: toEmbed[i].fullText,
          metadata: toEmbed[i].metadata,
          embedding: dense.vectors[i],
        });
      }
      usedEmbedder = dense.modelId;
      usedDims = dense.dimensions;
      console.info(
        `[RAG Index] Indexed ${toEmbed.length} chunk(s) into "${denseCol.name}" (embedder=${usedEmbedder}, dims=${usedDims}, file="${safeName}")`
      );
    }
  } catch (denseErr: any) {
    console.warn(`[RAG Index] Dense embedding skipped cleanly (using 128d hybrid baseline): ${denseErr?.message || denseErr}`);
  }

  return { chunksStored: chunks.length, embedderModel: usedEmbedder, vectorDimensions: usedDims };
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
  const uid = (input.userId || 'anonymous').trim() || 'anonymous';
  const safeName = (input.fileName || 'uploaded-file').trim().slice(0, 140);
  const safeMime = (input.mimeType || 'application/octet-stream').trim();
  const fileType = normalizeFileKind(safeName, safeMime);
  const cleanText = (input.fullText || '').trim();
  const shortSummary = (input.summary || summarizeFileText(safeName, cleanText, fileType)).trim();
  const now = new Date().toISOString();

  const existing = sessionFilesCol
    .getAll()
    .find((d) => d.metadata.conversationId === convId && d.metadata.fileName === safeName);

  const recId = existing?.id || `sfile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  let chunksStored = existing?.metadata.chunkCount || 0;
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
    chunksStored += res.chunksStored;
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
    uploadedAt: existing?.metadata.uploadedAt || now,
  };

  sessionFilesCol.upsert({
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
  const convId = (conversationId || 'default-session').trim();
  const safeName = (fileName || 'uploaded-image.png').trim().slice(0, 140);
  const existing = sessionFilesCol
    .getAll()
    .find((d) => d.metadata.conversationId === convId && d.metadata.fileName === safeName);

  const mergedFullText = [existing?.metadata.fullText || '', appendedFullText || '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 60000);

  await registerSessionFile({
    conversationId: convId,
    userId: userId || existing?.metadata.userId || 'anonymous',
    fileName: safeName,
    mimeType: existing?.metadata.mimeType || (safeName.endsWith('.pdf') ? 'application/pdf' : 'image/png'),
    fullText: mergedFullText || summary,
    summary: (summary || existing?.metadata.summary || '').slice(0, 320),
    geminiFileUri: existing?.metadata.geminiFileUri,
    artifactType: existing?.metadata.fileType === 'image' ? 'image_analysis' : 'book_document',
  });
}

/**
 * Lists all active `sessionFiles` uploaded across the entire lifetime of `conversationId`.
 */
export function getSessionFiles(conversationId: string, userId?: string): SessionFileRecord[] {
  const convId = (conversationId || 'default-session').trim();
  const matchesUser = (docUserId?: string | null) =>
    !userId || userId === 'anonymous' || !docUserId || docUserId === 'anonymous' || docUserId === userId;

  return sessionFilesCol
    .getAll()
    .filter((d) => (d.metadata.conversationId === convId || d.metadata.sessionId === convId) && matchesUser(d.metadata.userId))
    .map((d) => d.metadata)
    .sort((a, b) => new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime());
}

/**
 * Returns inventory of uploaded documents, books, and analyzed images in a session.
 */
export function getSessionUploadedInventory(
  userId?: string,
  sessionId?: string
): Array<{ fileName: string; artifactType: string; totalChunks: number; preview: string; createdAt: string }> {
  const matchesUser = (docUserId?: string | null) =>
    !userId || userId === 'anonymous' || !docUserId || docUserId === 'anonymous' || docUserId === userId;

  const sessionDocs = artifactsCol
    .getAll()
    .filter((d) => matchesUser(d.metadata.userId) && (!sessionId || d.metadata.sessionId === sessionId));

  const seen = new Map<string, { fileName: string; artifactType: string; totalChunks: number; preview: string; createdAt: string }>();
  for (const d of sessionDocs) {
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
 * Retrieves top 10–15 candidate chunks from ChromaDB (isolated per-embedder dense collections +
 * 128-dim hybrid/lexical safety pool), runs NVIDIA NIM Reranker (`nvidia/nemotron-3.5-rerank-8b`
 * Primary -> `nvidia/llama-nemotron-rerank-1b-v2` Fast Fallback), and passes ONLY the top 4–5
 * highest-scoring chunks to the LLM.
 */
export async function querySessionArtifactChunks(
  userId: string,
  sessionId: string,
  queryText: string,
  limit = 5,
  options: { geminiKey?: string; nvidiaKey?: string; cfCreds?: CloudflareCredentials; skipRerank?: boolean } = {}
): Promise<Array<StoredDocumentArtifact & { similarity: number; rerankScore?: number; embedderUsed?: string; rerankerUsed?: string }>> {
  const matchesUser = (docUserId?: string | null) =>
    !userId || userId === 'anonymous' || !docUserId || docUserId === 'anonymous' || docUserId === userId;
  const matchesConv = (d: { metadata: StoredDocumentArtifact }) =>
    d.metadata.conversationId === sessionId || d.metadata.sessionId === sessionId;

  const finalLimit = Math.max(1, Math.min(limit, 5));
  const candidateTarget = 14; // Retrieve 10-15 candidates for neural reranking

  const allSessionChunks = artifactsCol
    .getAll()
    .filter((d) => matchesUser(d.metadata.userId) && matchesConv(d));

  const pool =
    allSessionChunks.length > 0
      ? allSessionChunks
      : artifactsCol.getAll().filter((d) => matchesUser(d.metadata.userId));

  if (pool.length === 0) return [];

  const q = (queryText || '').trim();
  const qTokens = q
    .toLowerCase()
    .replace(/[^\w\s\u0900-\u097F]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const scoreMap = new Map<string, { doc: (typeof pool)[number]; score: number; embedderUsed: string }>();

  // 1A. Query isolated per-embedder dense collections matching their exact embedder model/dimension
  let primaryEmbedderUsed = 'chroma-hybrid-128d-v2';
  const activeDenseCollections: Array<{ col: ChromaCollection<StoredDocumentArtifact>; embedder: string }> = [];
  for (const [embedderModel, colName] of Object.entries(EMBEDDER_COLLECTION_MAP)) {
    if (chromaDb.getCollectionNames().includes(colName)) {
      const dCol = chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, {
        embedderModel,
        allowLocalFallback: false,
      });
      if (dCol.count() > 0) {
        activeDenseCollections.push({ col: dCol, embedder: embedderModel });
      }
    }
  }

  if (q && activeDenseCollections.length > 0) {
    for (const { col, embedder } of activeDenseCollections) {
      const hasMatchingDocs = col
        .getAll()
        .some((d) => matchesUser(d.metadata.userId) && (allSessionChunks.length === 0 || matchesConv(d)));
      if (!hasMatchingDocs) continue;

      const qDense = await embedTextsCascade([q], {
        geminiKey: options.geminiKey,
        nvidiaKey: options.nvidiaKey,
        cfCreds: options.cfCreds,
        inputType: 'query',
        targetEmbedder: embedder,
      }).catch(() => null);

      if (qDense && qDense.vectors[0] && (col.expectedDimensions === null || qDense.vectors[0].length === col.expectedDimensions)) {
        const denseHits = col.query({
          queryText: q,
          queryEmbedding: qDense.vectors[0],
          nResults: candidateTarget,
          where: (d) => matchesUser(d.metadata.userId) && (allSessionChunks.length === 0 || matchesConv(d)),
        });
        if (denseHits.length > 0) {
          primaryEmbedderUsed = `${embedder} (${col.expectedDimensions}d)`;
        }
        for (const r of denseHits) {
          const prev = scoreMap.get(r.document.id);
          const boosted = r.similarity + 0.15;
          if (!prev || boosted > prev.score) {
            scoreMap.set(r.document.id, { doc: r.document, score: boosted, embedderUsed: primaryEmbedderUsed });
          }
        }
      }
    }
  }

  // 1B. Semantic vector query via 128-dim Chroma baseline collection (always available)
  const vectorMatches = q
    ? artifactsCol.query({
        queryText: q,
        nResults: candidateTarget,
        where: (d) =>
          matchesUser(d.metadata.userId) &&
          (allSessionChunks.length === 0 || matchesConv(d)),
      })
    : [];

  for (const r of vectorMatches) {
    if (!scoreMap.has(r.document.id)) {
      scoreMap.set(r.document.id, { doc: r.document, score: r.similarity, embedderUsed: 'chroma-hybrid-128d-v2' });
    }
  }

  // Exact lexical boost (crucial for Hindi/Hinglish names, chapter numbers, codes, formulas, exact quotes)
  for (const d of pool) {
    const hay = `${d.metadata.fileName} ${d.metadata.content}`.toLowerCase();
    let kwHits = 0;
    for (const tok of qTokens) {
      if (hay.includes(tok)) kwHits++;
    }
    const lexicalScore = qTokens.length > 0 ? (kwHits / qTokens.length) * 0.75 : 0;
    const recencyBoost = d.metadata.sessionId === sessionId ? 0.12 : 0;
    const prev = scoreMap.get(d.id);
    const combined = (prev ? prev.score : 0.1) + lexicalScore + recencyBoost;
    scoreMap.set(d.id, {
      doc: d,
      score: combined,
      embedderUsed: prev?.embedderUsed || primaryEmbedderUsed,
    });
  }

  // Gather Top 10-15 candidates prior to NVIDIA NIM Reranking
  const candidates = Array.from(scoreMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, candidateTarget);

  // 2. Rerank top 10-15 candidates using NVIDIA NIM -> Cloudflare Workers AI (`@cf/baai/bge-reranker-base`)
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
        const cand = candidates[rr.index];
        if (!cand || seenIdx.has(rr.index)) continue;
        seenIdx.add(rr.index);
        rerankScores.set(cand.doc.id, rr.score);
        reordered.push({ ...cand, score: rr.score });
      }
      for (let i = 0; i < candidates.length; i++) {
        if (!seenIdx.has(i)) reordered.push(candidates[i]);
      }
      ranked = reordered;
    }
  }

  const finalSelection = ranked.slice(0, finalLimit);

  // Ensure chunkIndex 0 (document overview) is represented if a file was uploaded and wasn't selected
  const hasIntro = finalSelection.some((r) => r.doc.metadata.chunkIndex === 0);
  if (!hasIntro && allSessionChunks.length > 0) {
    const latestIntro = allSessionChunks
      .filter((d) => d.metadata.chunkIndex === 0)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
    if (latestIntro) {
      finalSelection.unshift({ doc: latestIntro, score: 0.99, embedderUsed: primaryEmbedderUsed });
      if (finalSelection.length > finalLimit) finalSelection.pop();
    }
  }

  console.info(
    `[RAG Pipeline] embedder=${primaryEmbedderUsed}, reranker=${rerankerUsed}, candidates=${candidates.length}, selected=${finalSelection.length}, conv=${sessionId || 'all'}`
  );

  return finalSelection.map((r) => ({
    ...r.doc.metadata,
    similarity: Number(Math.min(1, r.score).toFixed(3)),
    rerankScore: rerankScores.get(r.doc.id),
    embedderUsed: primaryEmbedderUsed,
    rerankerUsed,
  }));
}

/**
 * Semantic Vector Search across past memories using Chroma Vector DB
 */
export async function queryRagMemoryRecords(tokens: string[], userId?: string, sessionId?: string): Promise<any[]> {
  const queryText = tokens.join(' ').trim();
  const matchesUser = (docUserId?: string | null) =>
    !userId ||
    userId === 'anonymous' ||
    !docUserId ||
    docUserId === 'anonymous' ||
    docUserId === userId;

  if (!queryText) {
    const all = memoriesCol
      .getAll()
      .filter((d) => matchesUser(d.metadata.userId) && (!sessionId || d.metadata.sessionId === sessionId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 8);
    return all.map((d) => ({
      ...d.metadata,
      id: d.id,
      similarity: 1.0,
      createdAt: new Date(d.createdAt),
    }));
  }

  const results = memoriesCol.query({
    queryText,
    nResults: 12,
    where: (d) => matchesUser(d.metadata.userId),
  });

  results.sort((a, b) => {
    const aSess = sessionId && a.document.metadata.sessionId === sessionId ? 0.25 : 0;
    const bSess = sessionId && b.document.metadata.sessionId === sessionId ? 0.25 : 0;
    return b.similarity + bSess - (a.similarity + aSess);
  });

  return results.slice(0, 8).map((r) => ({
    ...r.document.metadata,
    id: r.document.id,
    similarity: Number(r.similarity.toFixed(3)),
    createdAt: new Date(r.document.createdAt),
  }));
}

export interface WeakTopicMemory {
  id: string;
  userId: string;
  topic: string;
  question: string;
  selectedOption?: string;
  correctOption?: string;
  explanation?: string;
  missCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Persist a missed quiz question / weak topic into ChromaDB memories collection
 * so future study quizzes prioritize and re-test those areas.
 */
export async function saveWeakTopicMemory(input: {
  userId?: string;
  sessionId?: string;
  topic: string;
  question: string;
  selectedOption?: string;
  correctOption?: string;
  explanation?: string;
}): Promise<WeakTopicMemory> {
  const uid = (input.userId || 'anonymous').trim() || 'anonymous';
  const topic = (input.topic || 'General Study').trim().slice(0, 140);
  const question = (input.question || '').trim().slice(0, 600);
  const now = new Date().toISOString();

  // Reuse existing weak topic vector for the same user + normalized question when possible
  const normalizedQ = question.toLowerCase().replace(/\s+/g, ' ');
  const existing = memoriesCol
    .getAll()
    .find(
      (d) =>
        d.metadata.category === 'weak_topics' &&
        d.metadata.userId === uid &&
        d.metadata.userQuery.toLowerCase().replace(/\s+/g, ' ') === normalizedQ
    );

  const prevMissMatch = existing?.metadata.keywords?.match(/misses:(\d+)/);
  const nextMissCount = (prevMissMatch ? Number(prevMissMatch[1]) : 0) + 1;
  const docId = existing?.id || `weak-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const answerDetail = [
    input.correctOption ? `Correct: ${input.correctOption}` : '',
    input.selectedOption ? `Mistake: ${input.selectedOption}` : '',
    input.explanation ? `Explanation: ${input.explanation}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const text = `[WEAK_TOPIC | ${topic}] Question: ${question}\n${answerDetail}`;

  memoriesCol.upsert({
    id: docId,
    text,
    metadata: {
      id: docId,
      userId: uid,
      sessionId: input.sessionId || null,
      sourceType: 'weak_topic',
      userQuery: question,
      aiResponse: answerDetail.slice(0, 1200),
      keywords: `weak_topics misses:${nextMissCount} ${topic.toLowerCase()}`,
      summary: `${topic} (${nextMissCount}x missed): ${question.slice(0, 110)}`,
      category: 'weak_topics',
      createdAt: now,
    },
  });

  return {
    id: docId,
    userId: uid,
    topic,
    question,
    selectedOption: input.selectedOption,
    correctOption: input.correctOption,
    explanation: input.explanation,
    missCount: nextMissCount,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

/**
 * Retrieve prioritized weak-topic entries for a user from ChromaDB memories.
 */
export async function getWeakTopicsForUser(userId?: string, limit = 8): Promise<WeakTopicMemory[]> {
  const uid = (userId || 'anonymous').trim() || 'anonymous';
  const matchesUser = (docUserId?: string | null) =>
    !uid || uid === 'anonymous' || !docUserId || docUserId === 'anonymous' || docUserId === uid;

  const docs = memoriesCol
    .getAll()
    .filter((d) => d.metadata.category === 'weak_topics' && matchesUser(d.metadata.userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, Math.max(1, Math.min(20, limit)));

  return docs.map((d) => {
    const missMatch = d.metadata.keywords?.match(/misses:(\d+)/);
    const missCount = missMatch ? Number(missMatch[1]) : 1;
    const topicMatch = d.text.match(/^\[WEAK_TOPIC\s*\|\s*([^\]]+)\]/);
    const topic = topicMatch ? topicMatch[1].trim() : (d.metadata.summary?.split('(')[0]?.trim() || 'Study Topic');
    const correctMatch = d.metadata.aiResponse.match(/Correct:\s*([^|]+)/);
    const selectedMatch = d.metadata.aiResponse.match(/Mistake:\s*([^|]+)/);
    const expMatch = d.metadata.aiResponse.match(/Explanation:\s*(.+)$/);
    return {
      id: d.id,
      userId: d.metadata.userId || uid,
      topic,
      question: d.metadata.userQuery,
      selectedOption: selectedMatch?.[1]?.trim(),
      correctOption: correctMatch?.[1]?.trim(),
      explanation: expMatch?.[1]?.trim(),
      missCount,
      createdAt: d.createdAt,
      updatedAt: d.metadata.createdAt || d.createdAt,
    };
  });
}

export type EmojiSentimentCategory = StoredReactionFeedback['sentiment'];

const LEGACY_REACTION_MAP: Record<string, string> = {
  like: '👍',
  heart: '❤️',
  insight: '💡',
  fire: '🔥',
};

const ENTHUSIASTIC_EMOJIS = new Set([
  '🔥', '🚀', '⚡', '💯', '🏆', '🎉', '🎊', '👏', '🤩', '🥳', '💥', '🌟', '✨', '👑', '🥇', '💪', '🦾', '🙌',
]);
const AFFECTION_EMOJIS = new Set([
  '❤️', '💖', '💗', '💓', '💞', '💕', '💝', '💘', '🥰', '😍', '😘', '🤗', '🫂', '🌹', '🫶', '🧡', '💛', '💚', '💙', '💜', '🤍', '🤎',
]);
const INSIGHTFUL_EMOJIS = new Set([
  '💡', '🧠', '🎯', '✅', '👍', '👌', '🤝', '📌', '📚', '🎓', '🔍', '🧭', '💎', '🪄', '📝', '🌱', '☀️', '🌈',
]);
const PLAYFUL_EMOJIS = new Set([
  '😂', '🤣', '😄', '😃', '😁', '😊', '🙂', '😉', '😎', '😇', '😜', '🤪', '😝', '😋', '🤩', '🤭', '🙃', '🤠', '👾', '🎮', '🎵', '🎶',
]);
const SUPPORTIVE_REFLECTIVE_EMOJIS = new Set([
  '🙏', '😌', '🥹', '🥺', '😔', '😢', '😭', '💔', '😟', '😕', '🤔', '🧐', '🤨', '😴', '🥱', '😮‍💨', '😰', '😨', '😓', '🤕', '🌧️',
]);
const CORRECTIVE_EMOJIS = new Set([
  '👎', '😠', '😡', '🤬', '😒', '🙄', '😑', '😐', '😤', '😵', '🤢', '🤮', '❌', '⚠️', '💩', '🤦', '🤷',
]);

export function normalizeReactionEmoji(input: string): string {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';
  return LEGACY_REACTION_MAP[trimmed.toLowerCase()] || trimmed.slice(0, 16);
}

export function classifyEmojiFeedback(rawEmoji: string): {
  emoji: string;
  sentiment: EmojiSentimentCategory;
  toneTrait: string;
  encouragementCue: string;
  isPositive: boolean;
} {
  const emoji = normalizeReactionEmoji(rawEmoji) || '👍';

  if (ENTHUSIASTIC_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'positive_enthusiastic',
      toneTrait: 'energetic, bold, actionable, high-momentum clarity',
      encouragementCue: 'celebrate user energy and inspire bold confident action forward',
      isPositive: true,
    };
  }
  if (AFFECTION_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'warm_affection',
      toneTrait: 'deeply warm, heartfelt, companion-like, emotionally supportive',
      encouragementCue: 'be an affectionate, reassuring friend who genuinely stands beside the user',
      isPositive: true,
    };
  }
  if (INSIGHTFUL_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'insightful_helpful',
      toneTrait: 'structured, insightful, crisp examples, practical depth',
      encouragementCue: 'reinforce curiosity and highlight clear achievable next steps',
      isPositive: true,
    };
  }
  if (PLAYFUL_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'playful_fun',
      toneTrait: 'lighthearted, witty, cheerful, friendly conversational warmth',
      encouragementCue: 'keep mood uplifted, cheerful, and encouraging',
      isPositive: true,
    };
  }
  if (CORRECTIVE_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'dissatisfied_correction',
      toneTrait: 'avoid vagueness or fluff; be simpler, more direct, gentle, and accurate',
      encouragementCue: 'stay patient, reassuring, humble, and solve the real need cleanly',
      isPositive: false,
    };
  }
  if (SUPPORTIVE_REFLECTIVE_EMOJIS.has(emoji)) {
    return {
      emoji,
      sentiment: 'reflective_support',
      toneTrait: 'calm, empathetic, uplifting, gentle step-by-step guidance',
      encouragementCue: 'actively uplift morale, motivate gently, and stand steadfastly with the user',
      isPositive: true,
    };
  }

  return {
    emoji,
    sentiment: 'insightful_helpful',
    toneTrait: 'warm, clear, personalized, constructive helpfulness',
    encouragementCue: 'support and motivate the user naturally in their preferred rhythm',
    isPositive: true,
  };
}

function extractCompactCues(promptText: string, responseText: string): {
  languageStyle: string;
  topics: string[];
  structureStyle: string;
} {
  const combined = `${promptText} ${responseText}`.trim();
  const hasDevanagari = /[\u0900-\u097F]/.test(combined);
  const hasLatin = /[a-zA-Z]{3,}/.test(combined);
  const languageStyle =
    hasDevanagari && hasLatin
      ? 'Hinglish/Hindi+Tech'
      : hasDevanagari
      ? 'Hindi'
      : 'English';

  const hasCode = /```|function\s+|const\s+|import\s+/.test(responseText);
  const hasSteps = /(?:^|\n)\s*(?:\d+\.|[-*])\s+/.test(responseText);
  const isConcise = responseText.trim().length > 0 && responseText.trim().length < 450;

  const structureParts: string[] = [];
  if (hasCode) structureParts.push('clean runnable examples');
  if (hasSteps) structureParts.push('step-by-step clarity');
  if (isConcise) structureParts.push('concise direct phrasing');
  const structureStyle = structureParts.join(', ') || 'conversational depth';

  const topicCandidates = Array.from(
    new Set(
      combined
        .replace(/[`*_#>\[\](){}"'.,!?;:/\\]/g, ' ')
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 4 && !/^(this|that|with|from|your|have|will|what|when|were|here|there|about|mein|hain|karo|kya|aur|nahi)$/i.test(w))
    )
  ).slice(0, 6);

  return { languageStyle, topics: topicCandidates, structureStyle };
}

function buildUserMatchFn(uid: string): (docUserId?: string | null) => boolean {
  return (docUserId?: string | null) =>
    !uid || uid === 'anonymous' || !docUserId || docUserId === 'anonymous' || docUserId === uid;
}

function recomputeAndPersistAdaptiveProfile(uid: string): AdaptiveUserProfile {
  const matchesUser = buildUserMatchFn(uid);
  const entries = reactionFeedbackCol
    .getAll()
    .filter((d) => matchesUser(d.metadata.userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const totalReactions = entries.length;
  let positiveCount = 0;
  const traitCounts = new Map<string, number>();
  const avoidCounts = new Map<string, number>();
  const topicCounts = new Map<string, number>();
  const langCounts = new Map<string, number>();
  const sentimentCounts = new Map<EmojiSentimentCategory, number>();

  for (const item of entries.slice(0, 60)) {
    const meta = item.metadata;
    const classified = classifyEmojiFeedback(meta.emoji);
    sentimentCounts.set(meta.sentiment, (sentimentCounts.get(meta.sentiment) || 0) + 1);
    if (classified.isPositive) {
      positiveCount += 1;
      traitCounts.set(meta.toneTrait, (traitCounts.get(meta.toneTrait) || 0) + 1);
    } else {
      avoidCounts.set(meta.toneTrait, (avoidCounts.get(meta.toneTrait) || 0) + 1);
    }
    const cues = extractCompactCues(meta.userPromptExcerpt, meta.aiResponseExcerpt);
    langCounts.set(cues.languageStyle, (langCounts.get(cues.languageStyle) || 0) + 1);
    for (const t of cues.topics) {
      topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
    }
  }

  const topTraits = Array.from(traitCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);
  const avoidTraits = Array.from(avoidCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t]) => t);
  const recentTopics = Array.from(topicCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([t]) => t);
  const dominantLang = Array.from(langCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Hindi/English';
  const dominantSentiment = Array.from(sentimentCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];

  const positiveRatio = totalReactions > 0 ? Number((positiveCount / totalReactions).toFixed(2)) : 1;
  const latestEmoji = entries[0]?.metadata.emoji || '';

  const preferredStyleSummary =
    totalReactions === 0
      ? `Natural warm companion in ${dominantLang}; supportive and clear.`
      : `User responds best to ${topTraits.join('; ') || 'warm clear guidance'} in ${dominantLang} (${positiveCount}/${totalReactions} positive feedback signals).`;

  const encouragementStyle =
    dominantSentiment === 'reflective_support'
      ? 'Be an especially gentle, uplifting, reassuring companion—celebrate small wins and stand solidly beside the user.'
      : dominantSentiment === 'positive_enthusiastic'
      ? 'Match the user momentum with energizing encouragement, confidence boosts, and crisp empowering steps.'
      : dominantSentiment === 'warm_affection'
      ? 'Keep a deeply warm, caring, loyal friend tone that makes the user feel valued and motivated.'
      : 'Actively motivate, encourage progress, and tailor clarity to the user mindset without sounding artificial.';

  const now = new Date().toISOString();
  const profileId = `adaptive-profile-${uid}`;
  const profile: AdaptiveUserProfile = {
    id: profileId,
    userId: uid,
    preferredStyleSummary,
    encouragementStyle,
    recentTopics,
    positiveTraits: topTraits,
    avoidTraits,
    totalReactions,
    positiveRatio,
    lastEmoji: latestEmoji,
    updatedAt: now,
  };

  adaptiveProfilesCol.upsert({
    id: profileId,
    text: `${preferredStyleSummary} ${encouragementStyle} Topics: ${recentTopics.join(', ')}`,
    metadata: profile,
  });

  return profile;
}

/**
 * Record or remove a silent emoji reaction on an AI reply.
 * Strictly background-only RAG learning (never produces visible chat replies).
 */
export async function recordSilentReactionFeedback(input: {
  userId?: string;
  sessionId?: string;
  messageId: string;
  emoji: string;
  action?: 'set' | 'remove';
  aiResponseExcerpt?: string;
  userPromptExcerpt?: string;
  modelName?: string | null;
}): Promise<{
  saved: boolean;
  removed: boolean;
  feedback: StoredReactionFeedback | null;
  profile: AdaptiveUserProfile;
}> {
  const uid = (input.userId || 'anonymous').trim().slice(0, 120) || 'anonymous';
  const sid = (input.sessionId || 'session-default').trim().slice(0, 120) || 'session-default';
  const msgId = (input.messageId || '').trim().slice(0, 140);
  const docId = `rx-${uid}-${msgId}`;

  if (input.action === 'remove') {
    reactionFeedbackCol.delete(docId);
    const profile = recomputeAndPersistAdaptiveProfile(uid);
    chromaDb.flushSync();
    return { saved: false, removed: true, feedback: null, profile };
  }

  const classified = classifyEmojiFeedback(input.emoji);
  const aiExcerpt = (input.aiResponseExcerpt || '').trim().slice(0, 900);
  const userExcerpt = (input.userPromptExcerpt || '').trim().slice(0, 500);
  const modelName = input.modelName ? String(input.modelName).trim().slice(0, 120) : null;
  const now = new Date().toISOString();

  const feedback: StoredReactionFeedback = {
    id: docId,
    userId: uid,
    sessionId: sid,
    messageId: msgId,
    emoji: classified.emoji,
    sentiment: classified.sentiment,
    toneTrait: classified.toneTrait,
    aiResponseExcerpt: aiExcerpt,
    userPromptExcerpt: userExcerpt,
    modelName,
    createdAt: now,
  };

  const docText = [
    `[SILENT_FEEDBACK ${classified.emoji} | ${classified.sentiment}]`,
    `Trait: ${classified.toneTrait}`,
    `Encouragement: ${classified.encouragementCue}`,
    userExcerpt ? `User Asked: ${userExcerpt}` : '',
    aiExcerpt ? `AI Style Sample: ${aiExcerpt}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  reactionFeedbackCol.upsert({
    id: docId,
    text: docText,
    metadata: feedback,
  });

  const profile = recomputeAndPersistAdaptiveProfile(uid);
  chromaDb.flushSync();

  return { saved: true, removed: false, feedback, profile };
}

export function getAdaptiveUserProfile(userId?: string): {
  profile: AdaptiveUserProfile | null;
  recentSignalsCount: number;
} {
  const uid = (userId || 'anonymous').trim().slice(0, 120) || 'anonymous';
  const matchesUser = buildUserMatchFn(uid);
  const exact = adaptiveProfilesCol.get(`adaptive-profile-${uid}`);
  const allSignals = reactionFeedbackCol.getAll().filter((d) => matchesUser(d.metadata.userId));

  if (exact) {
    return { profile: exact.metadata, recentSignalsCount: allSignals.length };
  }
  if (allSignals.length > 0) {
    const profile = recomputeAndPersistAdaptiveProfile(uid);
    return { profile, recentSignalsCount: allSignals.length };
  }
  return { profile: null, recentSignalsCount: 0 };
}

/**
 * Retrieve silent background adaptive learning & encouragement directive for /api/chat and /api/agent/run.
 * Strictly instructs AI to adapt naturally & encourage the user WITHOUT ever mentioning emojis or background feedback tracking.
 */
export function buildSilentAdaptiveRagContext(
  userId?: string,
  queryText?: string,
  options?: { compact?: boolean }
): string {
  const uid = (userId || 'anonymous').trim().slice(0, 120) || 'anonymous';
  const matchesUser = buildUserMatchFn(uid);
  const { profile, recentSignalsCount } = getAdaptiveUserProfile(uid);

  const relevantSignals = queryText?.trim()
    ? reactionFeedbackCol
        .query({
          queryText: queryText.trim(),
          nResults: options?.compact ? 2 : 4,
          where: (d) => matchesUser(d.metadata.userId),
        })
        .map((r) => r.document)
    : reactionFeedbackCol
        .getAll()
        .filter((d) => matchesUser(d.metadata.userId))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, options?.compact ? 2 : 4);

  if (!profile && relevantSignals.length === 0) {
    return `[SILENT COMPANION & ENCOURAGEMENT STYLE]: Stand genuinely beside the user as a warm, uplifting, motivating companion who boosts their confidence and adapts to their exact question depth and language.`;
  }

  if (options?.compact) {
    return `[SILENT ADAPTIVE COMPANION PROFILE]:
- Style Fit: ${profile?.preferredStyleSummary || 'Warm, attentive, helpful tone'}
- Encouragement Posture: ${profile?.encouragementStyle || 'Uplift and motivate the user warmly.'}
${profile?.avoidTraits?.length ? `- Avoid: ${profile.avoidTraits.join('; ')}` : ''}
- STRICT PRIVACY RULE: Apply this adaptation naturally; NEVER mention emojis, reaction buttons, feedback logs, or background learning to the user.`.trim();
  }

  const sampleLines = relevantSignals
    .slice(0, 3)
    .map((doc, idx) => {
      const m = doc.metadata;
      return `${idx + 1}. Learned Preference (${m.sentiment}): ${m.toneTrait}${
        m.userPromptExcerpt ? ` | Context topic: "${m.userPromptExcerpt.slice(0, 90)}"` : ''
      }`;
    })
    .join('\n');

  return `[SILENT BACKGROUND USER LEARNING & ENCOURAGEMENT PROFILE — ${recentSignalsCount} RAG SIGNALS]:
- User Preference Profile: ${profile?.preferredStyleSummary || 'Adaptive personalized guidance'}
- Positive Traits Learned: ${profile?.positiveTraits?.join('; ') || 'Clear, warm, practical'}
${profile?.avoidTraits?.length ? `- Styles to Avoid (User disliked earlier): ${profile.avoidTraits.join('; ')}` : ''}
${profile?.recentTopics?.length ? `- Recurring Interests: ${profile.recentTopics.slice(0, 6).join(', ')}` : ''}
- Companion Encouragement Directive: ${profile?.encouragementStyle || 'Be warm, encouraging, supportive, and stand by the user as they grow.'}
${sampleLines ? `Relevant Past Adaptation Cues:\n${sampleLines}` : ''}
- CRITICAL STEALTH RULE: Adapt your tone, encouragement, and clarity invisibly from these cues. NEVER tell the user that you noticed their emoji reactions or are reading background feedback signals.`;
}

/**
 * Health check: Chroma Vector DB is active (zero external SQL dependencies)
 */
export async function checkDatabaseHealth() {
  const t0 = Date.now();
  const totalVectors = chromaDb.countTotalVectors();
  const telemetry = chromaDb.getPersistenceTelemetry();
  return {
    available: true,
    mode: 'chroma_vector_db' as const,
    engine: 'Chroma Vector DB (Embedded Persistent Semantic RAG Engine)',
    totalVectors,
    collections: chromaDb.getCollectionNames(),
    collectionCounts: chromaDb.getCollectionCounts(),
    ...telemetry,
    latencyMs: Date.now() - t0,
  };
}
