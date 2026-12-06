-- Create monastery_structure_portraits table & storage bucket for 4x6 portrait photos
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

-- Ensure public Supabase Storage bucket for structure portraits exists
INSERT INTO storage.buckets (id, name, public)
VALUES ('structure_portraits', 'structure_portraits', TRUE)
ON CONFLICT (id) DO UPDATE SET public = TRUE;

-- Refresh Supabase PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
