-- ============================================================================
-- OmniAgent R2 Migration: pgvector HNSW Hybrid Index & Fast Semantic RPC
-- Safe, idempotent, non-destructive upgrade over 001_omniagent_core_tables.sql
--
-- Reconciles legacy schema variants without risking existing user data:
--   - Canonical owner column:     uid (backfilled from legacy user_id if present)
--   - Canonical body column:      text (backfilled from legacy content if present)
--   - Canonical collection col:   collection_name (default 'memories')
--   - Canonical session col:      session_id (backfilled from metadata->>'sessionId' / 'conversationId')
--   - Legacy dense vector col:    embedding JSONB (live DB) or DOUBLE PRECISION[] (fresh 001 installs)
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
DECLARE
  emb_data_type TEXT;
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

  -- Detect live embedding column type (JSONB in live DB vs DOUBLE PRECISION[] in fresh 001 installs)
  SELECT data_type INTO emb_data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'vector_memories'
    AND column_name = 'embedding';

  IF emb_data_type = 'jsonb' THEN
    -- Record actual embedding dimensions without altering existing JSONB vectors
    EXECUTE $sql$
      UPDATE public.vector_memories
      SET embedding_dimensions = jsonb_array_length(embedding)
      WHERE embedding_dimensions IS NULL
        AND embedding IS NOT NULL
        AND jsonb_typeof(embedding) = 'array'
        AND jsonb_array_length(embedding) > 0
    $sql$;

    -- Backfill embedding_vec strictly for 1024-dim JSONB arrays (preserves 128-dim and 3072-dim rows)
    EXECUTE $sql$
      UPDATE public.vector_memories
      SET embedding_vec = (embedding::text)::vector(1024)
      WHERE embedding_vec IS NULL
        AND embedding IS NOT NULL
        AND jsonb_typeof(embedding) = 'array'
        AND jsonb_array_length(embedding) = 1024
    $sql$;
  ELSE
    -- Record actual embedding dimensions without altering existing DOUBLE PRECISION[] vectors
    EXECUTE $sql$
      UPDATE public.vector_memories
      SET embedding_dimensions = array_length(embedding, 1)
      WHERE embedding_dimensions IS NULL
        AND array_length(embedding, 1) IS NOT NULL
        AND array_length(embedding, 1) > 0
    $sql$;

    -- Backfill embedding_vec strictly for 1024-dim array rows (never touches 128-dim or 3072-dim rows)
    EXECUTE $sql$
      UPDATE public.vector_memories
      SET embedding_vec = embedding::vector(1024)
      WHERE embedding_vec IS NULL
        AND array_length(embedding, 1) = 1024
    $sql$;
  END IF;

  -- Enforce non-empty ownership UID for all future writes without blocking legacy rows
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_vector_memories_uid_non_empty'
      AND conrelid = 'public.vector_memories'::regclass
  ) THEN
    ALTER TABLE public.vector_memories
      ADD CONSTRAINT chk_vector_memories_uid_non_empty
      CHECK (uid IS NOT NULL AND uid <> '') NOT VALID;
  END IF;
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
SET search_path = public, pg_temp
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

