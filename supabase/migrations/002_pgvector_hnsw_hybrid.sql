-- ============================================================================
-- OmniAgent R2 Migration: pgvector HNSW Hybrid Index & Fast Semantic RPC
-- Safe, idempotent upgrade over 001_init_memory_tables.sql
-- Preserves existing 128-dim DOUBLE PRECISION[] rows while enabling HNSW ANN
-- indexing for 1024-dim neural dense embeddings (e.g. nvidia/nv-embed-v1).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS embedding_vec vector(1024);

CREATE INDEX IF NOT EXISTS idx_vector_memories_embedding_hnsw
  ON public.vector_memories
  USING hnsw (embedding_vec vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS idx_vector_memories_user_session
  ON public.vector_memories (user_id, session_id);

CREATE OR REPLACE FUNCTION public.match_vector_memories(
  query_embedding vector(1024),
  match_user_id TEXT,
  match_count INTEGER DEFAULT 8,
  min_similarity DOUBLE PRECISION DEFAULT 0.25,
  filter_session_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  id TEXT,
  user_id TEXT,
  session_id TEXT,
  content TEXT,
  metadata JSONB,
  similarity DOUBLE PRECISION,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    vm.id,
    vm.user_id,
    vm.session_id,
    vm.content,
    vm.metadata,
    (1 - (vm.embedding_vec <=> query_embedding))::DOUBLE PRECISION AS similarity,
    vm.created_at
  FROM public.vector_memories vm
  WHERE vm.user_id = match_user_id
    AND vm.embedding_vec IS NOT NULL
    AND (filter_session_id IS NULL OR vm.session_id = filter_session_id)
    AND (1 - (vm.embedding_vec <=> query_embedding)) >= min_similarity
  ORDER BY vm.embedding_vec <=> query_embedding ASC
  LIMIT GREATEST(1, LEAST(match_count, 100));
$$;
