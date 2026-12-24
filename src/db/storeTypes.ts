/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { chromaDb, type EmbeddingKind } from './chromaVectorStore.ts';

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
  pinned?: boolean;
  tags?: string[];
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
  pinned?: boolean;
  tags?: string[];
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
  pinned?: boolean;
  tags?: string[];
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

export type EmojiSentimentCategory = StoredReactionFeedback['sentiment'];

export interface StructuredChunk {
  text: string;
  sectionHeading?: string;
  charStart: number;
  charEnd: number;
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

export type DatabaseVerificationState =
  | 'CLIENT_CONFIGURED'
  | 'CONNECTION_VERIFIED'
  | 'READ_VERIFIED'
  | 'WRITE_VERIFIED'
  | 'SCHEMA_VERIFIED'
  | 'DEGRADED'
  | 'UNAVAILABLE';

// Core Chroma Vector Collections
export const usersCol = chromaDb.getOrCreateCollection<StoredUser>('users');
export const sessionsCol = chromaDb.getOrCreateCollection<Record<string, unknown>>('sessions');
export const messagesCol = chromaDb.getOrCreateCollection<StoredMessageVector>('messages');
export const memoriesCol = chromaDb.getOrCreateCollection<StoredMemory>('memories');
export const liveMemoriesCol = chromaDb.getOrCreateCollection<StoredLiveMemory>('live_memories');
export const artifactsCol = chromaDb.getOrCreateCollection<StoredDocumentArtifact>('document_artifacts');
export const sessionFilesCol = chromaDb.getOrCreateCollection<SessionFileRecord>('session_files');
export const reactionFeedbackCol = chromaDb.getOrCreateCollection<StoredReactionFeedback>('user_reaction_feedback');
export const adaptiveProfilesCol = chromaDb.getOrCreateCollection<AdaptiveUserProfile>('user_adaptive_profiles');
