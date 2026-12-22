/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mitra AI Chroma Vector DB & RAG Memory Store (v3 Upgraded Memory Engine) (Audited & Verified)
 *
 * Capabilities:
 * - Strict authenticated user ownership & fail-closed anonymous/guest rejection
 * - Clear separation between Short-Term Conversation Memory and Long-Term Persistent Memory
 * - Genuine neural dense embeddings (Gemini / NVIDIA NIM / Cloudflare) isolated by model+dimension
 *   paired with explicit 'lexical_hash_v2' 128-dim fallback (never misrepresented as neural)
 * - SHA-256 duplicate detection & memory consolidation
 * - Structure-aware document chunking, metadata filtering, pagination, and hybrid ranking
 * - Non-blocking concurrency locks, complete user-scoped deletion, and verified non-destructive migrations
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { getSupabaseAdmin, isSupabaseConfigured } from '../lib/supabaseAdmin.ts';
import {
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  CHROMA_SCHEMA_VERSION,
  CHROMA_VECTOR_DIMENSIONS,
  chromaDb,
  classifyEmbedderModel,
  cosineSimilarity,
  extractDocumentUid,
  persistDocToSupabase,
  tokenizeText,
  type ChromaBackupSnapshot,
  type ChromaCollection,
  type ChromaVectorDocument,
  type EmbeddingKind,
} from './chromaVectorStore.ts';
import { embedWithNvidiaNim, rerankWithNvidiaNim, resolveNvidiaApiKey } from '../lib/nvidiaGateway.ts';
import {
  embedWithCloudflare,
  rerankWithCloudflare,
  resolveCloudflareCredentials,
  type CloudflareCredentials,
} from '../lib/cloudflareGateway.ts';

