-- ============================================================================
-- OmniAgent User Feedback Table, Indexes & Strict Row-Level Security (RLS)
-- Safe, idempotent migration for:
--   1. public.user_feedback (server-side service_role access only)
-- Contains optional user contact/email and feedback messages; NEVER expose
-- directly to anon or authenticated browser clients.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'anonymous',
  is_guest BOOLEAN NOT NULL DEFAULT true,
  rating SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  optional_contact TEXT,
  source TEXT NOT NULL DEFAULT 'settings',
  app_name TEXT,
  app_version TEXT,
  viewport TEXT,
  client_timestamp TEXT,
  delivered_via_webhook BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_user_feedback_created_at
  ON public.user_feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_feedback_user_id
  ON public.user_feedback (user_id);

-- Enforce Row-Level Security (owner/backend service_role only)
ALTER TABLE public.user_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_feedback FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_feedback_service_role_all" ON public.user_feedback;
CREATE POLICY "user_feedback_service_role_all"
  ON public.user_feedback
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.user_feedback FROM PUBLIC;
REVOKE ALL ON TABLE public.user_feedback FROM anon;
REVOKE ALL ON TABLE public.user_feedback FROM authenticated;
