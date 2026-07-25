-- Phase 2 fix-up / Task A: two-stage triage.
--
-- A numeric 0-100 match_score requires a real job description. Digest emails
-- carry only a title, a company and a stipend — no skill list at all. The
-- scoring rubric weights required-skill overlap at 50% and nice-to-have overlap
-- at 10%, so scoring a digest listing meant 60% of the number was the model
-- inferring skills from a job title. That is precisely the generic "AI/ML
-- keyword overlap" inflation the rubric forbids, dressed up as a percentage.
--
-- Digest-ingested listings therefore get a coarse LABEL instead, and match_score
-- stays NULL until a JD is supplied.
--
-- Three distinct states now exist, and they must not be conflated:
--
--   match_score NULL, triage_label NULL      Phase 1 row, never assessed
--   match_score NULL, triage_label NOT NULL  seen and triaged, not yet scorable
--   match_score NOT NULL                     scored against a real JD
--
-- Existing rows are NOT backfilled and NOT rescored. Rows ingested before this
-- migration carry a fabricated-JD score; they keep it, and their
-- score_prompt_version still marks them stale in the UI.

CREATE TYPE public.triage_label AS ENUM ('Likely', 'Unlikely', 'Unknown');

ALTER TABLE public.listings
  ADD COLUMN triage_label public.triage_label,
  ADD COLUMN triage_rationale TEXT,
  ADD COLUMN triage_prompt_version TEXT;

COMMENT ON COLUMN public.listings.triage_label IS
  'Coarse title-only assessment for listings with no JD. NOT a score and never comparable to one. NULL together with a NULL match_score means the row was never assessed; non-NULL with a NULL match_score means "seen, not yet scorable".';

COMMENT ON COLUMN public.listings.triage_rationale IS
  'One-line justification for triage_label. Separate from match_rationale, which only ever describes a JD-backed score.';

COMMENT ON COLUMN public.listings.triage_prompt_version IS
  'Version of the triage prompt/model that produced triage_label. Deliberately independent of score_prompt_version — the two prompts version separately.';

-- Drives the dashboard's "awaiting JD" view.
CREATE INDEX listings_user_triage_label_idx
  ON public.listings (user_id, triage_label);