export type MemoryTier = 'short_term' | 'long_term';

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
  memoryTier?: 'short_term';
  contentHash?: string;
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
  memoryTier?: MemoryTier;
  importanceScore?: number;
  consolidatedCount?: number;
  contentHash?: string;
  embeddingModel?: string;
  embeddingVersion?: string;
  embeddingKind?: EmbeddingKind;
  sectionHeading?: string;
  isSuperseded?: boolean;
  supersededBy?: string;
  factTopicKey?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface StoredLiveMemory {
  id: string;
  userId: string;
  sessionId: string;
  summary: string;
  transcriptText: string;
  sourceType: string;
  durationSec: number;
  memoryTier?: 'long_term';
  contentHash?: string;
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
  sectionHeading?: string;
  charStart?: number;
  charEnd?: number;
  contentHash?: string;
  embeddingModel?: string;
  embeddingVersion?: string;
  embeddingKind?: EmbeddingKind;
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
  contentHash?: string;
  embedderModel?: string;
  embedderUsed?: string;
  embeddingKind?: EmbeddingKind;
  neuralChunksIndexed?: number;
  reused?: boolean;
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

// Core Chroma Vector Collections
const usersCol = chromaDb.getOrCreateCollection<StoredUser>('users');
const sessionsCol = chromaDb.getOrCreateCollection<Record<string, any>>('sessions');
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

export const MEMORY_NEURAL_COLLECTION_MAP: Record<string, string> = {
  'gemini-embedding-2': 'memories_neural_gemini_embed2',
  'gemini-embedding-001': 'memories_neural_gemini_embed001',
  'nvidia/nemotron-3.5-embed-8b': 'memories_neural_nemotron_embed8b',
  'nvidia/nemotron-3.5-embed-1b': 'memories_neural_nemotron_embed1b',
  '@cf/google/embeddinggemma-2': 'memories_neural_cf_embeddinggemma_2',
  '@cf/baai/bge-m3': 'memories_neural_cf_bge_m3',
  '@cf/baai/bge-large-en-v1.5': 'memories_neural_cf_bge_large_en',
  '@cf/qwen/qwen3-embedding-0.6b': 'memories_neural_cf_qwen3_emb_06b',
  '@cf/google/embeddinggemma-300m': 'memories_neural_cf_embeddinggemma_300m',
};

export type NeuralEmbedderOverrideFn = (
  inputs: string[],
  options: { inputType?: 'passage' | 'query'; targetEmbedder?: string }
) => Promise<{
  vectors: number[][];
  modelId: string;
  dimensions: number;
  provider: 'gemini' | 'nvidia' | 'cloudflare' | 'test-neural';
} | null>;

let testNeuralEmbedderOverride: NeuralEmbedderOverrideFn | null = null;

/**
 * Test-only hook to inject deterministic neural semantic vectors without network calls.
 * Pass null to restore normal production cascade.
 */
export function setNeuralEmbedderOverrideForTests(fn: NeuralEmbedderOverrideFn | null): void {
  testNeuralEmbedderOverride = fn;
}

export function getPerEmbedderCollection(
  embedderModel: string,
  expectedDimensions?: number
): ChromaCollection<StoredDocumentArtifact> {
  const colName =
    EMBEDDER_COLLECTION_MAP[embedderModel] ||
    `docs_${embedderModel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
  const prov = classifyEmbedderModel(embedderModel, expectedDimensions);
  return chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, {
    embedderModel,
    embedderVersion: prov.embeddingVersion,
    embeddingKind: 'neural_dense',
    expectedDimensions: expectedDimensions ?? null,
    allowLocalFallback: false,
  });
}

export function getNeuralMemoryCollectionName(embedderModel: string): string {
  return (
    MEMORY_NEURAL_COLLECTION_MAP[embedderModel] ||
    `memories_neural_${embedderModel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`
  );
}

export function getPerEmbedderMemoryCollection(
  embedderModel: string,
  expectedDimensions?: number
): ChromaCollection<StoredMemory> {
  const colName = getNeuralMemoryCollectionName(embedderModel);
  const prov = classifyEmbedderModel(embedderModel, expectedDimensions);
  return chromaDb.getOrCreateCollection<StoredMemory>(colName, {
    embedderModel,
    embedderVersion: prov.embeddingVersion,
    embeddingKind: 'neural_dense',
    expectedDimensions: expectedDimensions ?? null,
    allowLocalFallback: false,
  });
}

export function computeContentHash(text: string): string {
  const canonical = (text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(tokenizeText(a));
  const setB = new Set(tokenizeText(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

const STOPWORDS_EN = new Set([
  'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'a', 'an', 'and', 'or', 'but',
  'if', 'then', 'than', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'about', 'from', 'as',
  'into', 'like', 'through', 'after', 'over', 'between', 'out', 'against', 'during', 'without',
  'before', 'under', 'around', 'among', 'what', 'which', 'who', 'whom', 'this', 'that', 'these',
  'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'me', 'you', 'him', 'she', 'it',
  'we', 'they', 'do', 'does', 'did', 'have', 'has', 'had', 'will', 'would', 'should', 'could',
  'can', 'may', 'might', 'must', 'actually', 'really', 'now', 'currently', 'today', 'please',
]);

function extractMeaningfulTerms(text: string): string[] {
  return tokenizeText(text).filter((t) => t.length >= 2 && !STOPWORDS_EN.has(t));
}

export function extractMemoryPreferenceTopicKey(text: string): string | null {
  const clean = (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const favMatch = clean.match(/\b(?:my\s+)?favou?rite\s+([a-z]{2,24})\s+(?:is|are)\b/);
  if (favMatch?.[1]) return `pref:favorite:${favMatch[1]}`;

  const prefSlotMatch = clean.match(/\bi\s+(?:now\s+|actually\s+)?prefer\s+(?:the\s+)?([a-z]{2,24})\s+(?:theme|mode|language|model|editor|browser)\b/);
  if (prefSlotMatch?.[1]) return `pref:setting:${prefSlotMatch[1]}`;

  if (/\b(?:dark\s+mode|light\s+mode|ui\s+theme|color\s+theme)\b/.test(clean)) {
    return 'pref:ui_theme';
  }
  if (/\b(?:i\s+live\s+in|i\s+moved\s+to|i\s+am\s+based\s+in|my\s+(?:current\s+)?city\s+is)\b/.test(clean)) {
    return 'profile:location';
  }
  if (/\b(?:my\s+name\s+is|call\s+me)\b/.test(clean)) {
    return 'profile:name';
  }
  if (/\b(?:i\s+work\s+as|my\s+(?:job|role|title)\s+is)\b/.test(clean)) {
    return 'profile:role';
  }
  if (/\bmy\s+timezone\s+is\b/.test(clean)) {
    return 'profile:timezone';
  }
  return null;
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
  provider: 'gemini' | 'nvidia' | 'cloudflare' | 'test-neural';
  embeddingKind: 'neural_dense';
  embeddingVersion: string;
} | null> {
  if (!inputs || inputs.length === 0) return null;

  if (testNeuralEmbedderOverride) {
    const customRes = await testNeuralEmbedderOverride(inputs, {
      inputType: options.inputType,
      targetEmbedder: options.targetEmbedder,
    });
    if (customRes && customRes.vectors.length === inputs.length) {
      const prov = classifyEmbedderModel(customRes.modelId, customRes.dimensions);
      return {
        ...customRes,
        embeddingKind: 'neural_dense',
        embeddingVersion: prov.embeddingVersion,
      };
    }
  }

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
          const prov = classifyEmbedderModel(modelId, dims);
          console.info(`[RAG Embed] Model=${modelId} (Google Gemini), dims=${dims}, count=${vectors.length}`);
          return {
            vectors,
            modelId,
            dimensions: dims,
            provider: 'gemini',
            embeddingKind: 'neural_dense',
            embeddingVersion: prov.embeddingVersion,
          };
        }
      } catch (gemErr: any) {
        console.warn(`[RAG Embed] ${modelId} failed (${gemErr?.message || gemErr}), trying fallback...`);
      }
    }
  }

  // 2. NVIDIA NIM Embeddings: nvidia/nemotron-3.5-embed-1b -> nvidia/nemotron-3.5-embed-8b
  const shouldTryNvidia =
    nvKey && (!target || target.startsWith('nvidia/nemotron-3.5-embed'));
  if (shouldTryNvidia) {
    const nvRes = await embedWithNvidiaNim(inputs, nvKey, {
      inputType: options.inputType || 'passage',
      preferredModel: target && target.startsWith('nvidia/') ? target : undefined,
      strictPreferredOnly: Boolean(target && target.startsWith('nvidia/')),
    });
    if (nvRes && nvRes.vectors.length === inputs.length) {
      const prov = classifyEmbedderModel(nvRes.modelId, nvRes.dimensions);
      return {
        vectors: nvRes.vectors,
        modelId: nvRes.modelId,
        dimensions: nvRes.dimensions,
        provider: 'nvidia',
        embeddingKind: 'neural_dense',
        embeddingVersion: prov.embeddingVersion,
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
      const prov = classifyEmbedderModel(cfRes.modelId, cfRes.dimensions);
      return {
        vectors: cfRes.vectors,
        modelId: cfRes.modelId,
        dimensions: cfRes.dimensions,
        provider: 'cloudflare',
        embeddingKind: 'neural_dense',
        embeddingVersion: prov.embeddingVersion,
      };
    }
  }

  return null;
}

/**
 * Normalizes a verified userId and rejects empty, anonymous, guest, or shared dev identities (fail-closed).
 */
export function normalizeAuthenticatedUserId(userId?: string | null): string {
  const trimmed = typeof userId === 'string' ? userId.trim() : '';
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower === 'anonymous' ||
    lower === 'anon' ||
    lower === 'anonymous-device' ||
    lower === 'anonymous-user' ||
    lower === 'guest' ||
    lower.startsWith('guest-') ||
    lower === 'dev_user' ||
    lower === 'default_user' ||
    lower === 'default-user'
  ) {
    return '';
  }
  return trimmed;
}

/**
 * Strict user-isolation check: returns true ONLY when both requestUserId and docUserId
 * are valid authenticated user IDs and match identically. Never leaks anonymous or cross-user records.
 */
export function isStrictUserOwner(requestUserId?: string | null, docUserId?: string | null): boolean {
  const reqUid = normalizeAuthenticatedUserId(requestUserId);
  const ownerUid = normalizeAuthenticatedUserId(docUserId);
  if (!reqUid || !ownerUid) return false;
  return reqUid === ownerUid;
}

export async function upsertUserProfile(input: {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoUrl?: string | null;
}): Promise<void> {
  const uid = normalizeAuthenticatedUserId(input.uid);
  if (!uid) {
    throw new Error('Authenticated userId is required to persist user profile');
  }
  await chromaDb.withWriteLock(`user:${uid}`, async () => {
    await usersCol.getByUserAsync(uid);
    const existing = usersCol.get(uid);
    const now = new Date().toISOString();
    const profile: StoredUser = {
      uid,
      email: input.email || null,
      displayName: input.displayName || null,
      photoUrl: input.photoUrl || null,
      createdAt: existing?.createdAt || now,
    };

    await usersCol.upsertAsync({
      id: uid,
      text: `${input.displayName || ''} ${input.email || ''}`.trim(),
      metadata: profile,
    });
  });
}

function getActiveNeuralMemoryCollections(): Array<{ col: ChromaCollection<StoredMemory>; embedder: string }> {
  const active: Array<{ col: ChromaCollection<StoredMemory>; embedder: string }> = [];
  for (const colName of chromaDb.getCollectionNames()) {
    if (!colName.startsWith('memories_neural_')) continue;
    const mappedEmbedder =
      Object.entries(MEMORY_NEURAL_COLLECTION_MAP).find(([, name]) => name === colName)?.[0] ||
      colName.replace(/^memories_neural_/, '');
    const col = chromaDb.getOrCreateCollection<StoredMemory>(colName, {
      embedderModel: mappedEmbedder,
      allowLocalFallback: false,
    });
    if (col.count() > 0) {
      active.push({ col, embedder: col.embedderModel || mappedEmbedder });
    }
  }
  return active;
}

/**
 * Explicit Short-Term Conversation Memory retrieval (active session sliding context with pagination).
 */
export async function getShortTermConversationMemory(
  userId?: string,
  sessionId?: string,
  options: { limit?: number; offset?: number; queryText?: string } = {}
): Promise<{
  items: Array<{
    id: string;
    role: string;
    text: string;
    sessionId: string;
    memoryTier: 'short_term';
    similarity?: number;
    createdAt: string;
  }>;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 14));
  const offset = Math.max(0, Number(options.offset) || 0);
  if (!verifiedUid) {
    return { items: [], total: 0, limit, offset, hasMore: false };
  }

  const sid = (sessionId || '').trim();
  const baseDocs = sid
    ? await messagesCol.getByUserSessionAsync(verifiedUid, sid)
    : await messagesCol.getByUserAsync(verifiedUid);
  const q = (options.queryText || '').trim();

  if (!q) {
    const sorted = baseDocs
      .filter((d) => isStrictUserOwner(verifiedUid, d.metadata.userId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const sliced = sorted.slice(offset, offset + limit);
    return {
      items: sliced.map((d) => ({
        id: d.id,
        role: d.metadata.role,
        text: d.text,
        sessionId: d.metadata.sessionId,
        memoryTier: 'short_term',
        similarity: 1.0,
        createdAt: d.createdAt,
      })),
      total: sorted.length,
      limit,
      offset,
      hasMore: offset + sliced.length < sorted.length,
    };
  }

  const allMatches = await messagesCol.queryAsync({
    queryText: q,
    userId: verifiedUid,
    sessionId: sid || undefined,
    nResults: Math.max(limit + offset, 50),
    where: (d) => isStrictUserOwner(verifiedUid, d.metadata.userId),
  });
  const total = allMatches.length;
  const page = allMatches.slice(offset, offset + limit);

  return {
    items: page.map((r) => ({
      id: r.document.id,
      role: r.document.metadata.role,
      text: r.document.text,
      sessionId: r.document.metadata.sessionId,
      memoryTier: 'short_term',
      similarity: Number(r.similarity.toFixed(3)),
      createdAt: r.document.createdAt,
    })),
    total,
    limit,
    offset,
    hasMore: offset + page.length < total,
  };
}

/**
 * Explicit Long-Term Persistent Memory writer with SHA-256 + high-similarity duplicate consolidation
 * and optional neural dense embedding indexing into isolated per-embedder memory collections.
 */
export async function saveLongTermMemory(input: {
  userId?: string;
  sessionId?: string | null;
  sourceType?: string;
  userQuery: string;
  aiResponse: string;
  summary?: string;
  category?: string;
  keywords?: string;
  importanceScore?: number;
  sectionHeading?: string;
  geminiKey?: string;
  nvidiaKey?: string;
  cfCreds?: CloudflareCredentials;
  skipNeuralEmbed?: boolean;
}): Promise<{
  id: string;
  consolidated: boolean;
  consolidatedCount: number;
  embeddingModel: string;
  embeddingKind: EmbeddingKind;
}> {
  const uid = normalizeAuthenticatedUserId(input.userId);
  if (!uid) {
    throw new Error('Authenticated userId is required to save long-term memory');
  }

  return chromaDb.withWriteLock(`user:${uid}`, async () => {
    const cleanQuery = (input.userQuery || '').trim().slice(0, 4000);
    const cleanReply = (input.aiResponse || '').trim().slice(0, 4000);
    const combinedText = `User: ${cleanQuery}\nAI: ${cleanReply}`.trim();
    const contentHash = computeContentHash(`${cleanQuery}\n${cleanReply}`);
    const now = new Date().toISOString();
    const category =
      input.category ||
      (cleanQuery.toLowerCase().includes('code') || cleanReply.includes('```') ? 'code' : input.sourceType || 'chat');

    // 1. Exact duplicate lookup via O(1) hash index (same user + same contentHash + compatible category)
    const userMemsAll = await memoriesCol.getByUserAsync(uid);
    const exactCandidates = memoriesCol.findByContentHash(uid, contentHash);
    let existingDup = exactCandidates.find(
      (d) =>
        isStrictUserOwner(uid, d.metadata.userId) &&
        (d.metadata.category || 'chat') === category
    );

    // 2. High-similarity near-duplicate check within same user + category
    if (!existingDup && cleanQuery.length >= 10) {
      const userMems = userMemsAll.filter((d) => (d.metadata.category || 'chat') === category);
      for (const candidate of userMems.slice(-80)) {
        const simQ = tokenJaccardSimilarity(cleanQuery, candidate.metadata.userQuery || '');
        const simFull = tokenJaccardSimilarity(combinedText, candidate.text || '');
        if ((simQ >= 0.92 && simFull >= 0.85) || (simQ >= 0.96 && simFull >= 0.65)) {
          existingDup = candidate;
          break;
        }
      }
    }

    const derivedKeywords =
      input.keywords ||
      cleanQuery
        .toLowerCase()
        .replace(/[^\w\s\u0900-\u097F]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
        .slice(0, 15)
        .join(' ');

    if (existingDup) {
      const prevCount = Number(existingDup.metadata.consolidatedCount) || 1;
      const nextCount = prevCount + 1;
      const prevImp = Number(existingDup.metadata.importanceScore) || 0.5;
      const nextImp = Math.min(1.0, Math.max(prevImp, Number(input.importanceScore) || 0.5) + 0.1);
      const mergedKw = Array.from(
        new Set(
          `${existingDup.metadata.keywords || ''} ${derivedKeywords}`
            .split(/\s+/)
            .map((w) => w.trim())
            .filter(Boolean)
        )
      )
        .slice(0, 24)
        .join(' ');

      const nextReply = cleanReply.length > (existingDup.metadata.aiResponse || '').length ? cleanReply : existingDup.metadata.aiResponse;
      const nextSummary =
        input.summary ||
        existingDup.metadata.summary ||
        `${cleanQuery.slice(0, 80)} -> ${nextReply.slice(0, 120)}`;

      await memoriesCol.updateAsync(existingDup.id, {
        text: `User: ${existingDup.metadata.userQuery || cleanQuery}\nAI: ${nextReply}`,
        metadata: {
          aiResponse: nextReply,
          summary: nextSummary,
          keywords: mergedKw,
          consolidatedCount: nextCount,
          importanceScore: Number(nextImp.toFixed(2)),
          memoryTier: 'long_term',
          contentHash,
          updatedAt: now,
        },
      });

      return {
        id: existingDup.id,
        consolidated: true,
        consolidatedCount: nextCount,
        embeddingModel: existingDup.embeddingModel || BASELINE_EMBEDDER_MODEL,
        embeddingKind: existingDup.embeddingKind || 'lexical_hash_v2',
      };
    }

    const stableHash = crypto
      .createHash('sha256')
      .update(`${uid}:${category}:${contentHash}`)
      .digest('hex')
      .slice(0, 16);
    const memoryId = `mem-${stableHash}`;
    const importanceScore = Number.isFinite(Number(input.importanceScore))
      ? Math.min(1, Math.max(0.1, Number(input.importanceScore)))
      : 0.6;

    // Optional genuine neural dense embedding computed before write so memoriesCol performs a single durable upsert
    let finalModel = BASELINE_EMBEDDER_MODEL;
    let finalVersion = BASELINE_EMBEDDER_VERSION;
    let finalKind: EmbeddingKind = 'lexical_hash_v2';
    let denseResult: { modelId: string; embeddingVersion: string; dimensions: number; vectors: number[][] } | null = null;
    if (!input.skipNeuralEmbed) {
      try {
        const dense = await embedTextsCascade([combinedText], {
          geminiKey: input.geminiKey,
          nvidiaKey: input.nvidiaKey,
          cfCreds: input.cfCreds,
          inputType: 'passage',
        });
        if (dense && dense.vectors[0]) {
          denseResult = dense;
          finalModel = dense.modelId;
          finalVersion = dense.embeddingVersion;
          finalKind = 'neural_dense';
        }
      } catch {
        // Baseline 128d lexical_hash_v2 remains stored safely
      }
    }

    const topicKey = extractMemoryPreferenceTopicKey(`${cleanQuery} ${input.summary || ''}`);
    if (topicKey) {
      for (const prior of userMemsAll) {
        if (!isStrictUserOwner(uid, prior.metadata.userId)) continue;
        if (prior.metadata.isSuperseded) continue;
        const priorTopic =
          prior.metadata.factTopicKey ||
          extractMemoryPreferenceTopicKey(`${prior.metadata.userQuery || ''} ${prior.metadata.summary || ''}`);
        if (priorTopic === topicKey) {
          await memoriesCol.updateAsync(prior.id, {
            metadata: {
              ...prior.metadata,
              isSuperseded: true,
              supersededBy: memoryId,
              factTopicKey: topicKey,
              importanceScore: Math.min(Number(prior.metadata.importanceScore) || 0.5, 0.2),
              updatedAt: now,
            },
          });
        }
      }
    }

    const memMeta: StoredMemory = {
      id: memoryId,
      userId: uid,
      sessionId: input.sessionId ?? null,
      sourceType: input.sourceType || 'chat',
      userQuery: cleanQuery,
      aiResponse: cleanReply,
      keywords: derivedKeywords,
      summary: input.summary || `${cleanQuery.slice(0, 80)} -> ${cleanReply.slice(0, 120)}`,
      category,
      memoryTier: 'long_term',
      importanceScore,
      consolidatedCount: 1,
      contentHash,
      embeddingModel: finalModel,
      embeddingVersion: finalVersion,
      embeddingKind: finalKind,
      sectionHeading: input.sectionHeading,
      isSuperseded: false,
      factTopicKey: topicKey || undefined,
      createdAt: now,
      updatedAt: now,
    };

    await memoriesCol.upsertAsync({
      id: memoryId,
      text: combinedText,
      metadata: memMeta,
    });

    if (denseResult && denseResult.vectors[0]) {
      const neuralCol = getPerEmbedderMemoryCollection(denseResult.modelId, denseResult.dimensions);
      await neuralCol.upsertAsync({
        id: memoryId,
        text: combinedText,
        metadata: memMeta,
        embedding: denseResult.vectors[0],
        embeddingModel: denseResult.modelId,
        embeddingVersion: denseResult.embeddingVersion,
      });
    }

    return {
      id: memoryId,
      consolidated: false,
      consolidatedCount: 1,
      embeddingModel: finalModel,
      embeddingKind: finalKind,
    };
  });
}

/**
 * Explicit Long-Term Persistent Memory search with neural + lexical hybrid RRF ranking,
 * metadata filtering, and pagination.
 */
export async function getLongTermPersistentMemory(
  userId?: string,
  queryText?: string,
  options: {
    limit?: number;
    offset?: number;
    category?: string;
    sourceType?: string;
    sessionId?: string;
    dateFrom?: string;
    dateTo?: string;
    geminiKey?: string;
    nvidiaKey?: string;
    cfCreds?: CloudflareCredentials;
  } = {}
): Promise<{
  items: Array<StoredMemory & { similarity: number; retrievalKind: EmbeddingKind }>;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  retrievalMode: 'neural_dense_hybrid' | 'lexical_hash_v2';
}> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 10));
  const offset = Math.max(0, Number(options.offset) || 0);
  if (!verifiedUid) {
    return {
      items: [],
      total: 0,
      limit,
      offset,
      hasMore: false,
      retrievalMode: 'lexical_hash_v2',
    };
  }

  const fromMs = options.dateFrom ? Date.parse(options.dateFrom) : NaN;
  const toMs = options.dateTo ? Date.parse(options.dateTo) : NaN;
  const matchesFilter = (doc: ChromaVectorDocument<StoredMemory>) => {
    const m = doc.metadata;
    if (!isStrictUserOwner(verifiedUid, m.userId)) return false;
    if (m.memoryTier === 'short_term') return false;
    if (options.sessionId && m.sessionId !== options.sessionId) return false;
    if (options.category && m.category !== options.category) return false;
    if (options.sourceType && m.sourceType !== options.sourceType) return false;
    if (!Number.isNaN(fromMs) && new Date(doc.createdAt).getTime() < fromMs) return false;
    if (!Number.isNaN(toMs) && new Date(doc.createdAt).getTime() > toMs) return false;
    return true;
  };

  const q = (queryText || '').trim();
  if (!q) {
    const all = (await memoriesCol.getByUserAsync(verifiedUid))
      .filter(matchesFilter)
      .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());
    const sliced = all.slice(offset, offset + limit);
    return {
      items: sliced.map((d) => ({
        ...d.metadata,
        id: d.id,
        similarity: 1.0,
        retrievalKind: d.embeddingKind || 'lexical_hash_v2',
      })),
      total: all.length,
      limit,
      offset,
      hasMore: offset + sliced.length < all.length,
      retrievalMode: 'lexical_hash_v2',
    };
  }

  const scoreMap = new Map<string, { doc: ChromaVectorDocument<StoredMemory>; score: number; kind: EmbeddingKind; rawVectorSim: number }>();
  let usedNeural = false;

  // 1. Neural dense memory search (across active per-embedder neural collections where this user has records)
  const neuralCols = getActiveNeuralMemoryCollections();
  for (const { col, embedder } of neuralCols) {
    const userDocs = (await col.getByUserAsync(verifiedUid)).filter(matchesFilter);
    if (userDocs.length === 0) continue;

    const qDense = await embedTextsCascade([q], {
      geminiKey: options.geminiKey,
      nvidiaKey: options.nvidiaKey,
      cfCreds: options.cfCreds,
      inputType: 'query',
      targetEmbedder: embedder,
    }).catch(() => null);

    if (
      qDense &&
      qDense.vectors[0] &&
      (col.expectedDimensions === null || qDense.vectors[0].length === col.expectedDimensions)
    ) {
      usedNeural = true;
      const denseHits = await col.queryAsync({
        userId: verifiedUid,
        queryText: q,
        queryEmbedding: qDense.vectors[0],
        nResults: Math.max(limit + offset + 10, 30),
        where: matchesFilter,
      });
      for (const r of denseHits) {
        const sessBoost = options.sessionId && r.document.metadata.sessionId === options.sessionId ? 0.12 : 0;
        const boosted = Math.min(1, r.similarity + 0.15 + sessBoost);
        const prev = scoreMap.get(r.document.id);
        if (!prev || boosted > prev.score) {
          scoreMap.set(r.document.id, { doc: r.document, score: boosted, kind: 'neural_dense', rawVectorSim: r.similarity });
        }
      }
    }
  }

  // 2. Baseline 128-dim lexical-hash query (always available for compatibility & legacy records)
  const baseHits = await memoriesCol.queryAsync({
    userId: verifiedUid,
    queryText: q,
    nResults: Math.max(limit + offset + 15, 40),
    where: matchesFilter,
  });

  for (const r of baseHits) {
    const sessBoost = options.sessionId && r.document.metadata.sessionId === options.sessionId ? 0.18 : 0;
    const score = Math.min(1, r.similarity + sessBoost);
    const prev = scoreMap.get(r.document.id);
    if (!prev) {
      scoreMap.set(r.document.id, { doc: r.document, score, kind: 'lexical_hash_v2', rawVectorSim: r.similarity });
    } else {
      // Reciprocal-like fusion blend when both neural & lexical match
      prev.score = Math.min(1, prev.score * 0.8 + score * 0.2);
    }
  }

  const queryTerms = extractMeaningfulTerms(q);
  const qLower = q.toLowerCase();
  const nowMs = Date.now();

  const filteredAndScored: Array<{ doc: ChromaVectorDocument<StoredMemory>; score: number; kind: EmbeddingKind }> = [];
  for (const entry of scoreMap.values()) {
    const m = entry.doc.metadata;
    const hay = `${m.userQuery || ''} ${m.aiResponse || ''} ${m.keywords || ''} ${m.summary || ''}`.toLowerCase();
    const docTerms = new Set(extractMeaningfulTerms(hay));
    let termOverlap = 0;
    for (const term of queryTerms) {
      if (docTerms.has(term) || hay.includes(term)) termOverlap++;
    }
    const exactPhraseMatch = qLower.length >= 4 && hay.includes(qLower);

    // Relevance gating: drop completely unrelated noise records when neither lexical overlap nor high neural dense similarity exists
    if (queryTerms.length > 0 && termOverlap === 0 && !exactPhraseMatch) {
      if (entry.kind === 'neural_dense') {
        if (entry.rawVectorSim < 0.72) continue;
      } else {
        if (entry.rawVectorSim < 0.65) continue;
      }
    }

    let finalScore = entry.score;
    const overlapRatio = queryTerms.length > 0 ? termOverlap / queryTerms.length : 0;
    finalScore += overlapRatio * 0.2;
    if (exactPhraseMatch) finalScore += 0.12;

    const imp = Number(m.importanceScore);
    if (Number.isFinite(imp)) {
      finalScore += (imp - 0.5) * 0.08;
    }

    const updatedMs = Date.parse(m.updatedAt || m.createdAt || '');
    if (!Number.isNaN(updatedMs)) {
      const ageDays = Math.max(0, (nowMs - updatedMs) / 86_400_000);
      finalScore += Math.max(0, 0.05 - ageDays * 0.002);
    }

    // Strongly demote superseded preferences/facts so active preference ranks #1
    if (m.isSuperseded) {
      finalScore *= 0.25;
    }

    filteredAndScored.push({
      doc: entry.doc,
      score: Math.min(1, Math.max(0, finalScore)),
      kind: entry.kind,
    });
  }

  const ranked = filteredAndScored.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 0.001) return diff;
    return Date.parse(b.doc.updatedAt || b.doc.createdAt || '0') - Date.parse(a.doc.updatedAt || a.doc.createdAt || '0');
  });
  const page = ranked.slice(offset, offset + limit);

  return {
    items: page.map((r) => ({
      ...r.doc.metadata,
      id: r.doc.id,
      similarity: Number(r.score.toFixed(3)),
      retrievalKind: r.kind,
    })),
    total: ranked.length,
    limit,
    offset,
    hasMore: offset + page.length < ranked.length,
    retrievalMode: usedNeural ? 'neural_dense_hybrid' : 'lexical_hash_v2',
  };
}

