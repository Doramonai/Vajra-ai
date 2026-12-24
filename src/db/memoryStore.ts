/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import {
  BASELINE_EMBEDDER_MODEL,
  BASELINE_EMBEDDER_VERSION,
  chromaDb,
  type ChromaBackupSnapshot,
  type ChromaCollection,
  type ChromaVectorDocument,
  type EmbeddingKind,
} from './chromaVectorStore.ts';
import type { CloudflareCredentials } from '../lib/cloudflareGateway.ts';
import { recomputeAndPersistAdaptiveProfile } from './adaptiveProfileStore.ts';
import {
  computeContentHash,
  embedTextsCascade,
  extractMeaningfulTerms,
  extractMemoryPreferenceTopicKey,
  getActiveNeuralMemoryCollections,
  getPerEmbedderMemoryCollection,
  isStrictUserOwner,
  normalizeAuthenticatedUserId,
  tokenJaccardSimilarity,
} from './embeddings.ts';
import {
  adaptiveProfilesCol,
  artifactsCol,
  liveMemoriesCol,
  memoriesCol,
  messagesCol,
  reactionFeedbackCol,
  sessionFilesCol,
  sessionsCol,
  usersCol,
  type MemoryTier,
  type StoredDocumentArtifact,
  type StoredMemory,
  type StoredUser,
} from './storeTypes.ts';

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

export interface SearchedMemoryItem {
  id: string;
  role: string;
  text: string;
  similarity?: number;
  createdAt: Date;
  sessionId: string;
  memoryTier?: MemoryTier;
  embeddingKind?: EmbeddingKind;
  embeddingModel?: string;
  pinned?: boolean;
  tags?: string[];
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
  items: SearchedMemoryItem[];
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
        pinned: Boolean(m.pinned),
        tags: Array.isArray(m.tags) ? m.tags : undefined,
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
    const shortItems: SearchedMemoryItem[] = baseDocs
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
        pinned: Boolean(d.metadata.pinned),
        tags: Array.isArray(d.metadata.tags) ? d.metadata.tags : undefined,
      }));

    let combined: SearchedMemoryItem[] = shortItems;
    if (tier === 'all') {
      const lt = await getLongTermPersistentMemory(verifiedUid, undefined, {
        limit: Math.min(200, limit + offset),
        offset: 0,
        sessionId: options.sessionId,
        category: options.category,
      });
      const ltItems: SearchedMemoryItem[] = lt.items.map((m) => ({
        id: m.id,
        role: m.sourceType || 'memory',
        text: `User: ${m.userQuery}\nAI: ${m.aiResponse}`,
        similarity: m.similarity,
        createdAt: new Date(m.createdAt),
        sessionId: m.sessionId || 'session-default',
        memoryTier: 'long_term' as const,
        embeddingKind: m.retrievalKind,
        embeddingModel: m.embeddingModel || BASELINE_EMBEDDER_MODEL,
        pinned: Boolean(m.pinned),
        tags: Array.isArray(m.tags) ? m.tags : undefined,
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

  const shortMapped: SearchedMemoryItem[] = results.map((r) => ({
    id: r.document.id,
    role: r.document.metadata.role,
    text: r.document.text,
    similarity: Number(r.similarity.toFixed(3)),
    createdAt: new Date(r.document.createdAt),
    sessionId: r.document.metadata.sessionId,
    memoryTier: 'short_term' as const,
    embeddingKind: r.embeddingKind,
    embeddingModel: r.document.embeddingModel || BASELINE_EMBEDDER_MODEL,
    pinned: Boolean(r.document.metadata.pinned),
    tags: Array.isArray(r.document.metadata.tags) ? r.document.metadata.tags : undefined,
  }));

  let merged: SearchedMemoryItem[] = shortMapped;
  if (tier === 'all') {
    const lt = await getLongTermPersistentMemory(verifiedUid, targetQuery, {
      limit: Math.min(200, limit + offset),
      offset: 0,
      sessionId: options.sessionId,
      category: options.category,
    });
    const ltMapped: SearchedMemoryItem[] = lt.items.map((m) => ({
      id: m.id,
      role: m.sourceType || 'memory',
      text: `User: ${m.userQuery}\nAI: ${m.aiResponse}`,
      similarity: m.similarity,
      createdAt: new Date(m.createdAt),
      sessionId: m.sessionId || 'session-default',
      memoryTier: 'long_term' as const,
      embeddingKind: m.retrievalKind,
      embeddingModel: m.embeddingModel || BASELINE_EMBEDDER_MODEL,
      pinned: Boolean(m.pinned),
      tags: Array.isArray(m.tags) ? m.tags : undefined,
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
  dbMessages: Array<{ id: string; role: string; text: string; sessionId: string; memoryTier: 'short_term'; createdAt: Date; similarity?: number }>;
  memoryRecords: Array<Omit<StoredMemory, 'createdAt'> & { similarity: number; retrievalKind: EmbeddingKind; memoryTier: 'long_term'; createdAt: Date }>;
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
  attachmentMeta?: unknown;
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

    for (const colName of chromaDb.getCollectionNames()) {
      if (colName.startsWith('docs_') || colName.startsWith('memories_neural_')) {
        const col = chromaDb.getOrCreateCollection<{ userId?: string }>(colName, { allowLocalFallback: false });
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

interface ScopedDocMetadata {
  sessionId?: string | null;
  conversationId?: string | null;
  fileName?: string | null;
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
    const byCollectionMap = new Map<string, number>();
    let total = 0;

    const matchSession = (meta?: ScopedDocMetadata) =>
      !sid || meta?.sessionId === sid || meta?.conversationId === sid;
    const matchFile = (meta?: ScopedDocMetadata) => !fname || meta?.fileName === fname;

    const delCol = async <T extends ScopedDocMetadata>(
      name: string,
      col: ChromaCollection<T>,
      pred?: (doc: ChromaVectorDocument<T>) => boolean
    ) => {
      await col.getByUserAsync(verifiedUid);
      const removed = await col.deleteByUserAsync(verifiedUid, pred);
      if (removed > 0) {
        byCollectionMap.set(name, (byCollectionMap.get(name) || 0) + removed);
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
      const docPred = (d: ChromaVectorDocument<ScopedDocMetadata>) =>
        matchSession(d.metadata) && matchFile(d.metadata);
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
      await delCol('user_reaction_feedback', reactionFeedbackCol as unknown as ChromaCollection<ScopedDocMetadata>);
      await delCol('user_adaptive_profiles', adaptiveProfilesCol as unknown as ChromaCollection<ScopedDocMetadata>);
      await delCol('sessions', sessionsCol as unknown as ChromaCollection<ScopedDocMetadata>);
      await delCol('users', usersCol as unknown as ChromaCollection<ScopedDocMetadata>);
    }

    if (total > 0) {
      chromaDb.flushSync();
    }

    return {
      deleted: total > 0,
      deletedCount: total,
      byCollection: Object.fromEntries(byCollectionMap),
    };
  });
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
  snapshot: Partial<ChromaBackupSnapshot> & { collections?: Record<string, ChromaVectorDocument<Record<string, unknown>>[]> },
  mode: 'merge' | 'replace' = 'merge'
) {
  return chromaDb.restoreBackup(snapshot, mode);
}
