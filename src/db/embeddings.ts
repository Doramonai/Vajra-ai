/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { GoogleGenAI, type Part } from '@google/genai';
import {
  chromaDb,
  classifyEmbedderModel,
  tokenizeText,
  type ChromaCollection,
} from './chromaVectorStore.ts';
import { embedWithNvidiaNim, resolveNvidiaApiKey } from '../lib/nvidiaGateway.ts';
import {
  embedWithCloudflare,
  resolveCloudflareCredentials,
  type CloudflareCredentials,
} from '../lib/cloudflareGateway.ts';
import type { StoredDocumentArtifact, StoredMemory } from './storeTypes.ts';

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

export function getNeuralEmbedderOverrideForTests(): NeuralEmbedderOverrideFn | null {
  return testNeuralEmbedderOverride;
}

export function getPerEmbedderCollection(
  embedderModel: string,
  expectedDimensions?: number
): ChromaCollection<StoredDocumentArtifact> {
  const mapped = Object.entries(EMBEDDER_COLLECTION_MAP).find(([k]) => k === embedderModel)?.[1];
  const colName =
    mapped ||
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
  const mapped = Object.entries(MEMORY_NEURAL_COLLECTION_MAP).find(([k]) => k === embedderModel)?.[1];
  return (
    mapped ||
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

export function tokenJaccardSimilarity(a: string, b: string): number {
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

export function extractMeaningfulTerms(text: string): string[] {
  return tokenizeText(text).filter((t) => t.length >= 2 && !STOPWORDS_EN.has(t));
}

export function extractMemoryPreferenceTopicKey(text: string): string | null {
  const clean = (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const favMatch = clean.match(/\b(?:my )?favou?rite ([a-z]{2,24}) (?:is|are)\b/);
  if (favMatch?.[1]) return `pref:favorite:${favMatch[1]}`;

  const prefSlotMatch = clean.match(/\bi (?:now |actually )?prefer (?:the )?([a-z]{2,24}) (?:theme|mode|language|model|editor|browser)\b/);
  if (prefSlotMatch?.[1]) return `pref:setting:${prefSlotMatch[1]}`;

  if (/\b(?:dark mode|light mode|ui theme|color theme)\b/.test(clean)) {
    return 'pref:ui_theme';
  }
  if (/\b(?:i live in|i moved to|i am based in|my (?:current )?city is)\b/.test(clean)) {
    return 'profile:location';
  }
  if (/\b(?:my name is|call me)\b/.test(clean)) {
    return 'profile:name';
  }
  if (/\b(?:i work as|my (?:job|role|title) is)\b/.test(clean)) {
    return 'profile:role';
  }
  if (/\bmy timezone is\b/.test(clean)) {
    return 'profile:timezone';
  }
  return null;
}

export function getGeminiKeyForEmbeddings(customKey?: string): string {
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
        for (const [idx, inputItem] of inputs.entries()) {
          const textSlice = inputItem.slice(0, 6000);
          const contentParts: Part[] = [{ text: textSlice }];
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
          const embRes = await Promise.race([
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
      } catch (gemErr: unknown) {
        const msg = gemErr instanceof Error ? gemErr.message : String(gemErr);
        console.warn(`[RAG Embed] ${modelId} failed (${msg}), trying fallback...`);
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

export function getActiveNeuralMemoryCollections(): Array<{ col: ChromaCollection<StoredMemory>; embedder: string }> {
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