/**
 * Chroma Vector Semantic Search across indexed messages (supports pagination & tier/category filters).
 */
export async function searchMemoryMessages(
  targetQuery: string,
  userId?: string,
  options: {
    limit?: number;
    offset?: number;
    memoryTier?: 'all' | 'short_term' | 'long_term';
    sessionId?: string;
    category?: string;
  } = {}
): Promise<{
  items: Array<{
    id: string;
    role: string;
    text: string;
    similarity?: number;
    createdAt: any;
    sessionId: string;
    memoryTier?: MemoryTier;
    embeddingKind?: EmbeddingKind;
    embeddingModel?: string;
    pinned?: boolean;
    tags?: string[];
  }>;
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 20));
  const offset = Math.max(0, Number(options.offset) || 0);
  if (!verifiedUid) {
    return { items: [], total: 0, limit, offset, hasMore: false };
  }

  const matchesUser = (docUserId?: string | null) => isStrictUserOwner(verifiedUid, docUserId);
  const tier = options.memoryTier || 'all';

  if (tier === 'long_term') {
    const lt = await getLongTermPersistentMemory(verifiedUid, targetQuery, {
      limit,
      offset,
      sessionId: options.sessionId,
      category: options.category,
    });
    return {
      items: lt.items.map((m) => ({
        id: m.id,
        role: m.sourceType || 'memory',
        text: `User: ${m.userQuery}\nAI: ${m.aiResponse}`,
        similarity: m.similarity,
        createdAt: new Date(m.createdAt),
        sessionId: m.sessionId || 'session-default',
        memoryTier: 'long_term',
        embeddingKind: m.retrievalKind,
        embeddingModel: m.embeddingModel,
        pinned: Boolean((m as any).pinned),
        tags: Array.isArray((m as any).tags) ? (m as any).tags : undefined,
      })),
      total: lt.total,
      limit: lt.limit,
      offset: lt.offset,
      hasMore: lt.hasMore,
    };
  }

  const baseDocs = options.sessionId
    ? await messagesCol.getByUserSessionAsync(verifiedUid, options.sessionId)
    : await messagesCol.getByUserAsync(verifiedUid);

  if (!targetQuery || !targetQuery.trim()) {
    const shortItems = baseDocs
      .filter((d) => matchesUser(d.metadata.userId))
      .map((d) => ({
        id: d.id,
        role: d.metadata.role,
        text: d.text,
        similarity: 1.0,
        createdAt: new Date(d.createdAt),
        sessionId: d.metadata.sessionId,
        memoryTier: 'short_term' as const,
        embeddingKind: d.embeddingKind || ('lexical_hash_v2' as const),
        embeddingModel: d.embeddingModel || BASELINE_EMBEDDER_MODEL,
        pinned: Boolean((d.metadata as any).pinned),
        tags: Array.isArray((d.metadata as any).tags) ? (d.metadata as any).tags : undefined,
      }));

    let combined: Array<{
      id: string;
      role: string;
      text: string;
      similarity: number;
      createdAt: Date;
      sessionId: string;
      memoryTier: MemoryTier;
      embeddingKind: EmbeddingKind;
      embeddingModel: string;
      pinned?: boolean;
      tags?: string[];
    }> = shortItems;
    if (tier === 'all') {
      const lt = await getLongTermPersistentMemory(verifiedUid, undefined, {
        limit: Math.min(200, limit + offset),
        offset: 0,
        sessionId: options.sessionId,
        category: options.category,
      });
      const ltItems = lt.items.map((m) => ({
        id: m.id,
        role: m.sourceType || 'memory',
        text: `User: ${m.userQuery}\nAI: ${m.aiResponse}`,
        similarity: m.similarity,
        createdAt: new Date(m.createdAt),
        sessionId: m.sessionId || 'session-default',
        memoryTier: 'long_term' as const,
        embeddingKind: m.retrievalKind,
        embeddingModel: m.embeddingModel || BASELINE_EMBEDDER_MODEL,
        pinned: Boolean((m as any).pinned),
        tags: Array.isArray((m as any).tags) ? (m as any).tags : undefined,
      }));
      combined = [...shortItems, ...ltItems];
    }

    const sorted = combined.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const sliced = sorted.slice(offset, offset + limit);
    return {
      items: sliced,
      total: sorted.length,
      limit,
      offset,
      hasMore: offset + sliced.length < sorted.length,
    };
  }

  const results = await messagesCol.queryAsync({
    userId: verifiedUid,
    sessionId: options.sessionId,
    queryText: targetQuery,
    nResults: Math.max(limit + offset, 50),
    where: (doc) => matchesUser(doc.metadata.userId),
  });

  const shortMapped = results.map((r) => ({
    id: r.document.id,
    role: r.document.metadata.role,
    text: r.document.text,
    similarity: Number(r.similarity.toFixed(3)),
    createdAt: new Date(r.document.createdAt),
    sessionId: r.document.metadata.sessionId,
    memoryTier: 'short_term' as const,
    embeddingKind: r.embeddingKind,
    embeddingModel: r.document.embeddingModel || BASELINE_EMBEDDER_MODEL,
    pinned: Boolean((r.document.metadata as any).pinned),
    tags: Array.isArray((r.document.metadata as any).tags) ? (r.document.metadata as any).tags : undefined,
  }));

  let merged: Array<{
    id: string;
    role: string;
    text: string;
    similarity: number;
    createdAt: Date;
    sessionId: string;
    memoryTier: MemoryTier;
    embeddingKind: EmbeddingKind;
    embeddingModel: string;
    pinned?: boolean;
    tags?: string[];
  }> = shortMapped;
  if (tier === 'all') {
    const lt = await getLongTermPersistentMemory(verifiedUid, targetQuery, {
      limit: Math.min(200, limit + offset),
      offset: 0,
      sessionId: options.sessionId,
      category: options.category,
    });
    const ltMapped = lt.items.map((m) => ({
      id: m.id,
      role: m.sourceType || 'memory',
      text: `User: ${m.userQuery}\nAI: ${m.aiResponse}`,
      similarity: m.similarity,
      createdAt: new Date(m.createdAt),
      sessionId: m.sessionId || 'session-default',
      memoryTier: 'long_term' as const,
      embeddingKind: m.retrievalKind,
      embeddingModel: m.embeddingModel || BASELINE_EMBEDDER_MODEL,
      pinned: Boolean((m as any).pinned),
      tags: Array.isArray((m as any).tags) ? (m as any).tags : undefined,
    }));
    merged = [...shortMapped, ...ltMapped].sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
  }

  const page = merged.slice(offset, offset + limit);
  return {
    items: page,
    total: merged.length,
    limit,
    offset,
    hasMore: offset + page.length < merged.length,
  };
}

