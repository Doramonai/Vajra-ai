/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mitra AI Chroma Vector DB & RAG Memory Store (v3 Upgraded Memory Engine)
 * Modular facade re-exporting domain modules while preserving 100% backward compatibility.
 */

export {
  type MemoryTier,
  type StoredUser,
  type StoredMessageVector,
  type StoredMemory,
  type StoredLiveMemory,
  type StoredDocumentArtifact,
  type SessionFileRecord,
  type StoredReactionFeedback,
  type AdaptiveUserProfile,
  type WeakTopicMemory,
  type EmojiSentimentCategory,
  type StructuredChunk,
  type MigrationIntegrityValidation,
  type DatabaseVerificationState,
} from './storeTypes.ts';

export {
  EMBEDDER_COLLECTION_MAP,
  MEMORY_NEURAL_COLLECTION_MAP,
  type NeuralEmbedderOverrideFn,
  setNeuralEmbedderOverrideForTests,
  getPerEmbedderCollection,
  getNeuralMemoryCollectionName,
  getPerEmbedderMemoryCollection,
  computeContentHash,
  extractMemoryPreferenceTopicKey,
  embedTextsCascade,
  normalizeAuthenticatedUserId,
  isStrictUserOwner,
} from './embeddings.ts';

export {
  upsertUserProfile,
  getShortTermConversationMemory,
  saveLongTermMemory,
  getLongTermPersistentMemory,
  searchMemoryMessages,
  getSummarizedContextRecords,
  getMitraLiveRecalledMemories,
  saveMitraLiveUserMemory,
  archiveTurnRecord,
  updateMemoryRecord,
  deleteMemoryRecord,
  deleteUserMemories,
  consolidateUserMemories,
  getChromaBackupSnapshot,
  getChromaStoreFilePayload,
  restoreChromaBackupSnapshot,
} from './memoryStore.ts';

export {
  splitDocumentIntoSemanticChunks,
  archiveDocumentArtifact,
  registerSessionFile,
  updateSessionFileSummary,
  getSessionFiles,
  getSessionFilesPaginated,
  getSessionUploadedInventory,
  querySessionArtifactChunks,
  queryRagMemoryRecords,
} from './documentStore.ts';

export {
  saveWeakTopicMemory,
  getWeakTopicsForUser,
  normalizeReactionEmoji,
  classifyEmojiFeedback,
  recordSilentReactionFeedback,
  getAdaptiveUserProfile,
  buildSilentAdaptiveRagContext,
} from './adaptiveProfileStore.ts';

export {
  inspectMemoryMigrationStatus,
  migrateMemoryStore,
  checkDatabaseHealth,
} from './migrationAndHealth.ts';
