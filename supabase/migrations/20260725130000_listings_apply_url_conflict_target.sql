-- Phase 2 / Task 4: make (user_id, apply_url) usable as an ON CONFLICT target.
--
-- Phase 1 created this index PARTIAL:
--
--   CREATE UNIQUE INDEX listings_user_apply_url_key
--     ON public.listings (user_id, apply_url) WHERE apply_url IS NOT NULL;
--
-- Postgres cannot infer a partial index from `ON CONFLICT (user_id, apply_url)`
-- unless the statement also restates the index predicate, which PostgREST's
-- `onConflict` parameter has no way to express. Upserting would therefore fail
-- outright with 42P10 "no unique or exclusion constraint matching the ON
-- CONFLICT specification" — not silently, but on every ingested listing.
--
-- Dropping the WHERE clause makes the index inferable. The behaviour for rows
-- with no apply_url is unchanged: Postgres treats NULLs as distinct by default
-- (NULLS DISTINCT), so a user can still have many listings with a NULL
-- apply_url, exactly as the partial index allowed.

DROP INDEX IF EXISTS public.listings_user_apply_url_key;

CREATE UNIQUE INDEX listings_user_apply_url_key
  ON public.listings (user_id, apply_url);
