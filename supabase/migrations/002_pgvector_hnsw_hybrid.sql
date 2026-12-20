-- ============================================================================
-- OmniAgent R2 Migration: pgvector HNSW Hybrid Index & Fast Semantic RPC
-- Safe, idempotent, non-destructive upgrade over 001_omniagent_core_tables.sql
--
-- Reconciles legacy schema variants without risking existing user data:
--   - Canonical owner column:     uid (backfilled from legacy user_id if present)
--   - Canonical body column:      text (backfilled from legacy content if present)
--   - Canonical collection col:   collection_name (default 'memories')
--   - Canonical session col:      session_id (backfilled from metadata->>'sessionId' / 'conversationId')
--   - Legacy dense vector col:    embedding DOUBLE PRECISION[] (128-dim preserved intact)
--   - HNSW ANN dense vector col:  embedding_vec vector(1024) (for neural dense models e.g. nv-embed-v1)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Ensure canonical columns exist on public.vector_memories
ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS uid TEXT;

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS collection_name TEXT NOT NULL DEFAULT 'memories';

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS session_id TEXT NOT NULL DEFAULT '';

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS text TEXT NOT NULL DEFAULT '';

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS embedding DOUBLE PRECISION[] NOT NULL DEFAULT '{}';

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS embedding_model TEXT;

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS embedding_dimensions INTEGER;

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.vector_memories
  ADD COLUMN IF NOT EXISTS embedding_vec vector(1024);

-- 2. Non-destructive reconciliation for any legacy databases using user_id / content column names
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'vector_memories' AND column_name = 'user_id'
  ) THEN
    EXECUTE '
      UPDATE public.vector_memories
      SET uid = user_id
      WHERE (uid IS NULL OR uid = '''')
        AND user_id IS NOT NULL
        AND user_id <> ''''
    ';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'vector_memories' AND column_name = 'content'
  ) THEN
    EXECUTE '
      UPDATE public.vector_memories
      SET text = content
      WHERE (text IS NULL OR text = '''')
        AND content IS NOT NULL
        AND content <> ''''
    ';
  END IF;

  -- Backfill session_id safely from JSON metadata if missing
  UPDATE public.vector_memories
  SET session_id = COALESCE(
    NULLIF(metadata->>'sessionId', ''),
    NULLIF(metadata->>'conversationId', ''),
    ''
  )
  WHERE (session_id IS NULL OR session_id = '')
    AND metadata IS NOT NULL
    AND (
      NULLIF(metadata->>'sessionId', '') IS NOT NULL
      OR NULLIF(metadata->>'conversationId', '') IS NOT NULL
    );

  -- Record actual embedding dimensions without altering existing vectors
  UPDATE public.vector_memories
  SET embedding_dimensions = array_length(embedding, 1)
  WHERE embedding_dimensions IS NULL
    AND array_length(embedding, 1) IS NOT NULL
    AND array_length(embedding, 1) > 0;

  -- Backfill embedding_vec strictly for 1024-dim rows (never touches 128-dim lexical rows)
  UPDATE public.vector_memories
  SET embedding_vec = embedding::vector(1024)
  WHERE embedding_vec IS NULL
    AND array_length(embedding, 1) = 1024;
END
$$;

-- 3. Partial HNSW ANN index for 1024-dim neural dense embeddings + B-tree isolation indexes
CREATE INDEX IF NOT EXISTS idx_vector_memories_embedding_hnsw
  ON public.vector_memories
  USING hnsw (embedding_vec vector_cosine_ops)
  WITH (m = 16, ef_construction = 64)
  WHERE embedding_vec IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vector_memories_uid_collection
  ON public.vector_memories (uid, collection_name);

CREATE INDEX IF NOT EXISTS idx_vector_memories_uid_session
  ON public.vector_memories (uid, session_id);

CREATE INDEX IF NOT EXISTS idx_vector_memories_uid_updated_at
  ON public.vector_memories (uid, updated_at DESC);

-- 4. Keep strict RLS enforced after upgrade (owner = auth.uid()::text = uid)
ALTER TABLE public.vector_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vector_memories FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vector_memories_select_own" ON public.vector_memories;
CREATE POLICY "vector_memories_select_own"
  ON public.vector_memories
  FOR SELECT
  TO authenticated
  USING (auth.uid()::text = uid);

DROP POLICY IF EXISTS "vector_memories_insert_own" ON public.vector_memories;
CREATE POLICY "vector_memories_insert_own"
  ON public.vector_memories
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid()::text = uid);