REVOKE ALL ON FUNCTION public.match_vector_memories(vector(1024), TEXT, INTEGER, DOUBLE PRECISION, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_vector_memories(vector(1024), TEXT, INTEGER, DOUBLE PRECISION, TEXT, TEXT) TO authenticated, service_role;

-- 6. Trigger to auto-sync session_id, embedding_dimensions, and embedding_vec (1024d) on insert/update
-- Uses jsonb_array_length when public.vector_memories.embedding is JSONB (live DB),
-- or array_length when public.vector_memories.embedding is DOUBLE PRECISION[] (fresh 001 installs).
DO $$
DECLARE
  emb_data_type TEXT;
BEGIN
  SELECT data_type INTO emb_data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'vector_memories'
    AND column_name = 'embedding';

  IF emb_data_type = 'jsonb' THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.vector_memories_sync_derived()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SET search_path = public, pg_temp
      AS $body$
      DECLARE
        emb_len INTEGER;
        embedding_changed BOOLEAN;
      BEGIN
        IF (NEW.session_id IS NULL OR NEW.session_id = '') AND NEW.metadata IS NOT NULL THEN
          NEW.session_id := COALESCE(
            NULLIF(NEW.metadata->>'sessionId', ''),
            NULLIF(NEW.metadata->>'conversationId', ''),
            ''
          );
        END IF;

        IF NEW.embedding IS NOT NULL AND jsonb_typeof(NEW.embedding) = 'array' THEN
          emb_len := jsonb_array_length(NEW.embedding);
        ELSE
          emb_len := NULL;
        END IF;
        embedding_changed := (TG_OP = 'INSERT') OR (NEW.embedding IS DISTINCT FROM OLD.embedding);

        IF emb_len IS NOT NULL AND emb_len > 0 THEN
          NEW.embedding_dimensions := emb_len;
          IF emb_len = 1024 THEN
            IF embedding_changed OR NEW.embedding_vec IS NULL THEN
              NEW.embedding_vec := (NEW.embedding::text)::vector(1024);
            END IF;
          ELSIF embedding_changed THEN
            -- Prevent stale 1024-dim HNSW vector when embedding is updated to non-1024 dimensions
            NEW.embedding_vec := NULL;
          END IF;
        ELSIF embedding_changed THEN
          -- Preserve direct embedding_vec-only writes when caller did not supply legacy JSONB array
          IF TG_OP = 'UPDATE' OR NEW.embedding_vec IS NULL THEN
            NEW.embedding_dimensions := NULL;
            NEW.embedding_vec := NULL;
          END IF;
        END IF;

        NEW.updated_at := timezone('utc', now());
        RETURN NEW;
      END;
      $body$;
    $fn$;
  ELSE
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.vector_memories_sync_derived()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SET search_path = public, pg_temp
      AS $body$
      DECLARE
        emb_len INTEGER;
        embedding_changed BOOLEAN;
      BEGIN
        IF (NEW.session_id IS NULL OR NEW.session_id = '') AND NEW.metadata IS NOT NULL THEN
          NEW.session_id := COALESCE(
            NULLIF(NEW.metadata->>'sessionId', ''),
            NULLIF(NEW.metadata->>'conversationId', ''),
            ''
          );
        END IF;

        emb_len := array_length(NEW.embedding, 1);
        embedding_changed := (TG_OP = 'INSERT') OR (NEW.embedding IS DISTINCT FROM OLD.embedding);

        IF emb_len IS NOT NULL AND emb_len > 0 THEN
          NEW.embedding_dimensions := emb_len;
          IF emb_len = 1024 THEN
            IF embedding_changed OR NEW.embedding_vec IS NULL THEN
              NEW.embedding_vec := NEW.embedding::vector(1024);
            END IF;
          ELSIF embedding_changed THEN
            -- Prevent stale 1024-dim HNSW vector when embedding is updated to non-1024 dimensions
            NEW.embedding_vec := NULL;
          END IF;
        ELSIF embedding_changed THEN
          -- Preserve direct embedding_vec-only writes when caller did not supply legacy array
          IF TG_OP = 'UPDATE' OR NEW.embedding_vec IS NULL THEN
            NEW.embedding_dimensions := NULL;
            NEW.embedding_vec := NULL;
          END IF;
        END IF;

        NEW.updated_at := timezone('utc', now());
        RETURN NEW;
      END;
      $body$;
    $fn$;
  END IF;
END
$$;

DROP TRIGGER IF EXISTS trg_vector_memories_sync_derived ON public.vector_memories;
CREATE TRIGGER trg_vector_memories_sync_derived
  BEFORE INSERT OR UPDATE ON public.vector_memories
  FOR EACH ROW
  EXECUTE FUNCTION public.vector_memories_sync_derived();

REVOKE ALL ON FUNCTION public.vector_memories_sync_derived() FROM PUBLIC, anon;