export async function getSummarizedContextRecords(
  userId?: string,
  queryText?: string,
  sessionId?: string
): Promise<{
  dbMessages: Array<{ id: string; role: string; text: string; sessionId: string; memoryTier: 'short_term'; createdAt: any; similarity?: number }>;
  memoryRecords: any[];
}> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) {
    return { dbMessages: [], memoryRecords: [] };
  }

  const trimmedQuery = (queryText || '').trim();
  const [shortTerm, longTerm] = await Promise.all([
    getShortTermConversationMemory(verifiedUid, sessionId, {
      limit: 14,
      offset: 0,
      queryText: trimmedQuery || undefined,
    }),
    getLongTermPersistentMemory(verifiedUid, trimmedQuery || undefined, {
      limit: 10,
      offset: 0,
      sessionId,
    }),
  ]);

  return {
    dbMessages: shortTerm.items.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      sessionId: m.sessionId,
      memoryTier: 'short_term' as const,
      similarity: m.similarity,
      createdAt: new Date(m.createdAt),
    })),
    memoryRecords: longTerm.items.map((r) => ({
      ...r,
      memoryTier: 'long_term' as const,
      createdAt: new Date(r.createdAt),
    })),
  };
}

/**
 * Recalls relevant memories for Mitra Live multimodal voice calls using Chroma Vector Search
 */