DROP POLICY IF EXISTS "vector_memories_update_own" ON public.vector_memories;
CREATE POLICY "vector_memories_update_own"
  ON public.vector_memories
  FOR UPDATE
  TO authenticated
  USING (auth.uid()::text = uid)
  WITH CHECK (auth.uid()::text = uid);

DROP POLICY IF EXISTS "vector_memories_delete_own" ON public.vector_memories;
CREATE POLICY "vector_memories_delete_own"
  ON public.vector_memories
  FOR DELETE
  TO authenticated
  USING (auth.uid()::text = uid);

DROP POLICY IF EXISTS "vector_memories_service_role_all" ON public.vector_memories;
CREATE POLICY "vector_memories_service_role_all"
  ON public.vector_memories
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.vector_memories FROM anon;

-- 5. Keep canonical match_vector_memories RPC signature aligned to uid / collection_name / session_id / text
-- SECURITY INVOKER ensures caller's RLS policies remain enforced even if called directly.
DROP FUNCTION IF EXISTS public.match_vector_memories(vector(1024), TEXT, INTEGER, DOUBLE PRECISION, TEXT);

CREATE OR REPLACE FUNCTION public.match_vector_memories(
  query_embedding vector(1024),
  match_uid TEXT,
  match_count INTEGER DEFAULT 8,
  min_similarity DOUBLE PRECISION DEFAULT 0.25,
  filter_collection_name TEXT DEFAULT NULL,
  filter_session_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  id TEXT,
  uid TEXT,
  collection_name TEXT,
  session_id TEXT,
  text TEXT,
  metadata JSONB,
  similarity DOUBLE PRECISION,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    vm.id,
    vm.uid,
    vm.collection_name,
    vm.session_id,
    vm.text,
    vm.metadata,
    (1 - (vm.embedding_vec <=> query_embedding))::DOUBLE PRECISION AS similarity,
    vm.created_at,
    vm.updated_at
  FROM public.vector_memories vm
  WHERE vm.uid = match_uid
    AND vm.embedding_vec IS NOT NULL
    AND (filter_collection_name IS NULL OR vm.collection_name = filter_collection_name)
    AND (filter_session_id IS NULL OR vm.session_id = filter_session_id)
    AND (1 - (vm.embedding_vec <=> query_embedding)) >= min_similarity
  ORDER BY vm.embedding_vec <=> query_embedding ASC
  LIMIT GREATEST(1, LEAST(COALESCE(match_count, 8), 100));
$$;

REVOKE ALL ON FUNCTION public.match_vector_memories(vector(1024), TEXT, INTEGER, DOUBLE PRECISION, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.match_vector_memories(vector(1024), TEXT, INTEGER, DOUBLE PRECISION, TEXT, TEXT) TO authenticated, service_role;

-- 6. Trigger to auto-sync session_id, embedding_dimensions, and embedding_vec (1024d) on insert/update
CREATE OR REPLACE FUNCTION public.vector_memories_sync_derived()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.session_id IS NULL OR NEW.session_id = '') AND NEW.metadata IS NOT NULL THEN
    NEW.session_id := COALESCE(
      NULLIF(NEW.metadata->>'sessionId', ''),
      NULLIF(NEW.metadata->>'conversationId', ''),
      ''
    );
  END IF;

  IF array_length(NEW.embedding, 1) IS NOT NULL AND array_length(NEW.embedding, 1) > 0 THEN
    NEW.embedding_dimensions := array_length(NEW.embedding, 1);
    IF array_length(NEW.embedding, 1) = 1024 AND NEW.embedding_vec IS NULL THEN
      NEW.embedding_vec := NEW.embedding::vector(1024);
    END IF;
  END IF;

  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vector_memories_sync_derived ON public.vector_memories;
CREATE TRIGGER trg_vector_memories_sync_derived
  BEFORE INSERT OR UPDATE ON public.vector_memories
  FOR EACH ROW
  EXECUTE FUNCTION public.vector_memories_sync_derived();
