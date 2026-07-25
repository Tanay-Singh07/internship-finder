-- Phase 2 / Task 4: score provenance.
--
-- Scores are stored, never recomputed. Without a version stamp, changing the
-- scoring prompt leaves older rows scored under the old rubric while the
-- dashboard happily sorts them next to new ones — an invisible apples-to-oranges
-- ranking. Recording the version makes that visible instead of silent.
--
-- Existing Phase 1 rows are left NULL on purpose: they were scored before
-- versioning existed and we do not know which rubric produced them. The UI
-- treats NULL as stale. Nothing is auto-rescored.

ALTER TABLE public.listings
  ADD COLUMN score_prompt_version TEXT;

COMMENT ON COLUMN public.listings.score_prompt_version IS
  'Version of the scoring prompt/model that produced match_score. NULL = scored before versioning (treated as stale).';

CREATE INDEX listings_user_score_version_idx
  ON public.listings (user_id, score_prompt_version);
