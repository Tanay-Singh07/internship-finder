
CREATE TYPE public.listing_status AS ENUM ('New', 'Reviewed', 'Applied', 'Skipped');

CREATE TABLE public.listings (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_platform TEXT NOT NULL DEFAULT 'manual',
  title TEXT NOT NULL,
  company TEXT,
  stipend_text TEXT,
  apply_url TEXT,
  jd_text TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  match_score INTEGER,
  match_rationale TEXT,
  status public.listing_status NOT NULL DEFAULT 'New',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX listings_user_apply_url_key
  ON public.listings (user_id, apply_url)
  WHERE apply_url IS NOT NULL;

CREATE INDEX listings_user_score_idx ON public.listings (user_id, match_score DESC);
CREATE INDEX listings_user_received_idx ON public.listings (user_id, received_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.listings TO authenticated;
GRANT ALL ON public.listings TO service_role;

ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own listings" ON public.listings
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own listings" ON public.listings
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own listings" ON public.listings
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can delete own listings" ON public.listings
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE TRIGGER update_listings_updated_at
  BEFORE UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
