-- Create monastery_structure_portraits table & storage bucket for 4x6 portrait photos
-- SAFETY WARNING: Reference migration ONLY. Do NOT run blindly on Production.
CREATE TABLE IF NOT EXISTS public.monastery_structure_portraits (
  member_key TEXT PRIMARY KEY,
  member_name TEXT NOT NULL DEFAULT '',
  role_title TEXT NOT NULL DEFAULT '',
  photo_url TEXT NOT NULL,
  storage_path TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.monastery_structure_portraits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read on monastery_structure_portraits" ON public.monastery_structure_portraits;
CREATE POLICY "Allow public read on monastery_structure_portraits"
  ON public.monastery_structure_portraits
  FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS "Block direct inserts on monastery_structure_portraits" ON public.monastery_structure_portraits;
CREATE POLICY "Block direct inserts on monastery_structure_portraits"
  ON public.monastery_structure_portraits
  FOR INSERT TO anon, authenticated
  WITH CHECK (FALSE);

DROP POLICY IF EXISTS "Block direct updates on monastery_structure_portraits" ON public.monastery_structure_portraits;
CREATE POLICY "Block direct updates on monastery_structure_portraits"
  ON public.monastery_structure_portraits
  FOR UPDATE TO anon, authenticated
  USING (FALSE);

DROP POLICY IF EXISTS "Block direct deletes on monastery_structure_portraits" ON public.monastery_structure_portraits;
CREATE POLICY "Block direct deletes on monastery_structure_portraits"
  ON public.monastery_structure_portraits
  FOR DELETE TO anon, authenticated
  USING (FALSE);

REVOKE ALL PRIVILEGES ON TABLE public.monastery_structure_portraits FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.monastery_structure_portraits FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.monastery_structure_portraits TO service_role;

-- Ensure public Supabase Storage bucket for structure portraits exists with strict limits
-- Uses DO NOTHING on conflict so re-running never silently overwrites an existing Production bucket.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'structure_portraits',
  'structure_portraits',
  TRUE,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/json']
)
ON CONFLICT (id) DO NOTHING;

-- Positive-equality read-only policy (never use bucket_id <> ... FOR ALL policies)
DROP POLICY IF EXISTS "WSD public read structure_portraits" ON storage.objects;
CREATE POLICY "WSD public read structure_portraits"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'structure_portraits');

-- Refresh Supabase PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
