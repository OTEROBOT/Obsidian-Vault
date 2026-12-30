// Supabase SQL Schema for Obsidian Vault
import { SUPABASE_URL, STORAGE_BUCKET, ADMIN_EMAIL } from '../utils/supabase';

const projectRef = SUPABASE_URL.replace('https://', '').replace('.supabase.co', '');

export const POSTGRES_SCHEMA_SQL = `-- =========================================================
-- OBSIDIAN VAULT - SUPABASE DATABASE SCHEMA & POLICIES
-- Project: Obsidian Vault (${projectRef})
-- Storage Bucket: ${STORAGE_BUCKET}
-- Admin Email: ${ADMIN_EMAIL}
-- =========================================================

-- 1. Categories
CREATE TABLE IF NOT EXISTS public.vault_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  icon TEXT DEFAULT 'Folder',
  parent_id TEXT DEFAULT NULL,
  color TEXT DEFAULT '#38bdf8',
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Tags
CREATE TABLE IF NOT EXISTS public.vault_tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT DEFAULT '#38bdf8',
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. Media Items
CREATE TABLE IF NOT EXISTS public.vault_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  url TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'web',
  thumbnail_url TEXT DEFAULT '',
  media_url TEXT DEFAULT '',
  embed_type TEXT DEFAULT 'none',
  embed_id TEXT DEFAULT '',
  category_id TEXT DEFAULT 'dev-engineering',
  tags TEXT[] DEFAULT '{}',
  site_name TEXT DEFAULT '',
  favicon TEXT DEFAULT '',
  views_count INT DEFAULT 0,
  likes_count INT DEFAULT 0,
  is_pinned BOOLEAN DEFAULT false,
  source TEXT DEFAULT 'url',
  file_name TEXT DEFAULT '',
  file_size TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  created_by TEXT DEFAULT ''
);
ALTER TABLE public.vault_items ALTER COLUMN category_id SET DEFAULT 'dev-engineering';

-- 4. Comments
CREATE TABLE IF NOT EXISTS public.vault_comments (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES public.vault_items(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  author_avatar TEXT DEFAULT '',
  author_email TEXT DEFAULT '',
  is_google_user BOOLEAN DEFAULT false,
  is_admin BOOLEAN DEFAULT false,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  likes INT DEFAULT 0
);

-- 5. System & Visual Config
CREATE TABLE IF NOT EXISTS public.vault_config (
  id TEXT PRIMARY KEY DEFAULT 'default'
);

-- Adds any missing column, for new and existing tables
ALTER TABLE public.vault_config
  ADD COLUMN IF NOT EXISTS vault_name TEXT DEFAULT 'Obsidian Vault',
  ADD COLUMN IF NOT EXISTS vault_tagline TEXT DEFAULT 'Ultra-fast, luxury cyber-dark link and media repository',
  ADD COLUMN IF NOT EXISTS allow_guest_comments BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS favicon_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS banner_bg_url TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS banner_title TEXT DEFAULT 'OBSIDIAN VAULT',
  ADD COLUMN IF NOT EXISTS banner_subtitle TEXT DEFAULT 'Ultra-fast, luxury cyber-dark link and media repository',
  ADD COLUMN IF NOT EXISTS banner_badge TEXT DEFAULT 'คลังไซเบอร์ความเร็วสูง',
  ADD COLUMN IF NOT EXISTS banner_overlay_opacity NUMERIC DEFAULT 0.75,
  ADD COLUMN IF NOT EXISTS show_banner BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS banner_slides JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS banner_auto_slide BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS banner_slide_interval INT DEFAULT 5,
  ADD COLUMN IF NOT EXISTS banner_transition TEXT DEFAULT 'slide',
  ADD COLUMN IF NOT EXISTS banner_height TEXT DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

INSERT INTO public.vault_config (id) VALUES ('default')
ON CONFLICT DO NOTHING;

-- 6. Enable Row Level Security
ALTER TABLE public.vault_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_config ENABLE ROW LEVEL SECURITY;

-- 7. Admin check
CREATE OR REPLACE FUNCTION public.is_vault_admin()
RETURNS boolean AS $$
BEGIN
  RETURN (lower(coalesce(auth.jwt() ->> 'email', '')) = lower('${ADMIN_EMAIL}'));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Categories
DROP POLICY IF EXISTS "Public Read Categories" ON public.vault_categories;
CREATE POLICY "Public Read Categories" ON public.vault_categories FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public Write Categories" ON public.vault_categories;
DROP POLICY IF EXISTS "Admin Write Categories" ON public.vault_categories;
CREATE POLICY "Admin Write Categories" ON public.vault_categories FOR ALL
  USING (public.is_vault_admin()) WITH CHECK (public.is_vault_admin());

-- Tags
DROP POLICY IF EXISTS "Public Read Tags" ON public.vault_tags;
CREATE POLICY "Public Read Tags" ON public.vault_tags FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public Write Tags" ON public.vault_tags;
DROP POLICY IF EXISTS "Admin Write Tags" ON public.vault_tags;
CREATE POLICY "Admin Write Tags" ON public.vault_tags FOR ALL
  USING (public.is_vault_admin()) WITH CHECK (public.is_vault_admin());

-- Config
DROP POLICY IF EXISTS "Public Read Config" ON public.vault_config;
CREATE POLICY "Public Read Config" ON public.vault_config FOR SELECT USING (true);
DROP POLICY IF EXISTS "Allow Write Config" ON public.vault_config;
DROP POLICY IF EXISTS "Admin Write Config" ON public.vault_config;
CREATE POLICY "Admin Write Config" ON public.vault_config FOR ALL
  USING (public.is_vault_admin()) WITH CHECK (public.is_vault_admin());

-- Items
DROP POLICY IF EXISTS "Public Read Items" ON public.vault_items;
CREATE POLICY "Public Read Items" ON public.vault_items FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public Write Items" ON public.vault_items;
DROP POLICY IF EXISTS "Admin Write Items" ON public.vault_items;
CREATE POLICY "Admin Write Items" ON public.vault_items FOR ALL
  USING (public.is_vault_admin()) WITH CHECK (public.is_vault_admin());

-- Comments
DROP POLICY IF EXISTS "Public Read Comments" ON public.vault_comments;
CREATE POLICY "Public Read Comments" ON public.vault_comments FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public Write Comments" ON public.vault_comments;
DROP POLICY IF EXISTS "Public Insert Comments" ON public.vault_comments;
CREATE POLICY "Public Insert Comments" ON public.vault_comments FOR INSERT
WITH CHECK (
  (is_admin IS NOT TRUE OR public.is_vault_admin())
  AND (coalesce(author_email, '') = ''
       OR lower(author_email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  AND (is_google_user IS NOT TRUE
       OR coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google')
  AND likes = 0
  AND (auth.uid() IS NOT NULL
       OR coalesce((SELECT allow_guest_comments FROM public.vault_config
                    WHERE id = 'default'), true))
);

DROP POLICY IF EXISTS "Admin Delete Comments" ON public.vault_comments;
CREATE POLICY "Admin Delete Comments" ON public.vault_comments FOR DELETE
USING (
  public.is_vault_admin()
  OR (coalesce(auth.jwt() ->> 'email', '') <> ''
      AND lower(auth.jwt() ->> 'email') = lower(author_email))
);

-- 8. Storage bucket '${STORAGE_BUCKET}'
INSERT INTO storage.buckets (id, name, public)
VALUES ('${STORAGE_BUCKET}', '${STORAGE_BUCKET}', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public Access vault-media" ON storage.objects;
CREATE POLICY "Public Access vault-media" ON storage.objects
FOR SELECT USING (bucket_id = '${STORAGE_BUCKET}');

DROP POLICY IF EXISTS "Public Upload vault-media" ON storage.objects;
DROP POLICY IF EXISTS "Admin Upload vault-media" ON storage.objects;
CREATE POLICY "Admin Upload vault-media" ON storage.objects
FOR INSERT WITH CHECK (bucket_id = '${STORAGE_BUCKET}' AND public.is_vault_admin());

DROP POLICY IF EXISTS "Public Update vault-media" ON storage.objects;
DROP POLICY IF EXISTS "Admin Update vault-media" ON storage.objects;
CREATE POLICY "Admin Update vault-media" ON storage.objects
FOR UPDATE USING (bucket_id = '${STORAGE_BUCKET}' AND public.is_vault_admin());

DROP POLICY IF EXISTS "Public Delete vault-media" ON storage.objects;
DROP POLICY IF EXISTS "Admin Delete vault-media" ON storage.objects;
CREATE POLICY "Admin Delete vault-media" ON storage.objects
FOR DELETE USING (bucket_id = '${STORAGE_BUCKET}' AND public.is_vault_admin());

-- 9. Seed categories
INSERT INTO public.vault_categories (id, name, slug, description, icon, color)
VALUES
  ('ai-machine-learning', 'AI & Machine Learning', 'ai-machine-learning', 'LLMs, Neural Networks, Agents & Prompts', 'Sparkles', '#06b6d4'),
  ('dev-engineering', 'Dev & Engineering', 'dev-engineering', 'Frontend, Backend, Rust, Go & Architecture', 'Code2', '#3b82f6'),
  ('design-uiux', 'Design & UI/UX', 'design-uiux', 'Typography, Design Systems, Shaders & Cyber Aesthetics', 'Palette', '#a855f7'),
  ('media-audio-video', 'Media & Soundscapes', 'media-audio-video', 'Synthesizers, Ambient Video, Film & Audio Archives', 'Film', '#ec4899'),
  ('cybersec-crypto', 'Cybersec & Web3', 'cybersec-crypto', 'Cryptography, Privacy Protocols & Zero Knowledge', 'ShieldCheck', '#10b981'),
  ('reading-vault', 'Curated Archive', 'reading-vault', 'Deep Reads, Whitepapers & Technical Essays', 'BookMarked', '#f59e0b')
ON CONFLICT DO NOTHING;

-- 10. Seed tags
INSERT INTO public.vault_tags (id, name, color)
VALUES
  ('tag-1', 'AI', '#06b6d4'),
  ('tag-2', 'Vite', '#8b5cf6'),
  ('tag-3', 'React', '#38bdf8'),
  ('tag-4', 'Cyberpunk', '#ec4899'),
  ('tag-5', 'Audio', '#10b981'),
  ('tag-6', 'Video', '#f97316'),
  ('tag-7', 'Design', '#eab308'),
  ('tag-8', 'Security', '#64748b')
ON CONFLICT DO NOTHING;

-- 11. Realtime (PC <-> iPad <-> Mobile)
ALTER TABLE public.vault_items REPLICA IDENTITY FULL;
ALTER TABLE public.vault_categories REPLICA IDENTITY FULL;
ALTER TABLE public.vault_tags REPLICA IDENTITY FULL;
ALTER TABLE public.vault_comments REPLICA IDENTITY FULL;
ALTER TABLE public.vault_config REPLICA IDENTITY FULL;

DO $$
DECLARE
  t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['vault_items','vault_categories','vault_tags','vault_comments','vault_config']
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END;
    END LOOP;
  END IF;
END $$;

-- =========================================================
-- 12. Views & Likes
-- =========================================================

-- Remove unsafe functions, if they were created earlier
DROP FUNCTION IF EXISTS public.toggle_vault_like(TEXT, INT);
DROP FUNCTION IF EXISTS public.toggle_vault_bookmark(TEXT, BOOLEAN);

-- One like per person (or per guest browser) per item.
-- RLS is on with no policies: only the function below can touch it.
CREATE TABLE IF NOT EXISTS public.vault_item_likes (
  item_id TEXT NOT NULL REFERENCES public.vault_items(id) ON DELETE CASCADE,
  liker_id TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (item_id, liker_id)
);
ALTER TABLE public.vault_item_likes ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.increment_vault_view(target_item_id TEXT)
RETURNS INT AS $$
  UPDATE public.vault_items
  SET views_count = coalesce(views_count, 0) + 1
  WHERE id = target_item_id
  RETURNING views_count;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE FUNCTION public.set_vault_like(target_item_id TEXT, client_id UUID, liked BOOLEAN)
RETURNS INT AS $$
DECLARE
  who TEXT := coalesce('user:' || auth.uid()::text, 'guest:' || client_id::text);
  changed INT;
  total INT;
BEGIN
  IF who IS NULL OR liked IS NULL THEN
    RAISE EXCEPTION 'Missing client_id or liked';
  END IF;

  IF liked THEN
    INSERT INTO public.vault_item_likes (item_id, liker_id)
    VALUES (target_item_id, who)
    ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.vault_item_likes
    WHERE item_id = target_item_id AND liker_id = who;
  END IF;
  GET DIAGNOSTICS changed = ROW_COUNT;

  UPDATE public.vault_items
  SET likes_count = greatest(0, coalesce(likes_count, 0)
                    + CASE WHEN liked THEN changed ELSE -changed END)
  WHERE id = target_item_id
  RETURNING likes_count INTO total;
  RETURN total;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

GRANT EXECUTE ON FUNCTION public.increment_vault_view(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_vault_like(TEXT, UUID, BOOLEAN) TO anon, authenticated;

-- =========================================================
-- 13. Bookmarks (synced per logged-in account)
-- =========================================================
CREATE TABLE IF NOT EXISTS public.vault_bookmarks (
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES public.vault_items(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);
ALTER TABLE public.vault_bookmarks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.vault_bookmarks TO authenticated;

DROP POLICY IF EXISTS "Own Read Bookmarks" ON public.vault_bookmarks;
CREATE POLICY "Own Read Bookmarks" ON public.vault_bookmarks FOR SELECT TO authenticated
  USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Own Insert Bookmarks" ON public.vault_bookmarks;
CREATE POLICY "Own Insert Bookmarks" ON public.vault_bookmarks FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "Own Delete Bookmarks" ON public.vault_bookmarks;
CREATE POLICY "Own Delete Bookmarks" ON public.vault_bookmarks FOR DELETE TO authenticated
  USING (user_id = auth.uid());
`;