export async function getMitraLiveRecalledMemories(userId: string): Promise<string[]> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) return [];

  const recalledSummaries: string[] = [];

  const liveResults = (await liveMemoriesCol.getByUserAsync(verifiedUid))
    .filter((doc) => isStrictUserOwner(verifiedUid, doc.metadata.userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 6);

  for (const doc of liveResults) {
    if (doc.metadata.summary) {
      const dt = doc.createdAt ? new Date(doc.createdAt).toLocaleDateString('hi-IN') : '';
      recalledSummaries.push(`• [Chroma Live Call Memory${dt ? ` • ${dt}` : ''}]: ${String(doc.metadata.summary).trim()}`);
    }
  }

  const ragDocs = (await memoriesCol.getByUserAsync(verifiedUid))
    .filter((doc) => isStrictUserOwner(verifiedUid, doc.metadata.userId))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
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
  const verifiedUid = normalizeAuthenticatedUserId(input.userId);
  if (!verifiedUid) {
    return false;
  }
  return chromaDb.withWriteLock(`user:${verifiedUid}`, async () => {
    await liveMemoriesCol.getByUserAsync(verifiedUid);
    const contentHash = computeContentHash(`${input.summary}\n${input.transcriptText}`);
    const existing = liveMemoriesCol.findByContentHash(verifiedUid, contentHash)[0];
    if (existing) {
      await liveMemoriesCol.updateAsync(existing.id, {
        metadata: { durationSec: Math.max(Number(existing.metadata.durationSec) || 0, Number(input.durationSec) || 0) },
      });
      return true;
    }

    const id = `live-mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await liveMemoriesCol.upsertAsync({
      id,
      text: `${input.summary}\n${input.transcriptText}`,
      metadata: {
        id,
        userId: verifiedUid,
        sessionId: input.sessionId,
        summary: input.summary.slice(0, 4000),
        transcriptText: input.transcriptText.slice(0, 20000),
        sourceType: 'mitra_live_chroma',
        durationSec: Number(input.durationSec) || 0,
        memoryTier: 'long_term',
        contentHash,
        createdAt: new Date().toISOString(),
      },
    });
    return true;
  });
}

/**
 * Archives turn record into Chroma Vector DB:
 * - Short-Term Conversation Messages (`messages` collection, `memoryTier: 'short_term'`)
 * - Long-Term Persistent Memory (`memories` + neural collection, `memoryTier: 'long_term'`, with duplicate consolidation)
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
  geminiKey?: string;
  nvidiaKey?: string;
  cfCreds?: CloudflareCredentials;
}): Promise<void> {
  const uid = normalizeAuthenticatedUserId(input.userId);
  if (!uid) {
    return;
  }
  const sId = input.sessionId || 'session-default';

  await chromaDb.withWriteLock(`user:${uid}`, async () => {
    const now = new Date().toISOString();
    const userMsgId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const aiMsgId = `ai-${Date.now() + 1}-${Math.random().toString(36).slice(2, 7)}`;

    // 1. Short-Term Conversation Memory: User Message Vector
    await messagesCol.upsertAsync({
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
        memoryTier: 'short_term',
        contentHash: computeContentHash(input.userPrompt || ''),
        createdAt: now,
      },
    });

    // 2. Short-Term Conversation Memory: AI Assistant Reply Vector
    await messagesCol.upsertAsync({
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
        memoryTier: 'short_term',
        contentHash: computeContentHash(input.modelReply || ''),
        createdAt: new Date(Date.now() + 2).toISOString(),
      },
    });
  });

  // 3. Long-Term Persistent Memory (with SHA-256 + near-duplicate consolidation)
  if (input.userPrompt && input.modelReply) {
    await saveLongTermMemory({
      userId: uid,
      sessionId: sId,
      sourceType: input.sourceType,
      userQuery: input.userPrompt,
      aiResponse: input.modelReply,
      geminiKey: input.geminiKey,
      nvidiaKey: input.nvidiaKey,
      cfCreds: input.cfCreds,
    });
  }
}

/**
 * Update an existing memory or message vector in ChromaDB (enforces strict user ownership)
 */
export async function updateMemoryRecord(
  id: string,
  patch: { userQuery?: string; aiResponse?: string; text?: string; summary?: string; pinned?: boolean; tags?: string[] },
  userId?: string
): Promise<{ updated: boolean; forbidden?: boolean; collection?: string }> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) {
    return { updated: false, forbidden: true };
  }

  return chromaDb.withWriteLock(`user:${verifiedUid}`, async () => {
    if (!memoriesCol.get(id) && !messagesCol.get(id) && !liveMemoriesCol.get(id)) {
      await Promise.all([
        memoriesCol.getByUserAsync(verifiedUid),
        messagesCol.getByUserAsync(verifiedUid),
        liveMemoriesCol.getByUserAsync(verifiedUid),
      ]);
    }

    const mem = memoriesCol.get(id);
    if (mem) {
      if (!isStrictUserOwner(verifiedUid, mem.metadata.userId)) {
        return { updated: false, forbidden: true };
      }
      const nextUserQuery = patch.userQuery ?? mem.metadata.userQuery;
      const nextAiResponse = patch.aiResponse ?? mem.metadata.aiResponse;
      const combinedText = patch.text ?? `User: ${nextUserQuery}\nAI: ${nextAiResponse}`;
      const nextHash = computeContentHash(`${nextUserQuery}\n${nextAiResponse}`);
      await memoriesCol.updateAsync(id, {
        text: combinedText,
        metadata: {
          userQuery: nextUserQuery,
          aiResponse: nextAiResponse,
          summary: patch.summary ?? `${nextUserQuery.slice(0, 80)} -> ${nextAiResponse.slice(0, 120)}`,
          contentHash: nextHash,
          updatedAt: new Date().toISOString(),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        },
      });
      // Keep matching neural memory clones synchronized or cleanly remove stale vectors if text changed
      for (const { col } of getActiveNeuralMemoryCollections()) {
        const clone = col.get(id);
        if (clone && isStrictUserOwner(verifiedUid, clone.metadata.userId)) {
          await col.deleteAsync(id, verifiedUid);
        }
      }
      return { updated: true, collection: 'memories' };
    }

    const msg = messagesCol.get(id);
    if (msg) {
      if (!isStrictUserOwner(verifiedUid, msg.metadata.userId)) {
        return { updated: false, forbidden: true };
      }
      await messagesCol.updateAsync(id, {
        text: patch.text ?? msg.text,
        metadata: {
          text: patch.text ?? msg.metadata.text,
          contentHash: computeContentHash(patch.text ?? msg.text),
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        },
      });
      return { updated: true, collection: 'messages' };
    }

    const liveMem = liveMemoriesCol.get(id);
    if (liveMem) {
      if (!isStrictUserOwner(verifiedUid, liveMem.metadata.userId)) {
        return { updated: false, forbidden: true };
      }
      await liveMemoriesCol.updateAsync(id, {
        text: patch.text ?? liveMem.text,
        metadata: {
          summary: patch.summary ?? liveMem.metadata.summary,
          ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        },
      });
      return { updated: true, collection: 'live_memories' };
    }

    return { updated: false };
  });
}

/**
 * Delete a vector document by ID from ChromaDB collections (enforces strict user ownership
 * and cascades across baseline + neural collections).
 */
export async function deleteMemoryRecord(
  id: string,
  userId?: string
): Promise<{ deleted: boolean; forbidden?: boolean; collection?: string; deletedCount?: number }> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) {
    return { deleted: false, forbidden: true };
  }

  return chromaDb.withWriteLock(`user:${verifiedUid}`, async () => {
    if (
      !memoriesCol.get(id) &&
      !messagesCol.get(id) &&
      !liveMemoriesCol.get(id) &&
      !artifactsCol.get(id) &&
      !sessionFilesCol.get(id) &&
      !reactionFeedbackCol.get(id)
    ) {
      await Promise.all([
        memoriesCol.getByUserAsync(verifiedUid),
        messagesCol.getByUserAsync(verifiedUid),
        liveMemoriesCol.getByUserAsync(verifiedUid),
        artifactsCol.getByUserAsync(verifiedUid),
        sessionFilesCol.getByUserAsync(verifiedUid),
        reactionFeedbackCol.getByUserAsync(verifiedUid),
      ]);
    }

    const mem = memoriesCol.get(id);
    if (mem) {
      if (!isStrictUserOwner(verifiedUid, mem.metadata.userId)) {
        return { deleted: false, forbidden: true };
      }
      let count = (await memoriesCol.deleteAsync(id, verifiedUid)) ? 1 : 0;
      for (const colName of chromaDb.getCollectionNames()) {
        if (colName.startsWith('memories_neural_')) {
          const nc = chromaDb.getOrCreateCollection<StoredMemory>(colName, { allowLocalFallback: false });
          const doc = nc.get(id);
          if (doc && isStrictUserOwner(verifiedUid, doc.metadata.userId) && (await nc.deleteAsync(id, verifiedUid))) {
            count++;
          }
        }
      }
      return { deleted: count > 0, collection: 'memories', deletedCount: count };
    }

    const msg = messagesCol.get(id);
    if (msg) {
      if (!isStrictUserOwner(verifiedUid, msg.metadata.userId)) {
        return { deleted: false, forbidden: true };
      }
      if (await messagesCol.deleteAsync(id, verifiedUid)) return { deleted: true, collection: 'messages', deletedCount: 1 };
    }

    const liveMem = liveMemoriesCol.get(id);
    if (liveMem) {
      if (!isStrictUserOwner(verifiedUid, liveMem.metadata.userId)) {
        return { deleted: false, forbidden: true };
      }
      if (await liveMemoriesCol.deleteAsync(id, verifiedUid)) return { deleted: true, collection: 'live_memories', deletedCount: 1 };
    }

    const art = artifactsCol.get(id);
    if (art) {
      if (!isStrictUserOwner(verifiedUid, art.metadata.userId)) {
        return { deleted: false, forbidden: true };
      }
      let count = (await artifactsCol.deleteAsync(id, verifiedUid)) ? 1 : 0;
      for (const colName of chromaDb.getCollectionNames()) {
        if (colName.startsWith('docs_')) {
          const dc = chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, { allowLocalFallback: false });
          const dDoc = dc.get(id);
          if (dDoc && isStrictUserOwner(verifiedUid, dDoc.metadata.userId) && (await dc.deleteAsync(id, verifiedUid))) {
            count++;
          }
        }
      }
      return { deleted: count > 0, collection: 'document_artifacts', deletedCount: count };
    }

    const sfile = sessionFilesCol.get(id);
    if (sfile) {
      if (!isStrictUserOwner(verifiedUid, sfile.metadata.userId)) {
        return { deleted: false, forbidden: true };
      }
      const { fileName, conversationId } = sfile.metadata;
      let count = (await sessionFilesCol.deleteAsync(id, verifiedUid)) ? 1 : 0;
      const chunkPred = (d: ChromaVectorDocument<StoredDocumentArtifact>) =>
        isStrictUserOwner(verifiedUid, d.metadata.userId) &&
        d.metadata.conversationId === conversationId &&
        d.metadata.fileName === fileName;
      count += await artifactsCol.deleteByUserAsync(verifiedUid, chunkPred);
      for (const colName of chromaDb.getCollectionNames()) {
        if (colName.startsWith('docs_')) {
          const dc = chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, { allowLocalFallback: false });
          count += await dc.deleteByUserAsync(verifiedUid, chunkPred);
        }
      }
      return { deleted: count > 0, collection: 'session_files', deletedCount: count };
    }

    const rx = reactionFeedbackCol.get(id);
    if (rx) {
      if (!isStrictUserOwner(verifiedUid, rx.metadata.userId)) {
        return { deleted: false, forbidden: true };
      }
      if (await reactionFeedbackCol.deleteAsync(id, verifiedUid)) {
        await recomputeAndPersistAdaptiveProfile(verifiedUid);
        return { deleted: true, collection: 'user_reaction_feedback', deletedCount: 1 };
      }
    }

    // Check if an ID belongs exclusively to another user in any neural collection
    for (const colName of chromaDb.getCollectionNames()) {
      if (colName.startsWith('docs_') || colName.startsWith('memories_neural_')) {
        const col = chromaDb.getOrCreateCollection<any>(colName, { allowLocalFallback: false });
        const doc = col.get(id);
        if (doc) {
          if (!isStrictUserOwner(verifiedUid, doc.metadata?.userId)) {
            return { deleted: false, forbidden: true };
          }
          if (await col.deleteAsync(id, verifiedUid)) return { deleted: true, collection: colName, deletedCount: 1 };
        }
      }
    }

    return { deleted: false };
  });
}

/**
 * Deletes ALL relevant user-owned records across every collection (supports full purge or scoped cleanup).
 * Never touches records belonging to any other user.
 */
export async function deleteUserMemories(
  userId?: string,
  options: {
    scope?: 'all' | 'short_term' | 'long_term' | 'documents' | 'session';
    sessionId?: string;
    fileName?: string;
  } = {}
): Promise<{
  deleted: boolean;
  deletedCount: number;
  byCollection: Record<string, number>;
}> {
  const verifiedUid = normalizeAuthenticatedUserId(userId);
  if (!verifiedUid) {
    throw new Error('Authenticated userId is required to delete user memories');
  }

  return chromaDb.withWriteLock(`user:${verifiedUid}`, async () => {
    const scope = options.scope || 'all';
    const sid = (options.sessionId || '').trim();
    const fname = (options.fileName || '').trim();
    const byCollection: Record<string, number> = {};
    let total = 0;

    const matchSession = (meta: any) =>
      !sid || meta?.sessionId === sid || meta?.conversationId === sid;
    const matchFile = (meta: any) => !fname || meta?.fileName === fname;

    const delCol = async (name: string, col: ChromaCollection<any>, pred?: (doc: ChromaVectorDocument<any>) => boolean) => {
      await col.getByUserAsync(verifiedUid);
      const removed = await col.deleteByUserAsync(verifiedUid, pred);
      if (removed > 0) {
        byCollection[name] = (byCollection[name] || 0) + removed;
        total += removed;
      }
    };

    if (scope === 'all' || scope === 'short_term' || scope === 'session') {
      await delCol('messages', messagesCol, (d) => matchSession(d.metadata));
    }

    if (scope === 'all' || scope === 'long_term' || scope === 'session') {
      await delCol('memories', memoriesCol, (d) => matchSession(d.metadata));
      await delCol('live_memories', liveMemoriesCol, (d) => matchSession(d.metadata));
      for (const colName of chromaDb.getCollectionNames()) {
        if (colName.startsWith('memories_neural_')) {
          const nc = chromaDb.getOrCreateCollection<StoredMemory>(colName, { allowLocalFallback: false });
          await delCol(colName, nc, (d) => matchSession(d.metadata));
        }
      }
    }

    if (scope === 'all' || scope === 'documents' || scope === 'session') {
      const docPred = (d: ChromaVectorDocument<any>) => matchSession(d.metadata) && matchFile(d.metadata);
      await delCol('document_artifacts', artifactsCol, docPred);
      await delCol('session_files', sessionFilesCol, docPred);
      for (const colName of chromaDb.getCollectionNames()) {
        if (colName.startsWith('docs_')) {
          const dc = chromaDb.getOrCreateCollection<StoredDocumentArtifact>(colName, { allowLocalFallback: false });
          await delCol(colName, dc, docPred);
        }
      }
    }

    if (scope === 'all' && !sid && !fname) {
      await delCol('user_reaction_feedback', reactionFeedbackCol);
      await delCol('user_adaptive_profiles', adaptiveProfilesCol);
      await delCol('sessions', sessionsCol);
      await delCol('users', usersCol);
    }

    if (total > 0) {
      chromaDb.flushSync();
    }

    return {
      deleted: total > 0,
      deletedCount: total,
      byCollection,
    };
  });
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

export interface StructuredChunk {
  text: string;
  sectionHeading?: string;
  charStart: number;
  charEnd: number;
}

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
): any {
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
        // Split large paragraph along sentence boundaries first before falling back to char window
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
 * Computes genuine neural dense embeddings in non-blocking event-loop-yielding batches
 * while preserving the 128-dim lexical-hash baseline fallback.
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

    // Deduplicate identical document re-ingestion for same user + conversation + fileName + contentHash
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

    // If updated content for the exact same book_document fileName arrives, replace old chunks cleanly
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

    // Always index into baseline 128-dim lexical-hash collection (offline safety fallback)
    for (const item of chunkPayloads) {
      await artifactsCol.upsertAsync({
        id: item.id,
        text: item.fullText,
        metadata: item.metadata,
      });
    }

    // Index genuine neural dense embeddings in async batches of 16, yielding between batches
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
        for (let i = 0; i < batch.length; i++) {
          const updatedMeta: StoredDocumentArtifact = {
            ...batch[i].metadata,
            embeddingModel: dense.modelId,
            embeddingVersion: dense.embeddingVersion,
            embeddingKind: 'neural_dense',
          };
          await denseCol.upsertAsync({
            id: batch[i].id,
            text: batch[i].fullText,
            metadata: updatedMeta,
            embedding: dense.vectors[i],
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
    } catch (denseErr: any) {
      console.warn(`[RAG Index] Dense neural embedding skipped cleanly (using 128d lexical_hash_v2 baseline): ${denseErr?.message || denseErr}`);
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

  // 1A. Query isolated per-embedder dense neural collections matching their exact embedder model/dimension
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

  // 1B. Lexical-hash 128-dim Chroma baseline collection (always available)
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

  // Exact lexical + sectionHeading boost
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

  // 2. Neural Reranking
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

  const finalSelection = ranked.slice(offset, offset + finalLimit);

  // Ensure chunkIndex 0 (document overview) is represented on page 0 if uploaded & missing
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
export async function queryRagMemoryRecords(tokens: string[], userId?: string, sessionId?: string): Promise<any[]> {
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
  const uid = normalizeAuthenticatedUserId(input.userId);
  if (!uid) {
    throw new Error('Authenticated userId is required to save weak topic memory');
  }
  return chromaDb.withWriteLock(`user:${uid}`, async () => {
    const topic = (input.topic || 'General Study').trim().slice(0, 140);
    const question = (input.question || '').trim().slice(0, 600);
    const now = new Date().toISOString();

    const normalizedQ = question.toLowerCase().replace(/\s+/g, ' ');
    const existing = (await memoriesCol.getByUserAsync(uid))
      .find(
        (d) =>
          d.metadata.category === 'weak_topics' &&
          isStrictUserOwner(uid, d.metadata.userId) &&
          d.metadata.userQuery.toLowerCase().replace(/\s+/g, ' ') === normalizedQ
      );

    const prevMissMatch = existing?.metadata.keywords?.match(/misses:(\d+)/);
    const nextMissCount = (prevMissMatch ? Number(prevMissMatch[1]) : 0) + 1;
    const stableWeakHash = crypto
      .createHash('sha256')
      .update(`${uid}:weak:${normalizedQ}`)
      .digest('hex')
      .slice(0, 16);
    const docId = existing?.id || `weak-${stableWeakHash}`;

    const answerDetail = [
      input.correctOption ? `Correct: ${input.correctOption}` : '',
      input.selectedOption ? `Mistake: ${input.selectedOption}` : '',
      input.explanation ? `Explanation: ${input.explanation}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const text = `[WEAK_TOPIC | ${topic}] Question: ${question}\n${answerDetail}`;

    await memoriesCol.upsertAsync({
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
        memoryTier: 'long_term',
        contentHash: computeContentHash(question),
        createdAt: existing?.createdAt || now,
        updatedAt: now,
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
  });
}

/**
 * Retrieve prioritized weak-topic entries for a user from ChromaDB memories.
 */
export async function getWeakTopicsForUser(userId?: string, limit = 8): Promise<WeakTopicMemory[]> {
  const uid = normalizeAuthenticatedUserId(userId);
  if (!uid) return [];

  const docs = (await memoriesCol.getByUserAsync(uid))
    .filter((d) => d.metadata.category === 'weak_topics' && isStrictUserOwner(uid, d.metadata.userId))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
    .slice(0, Math.max(1, Math.min(20, limit)));

  return docs.map((d) => {
    const missMatch = d.metadata.keywords?.match(/misses:(\d+)/);
    const missCount = missMatch ? Number(missMatch[1]) : 1;
    const topicMatch = d.text.match(/^\[WEAK_TOPIC\s*\|\s*([^\]]+)\]/);
    const topic = topicMatch ? topicMatch[1].trim() : d.metadata.summary?.split('(')[0]?.trim() || 'Study Topic';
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
      updatedAt: d.metadata.updatedAt || d.createdAt,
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
  const verifiedUid = normalizeAuthenticatedUserId(uid);
  return (docUserId?: string | null) => isStrictUserOwner(verifiedUid, docUserId);
}

async function recomputeAndPersistAdaptiveProfile(uid: string): Promise<AdaptiveUserProfile> {
  const verifiedUid = normalizeAuthenticatedUserId(uid);
  if (!verifiedUid) {
    throw new Error('Authenticated userId is required for adaptive profile');
  }
  const entries = (await reactionFeedbackCol.getByUserAsync(verifiedUid))
    .filter((d) => isStrictUserOwner(verifiedUid, d.metadata.userId))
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
  const profileId = `adaptive-profile-${verifiedUid}`;
  const profile: AdaptiveUserProfile = {
    id: profileId,
    userId: verifiedUid,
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

  await adaptiveProfilesCol.upsertAsync({
    id: profileId,
    text: `${preferredStyleSummary} ${encouragementStyle} Topics: ${recentTopics.join(', ')}`,
    metadata: profile,
  });

  return profile;
}

/**
 * Record or remove a silent emoji reaction on an AI reply.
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
  const uid = normalizeAuthenticatedUserId(input.userId).slice(0, 120);
  if (!uid) {
    throw new Error('Authenticated userId is required to record reaction feedback');
  }
  return chromaDb.withWriteLock(`user:${uid}`, async () => {
    const sid = (input.sessionId || 'session-default').trim().slice(0, 120) || 'session-default';
    const msgId = (input.messageId || '').trim().slice(0, 140);
    const docId = `rx-${uid}-${msgId}`;

    if (input.action === 'remove') {
      if (!reactionFeedbackCol.get(docId)) {
        await reactionFeedbackCol.getByUserAsync(uid);
      }
      const existing = reactionFeedbackCol.get(docId);
      if (existing && isStrictUserOwner(uid, existing.metadata.userId)) {
        await reactionFeedbackCol.deleteAsync(docId, uid);
      }
      const profile = await recomputeAndPersistAdaptiveProfile(uid);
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

    await reactionFeedbackCol.upsertAsync({
      id: docId,
      text: docText,
      metadata: feedback,
    });

    const profile = await recomputeAndPersistAdaptiveProfile(uid);
    chromaDb.flushSync();

    return { saved: true, removed: false, feedback, profile };
  });
}

export async function getAdaptiveUserProfile(userId?: string): Promise<{
  profile: AdaptiveUserProfile | null;
  recentSignalsCount: number;
}> {
  const uid = normalizeAuthenticatedUserId(userId).slice(0, 120);
  if (!uid) {
    return { profile: null, recentSignalsCount: 0 };
  }
  await adaptiveProfilesCol.getByUserAsync(uid);
  const exact = adaptiveProfilesCol.get(`adaptive-profile-${uid}`);
  const allSignals = (await reactionFeedbackCol.getByUserAsync(uid)).filter((d) =>
    isStrictUserOwner(uid, d.metadata.userId)
  );

  if (exact && isStrictUserOwner(uid, exact.metadata.userId)) {
    return { profile: exact.metadata, recentSignalsCount: allSignals.length };
  }
  if (allSignals.length > 0) {
    const profile = await recomputeAndPersistAdaptiveProfile(uid);
    return { profile, recentSignalsCount: allSignals.length };
  }
  return { profile: null, recentSignalsCount: 0 };
}

export async function buildSilentAdaptiveRagContext(
  userId?: string,
  queryText?: string,
  options?: { compact?: boolean }
): Promise<string> {
  const uid = normalizeAuthenticatedUserId(userId).slice(0, 120);
  if (!uid) {
    return `[SILENT COMPANION & ENCOURAGEMENT STYLE]: Stand genuinely beside the user as a warm, uplifting, motivating companion who boosts their confidence and adapts to their exact question depth and language.`;
  }
  const matchesUser = buildUserMatchFn(uid);
  const { profile, recentSignalsCount } = await getAdaptiveUserProfile(uid);

  const relevantSignals = queryText?.trim()
    ? (
        await reactionFeedbackCol.queryAsync({
          userId: uid,
          queryText: queryText.trim(),
          nResults: options?.compact ? 2 : 4,
          where: (d) => matchesUser(d.metadata.userId),
        })
      ).map((r) => r.document)
    : (await reactionFeedbackCol.getByUserAsync(uid))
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
 * Duplicate Detection & Consolidation for a user's long-term memories.
 * Never touches other users' records and creates a verified safety backup before mutating.
 */
export async function consolidateUserMemories(
  userId?: string,
  options: { dryRun?: boolean; similarityThreshold?: number } = {}
): Promise<{
  scanned: number;
  duplicatesDetected: number;
  consolidatedRemoved: number;
  dryRun: boolean;
  safetyBackupPath: string | null;
}> {
  const uid = normalizeAuthenticatedUserId(userId);
  if (!uid) {
    throw new Error('Authenticated userId is required for memory consolidation');
  }
  const threshold = Math.min(0.99, Math.max(0.7, options.similarityThreshold ?? 0.9));
  const dryRun = Boolean(options.dryRun);

  return chromaDb.withWriteLock(`user:${uid}:consolidate`, async () => {
    const userMems = (await memoriesCol.getByUserAsync(uid))
      .filter((d) => isStrictUserOwner(uid, d.metadata.userId) && d.metadata.category !== 'weak_topics')
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const kept: Array<{ doc: ChromaVectorDocument<StoredMemory>; hash: string }> = [];
    const toMerge: Array<{ targetId: string; duplicateId: string }> = [];

    for (const doc of userMems) {
      const q = doc.metadata.userQuery || '';
      const a = doc.metadata.aiResponse || '';
      const hash = doc.metadata.contentHash || computeContentHash(`${q}\n${a}`);
      const cat = doc.metadata.category || 'chat';

      let match = kept.find((k) => k.hash === hash && (k.doc.metadata.category || 'chat') === cat);
      if (!match && q.length >= 10) {
        match = kept.find((k) => {
          if ((k.doc.metadata.category || 'chat') !== cat) return false;
          const simQ = tokenJaccardSimilarity(q, k.doc.metadata.userQuery || '');
          const simFull = tokenJaccardSimilarity(doc.text, k.doc.text);
          return simQ >= threshold && simFull >= Math.max(0.8, threshold - 0.05);
        });
      }

      if (match) {
        toMerge.push({ targetId: match.doc.id, duplicateId: doc.id });
      } else {
        kept.push({ doc, hash });
      }
    }

    let safetyBackupPath: string | null = null;
    if (!dryRun && toMerge.length > 0) {
      safetyBackupPath = chromaDb.writeSafetyBackupFile('pre-consolidate');
      for (const pair of toMerge) {
        const target = memoriesCol.get(pair.targetId);
        const dup = memoriesCol.get(pair.duplicateId);
        if (!target || !dup) continue;
        const nextCount = (Number(target.metadata.consolidatedCount) || 1) + (Number(dup.metadata.consolidatedCount) || 1);
        const nextImp = Math.min(1, (Number(target.metadata.importanceScore) || 0.6) + 0.08);
        await memoriesCol.updateAsync(target.id, {
          metadata: {
            consolidatedCount: nextCount,
            importanceScore: Number(nextImp.toFixed(2)),
            updatedAt: new Date().toISOString(),
          },
        });
        await memoriesCol.deleteAsync(dup.id, uid);
        for (const colName of chromaDb.getCollectionNames()) {
          if (colName.startsWith('memories_neural_')) {
            await chromaDb.getOrCreateCollection<StoredMemory>(colName, { allowLocalFallback: false }).deleteAsync(dup.id, uid);
          }
        }
      }
      chromaDb.flushSync();
    }

    return {
      scanned: userMems.length,
      duplicatesDetected: toMerge.length,
      consolidatedRemoved: dryRun ? 0 : toMerge.length,
      dryRun,
      safetyBackupPath,
    };
  });
}

export interface MigrationIntegrityValidation {
  passed: boolean;
  checkedCollections: number;
  totalVectorsVerified: number;
  dimensionMismatches: number;
  mixedEmbeddingSpaces: number;
  missingProvenanceRemaining: number;
  ownerPreservedCount: number;
  idPreservedCount: number;
  details: string[];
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
    const col = chromaDb.getOrCreateCollection<any>(colName);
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
  collections: Record<
    string,
    {
      count: number;
      embeddingKind: EmbeddingKind;
      embedderModel: string;
      embedderVersion: string;
      expectedDimensions: number | null;
      missingProvenanceCount: number;
      mismatchCount: number;
    }
  >;
}> {
  const verifiedUid = userId ? normalizeAuthenticatedUserId(userId) : '';
  let recordsMissingMetadata = 0;
  let dimensionMismatches = 0;
  const collections: Record<string, any> = {};
  const neuralMemoryCollections: string[] = [];
  const neuralDocCollections: string[] = [];

  for (const colName of chromaDb.getCollectionNames()) {
    const col = chromaDb.getOrCreateCollection<any>(colName);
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
    collections[colName] = {
      count: docs.length,
      embeddingKind: meta.embeddingKind,
      embedderModel: meta.embedderModel,
      embedderVersion: meta.embedderVersion,
      expectedDimensions: meta.expectedDimensions,
      missingProvenanceCount: missing,
      mismatchCount: mismatch,
    };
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
    collections,
  };
}

/**
 * Non-destructive Migration Engine for existing memory records:
 * - Always writes a verified pre-migration safety backup (.pre-migration.bak) + rollback snapshot before mutating
 * - Backfills embeddingModel/Version/Kind, memoryTier ('short_term' vs 'long_term'), and contentHash WITHOUT altering existing vectors
 * - Indexes eligible authenticated long-term memories into isolated per-embedder neural collections in async batches
 * - Tracks exact eligible, migrated, skipped, failed, and remaining counts and validates post-migration integrity
 * - Rolls back automatically if fatal mutation or integrity failure occurs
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
      // 1. Backfill provenance, tiering, and contentHash without modifying existing vectors
      for (const colName of chromaDb.getCollectionNames()) {
        const col = chromaDb.getOrCreateCollection<any>(colName);
        const docs = filterUid ? await col.getByUserAsync(filterUid) : col.getAll();
        const colMeta = col.getMeta();

        for (let idx = 0; idx < docs.length; idx++) {
          const d = docs[idx];
          const actualDims = Array.isArray(d.embedding) ? d.embedding.length : 0;
          const prov = classifyEmbedderModel(d.embeddingModel || colMeta.embedderModel, actualDims || undefined);
          let needsPatch = false;
          const metaPatch: Record<string, any> = {};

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

      // 2. Optional duplicate consolidation (run BEFORE neural re-embedding so duplicates are not redundantly embedded)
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

      // 3. Optional genuine neural re-embedding for long-term memories (yielding to event loop per batch)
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
          if (isGeminiTarget && !getGeminiKeyForEmbeddings(options.geminiKey) && !testNeuralEmbedderOverride) {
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
              const candidate = pendingDocs[cursor++];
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
              } catch (err: any) {
                batchErr = err?.message || String(err);
                const isRetryable =
                  /429|503|rate limit|resource_exhausted|timeout/i.test(batchErr) ||
                  err?.status === 429 ||
                  err?.status === 503;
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

            for (let i = 0; i < batch.length; i++) {
              const orig = batch[i];
              const vec = dense.vectors[i];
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
              } catch (upsertErr: any) {
                failedCount++;
                pushFailedId(orig.id);
                pushError(upsertErr?.message || `Failed to store neural record ${orig.id}`);
              }
            }

            if (cursor < pendingDocs.length) {
              await new Promise<void>((r) => setImmediate(r));
            }
          }

          remainingCount = Math.max(0, eligibleCount - skippedAlreadyIndexed - neuralMemoriesIndexed);
        }
      }

      // 4. Integrity validation across migrated collections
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
    } catch (err: any) {
      if (!dryRun && rollbackSnapshot) {
        try {
          chromaDb.restoreBackup(rollbackSnapshot, 'replace');
          chromaDb.flushSync();
        } catch {
          // rollback best effort
        }
      }
      const errMsg = err?.message || String(err) || 'Migration aborted due to unexpected error';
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

export type DatabaseVerificationState =
  | 'CLIENT_CONFIGURED'
  | 'CONNECTION_VERIFIED'
  | 'READ_VERIFIED'
  | 'WRITE_VERIFIED'
  | 'SCHEMA_VERIFIED'
  | 'DEGRADED'
  | 'UNAVAILABLE';

/**
 * Genuine non-destructive database health check verifying Supabase SQL (if configured)
 * and local Chroma vector persistence without lying about availability.
 */
export async function checkDatabaseHealth() {
  const t0 = Date.now();
  const totalVectors = chromaDb.countTotalVectors();
  const telemetry = chromaDb.getPersistenceTelemetry();
  const persistPath = chromaDb.getPersistPath();

  // Check local filesystem store readability & directory writability non-destructively
  let localReadable = false;
  let localWritable = false;
  try {
    const dir = path.dirname(persistPath);
    if (fs.existsSync(persistPath)) {
      fs.accessSync(persistPath, fs.constants.R_OK);
      localReadable = true;
    } else if (fs.existsSync(dir)) {
      fs.accessSync(dir, fs.constants.R_OK);
      localReadable = true;
    }
    if (fs.existsSync(dir)) {
      fs.accessSync(dir, fs.constants.W_OK);
      localWritable = true;
    }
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
      let vmQuery: any = client.from('vector_memories').select('id');
      if (typeof vmQuery.limit === 'function') {
        vmQuery = vmQuery.limit(1);
      }
      const vmRes = await vmQuery;
      if (vmRes?.error) {
        throw new Error(`vector_memories probe failed: ${vmRes.error.message}`);
      }

      let upsQuery: any = client.from('user_provider_settings').select('uid');
      if (typeof upsQuery.limit === 'function') {
        upsQuery = upsQuery.limit(1);
      }
      const upsRes = await upsQuery;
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
    } catch (err: any) {
      supabaseError = err?.message || String(err);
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
