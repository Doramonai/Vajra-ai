-- ============================================================================
-- OmniAgent Core Tables, Indexes & Row-Level Security (RLS) Migration
-- Idempotent migration for:
--   1. public.user_provider_settings
--   2. public.vector_memories
-- Do NOT execute destructively; inspect and apply via Supabase CLI / SQL Editor.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_provider_settings (
  uid TEXT PRIMARY KEY,
  encrypted_record JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.vector_memories (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  collection_name TEXT NOT NULL DEFAULT 'memories',
  text TEXT NOT NULL DEFAULT '',
  embedding DOUBLE PRECISION[] NOT NULL DEFAULT '{}',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_vector_memories_uid_collection
  ON public.vector_memories (uid, collection_name);

CREATE INDEX IF NOT EXISTS idx_vector_memories_uid_updated_at
  ON public.vector_memories (uid, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_provider_settings_updated_at
  ON public.user_provider_settings (updated_at DESC);

-- Enable and enforce Row-Level Security on both sensitive user tables
ALTER TABLE public.user_provider_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_provider_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.vector_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vector_memories FORCE ROW LEVEL SECURITY;

-- Strict UID-isolated policies for authenticated users
DROP POLICY IF EXISTS "user_provider_settings_select_own" ON public.user_provider_settings;
CREATE POLICY "user_provider_settings_select_own"
  ON public.user_provider_settings
  FOR SELECT
  TO authenticated
  USING (auth.uid()::text = uid);

DROP POLICY IF EXISTS "user_provider_settings_insert_own" ON public.user_provider_settings;
CREATE POLICY "user_provider_settings_insert_own"
  ON public.user_provider_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid()::text = uid);

DROP POLICY IF EXISTS "user_provider_settings_update_own" ON public.user_provider_settings;
CREATE POLICY "user_provider_settings_update_own"
  ON public.user_provider_settings
  FOR UPDATE
  TO authenticated
  USING (auth.uid()::text = uid)
  WITH CHECK (auth.uid()::text = uid);

DROP POLICY IF EXISTS "user_provider_settings_delete_own" ON public.user_provider_settings;
CREATE POLICY "user_provider_settings_delete_own"
  ON public.user_provider_settings
  FOR DELETE
  TO authenticated
  USING (auth.uid()::text = uid);

DROP POLICY IF EXISTS "user_provider_settings_service_role_all" ON public.user_provider_settings;
CREATE POLICY "user_provider_settings_service_role_all"
  ON public.user_provider_settings
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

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

REVOKE ALL ON TABLE public.user_provider_settings, public.vector_memories FROM anon;

