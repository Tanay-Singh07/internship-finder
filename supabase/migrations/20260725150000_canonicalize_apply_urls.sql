-- Phase 2 fix-up / Task B: backfill apply_url canonicalization.
--
-- Until now the paste-in path only TRIMMED apply_url while the digest parser
-- canonicalized it. The same listing entered both ways therefore produced two
-- different strings and two rows. Both paths now share
-- src/lib/ingestion/canonical-url.ts; this migration brings existing rows in
-- line with it.
--
-- Scope is deliberately narrow: only Internshala listing URLs are rewritten,
-- because those are the only shape the app can canonicalize without guessing.
-- Generic tracking-param stripping is NOT backfilled — it would rewrite URLs
-- for hosts we have never seen, and every such row was hand-entered and is
-- correct as the user typed it.
--
-- Idempotent: re-running rewrites nothing, because an already-canonical URL is
-- its own canonical form.

-- Mirrors the Internshala branch of canonicalizeApplyUrl(). Created in public
-- so the DO block below can see it regardless of session handling, and dropped
-- at the end of this migration — it is not part of the schema.
CREATE OR REPLACE FUNCTION public.__canonicalize_internshala_url(url TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT CASE
    WHEN url ~* '^https?://(www\.)?internshala\.com/(internship/detail|appcast/job)/[^/?#]'
      THEN regexp_replace(
             url,
             '^https?://(www\.)?internshala\.com/(internship/detail|appcast/job)/([^/?#]+).*$',
             'https://internshala.com/\2/\3'
           )
    ELSE url
  END;
$fn$;

DO $$
DECLARE
  collision RECORD;
  deleted_count INT := 0;
  kept_count INT := 0;
BEGIN
  -- Two rows can canonicalize to the same URL. They cannot both survive the
  -- unique (user_id, apply_url) index, so resolve collisions BEFORE rewriting.
  -- Keep the oldest row: it carries the longer status history.
  FOR collision IN
    SELECT later.id, later.status, later.apply_url, later.user_id,
           public.__canonicalize_internshala_url(later.apply_url) AS canonical
    FROM public.listings AS later
    WHERE EXISTS (
      SELECT 1
      FROM public.listings AS earlier
      WHERE earlier.user_id = later.user_id
        AND earlier.id <> later.id
        -- Tuple compare, not created_at alone: two rows written in the same
        -- transaction share a created_at, and a plain < would call neither one
        -- the winner, leaving both to be rewritten into the same URL.
        AND (earlier.created_at, earlier.id) < (later.created_at, later.id)
        AND public.__canonicalize_internshala_url(earlier.apply_url)
            = public.__canonicalize_internshala_url(later.apply_url)
    )
    ORDER BY later.created_at
  LOOP
    IF collision.status = 'New' THEN
      -- Untouched by the user: nothing is lost by dropping it.
      DELETE FROM public.listings WHERE id = collision.id;
      deleted_count := deleted_count + 1;
      RAISE NOTICE 'canonicalize: deleted duplicate New listing % (% -> %)',
        collision.id, collision.apply_url, collision.canonical;
    ELSE
      -- The user has triaged this row. Deleting it would silently discard
      -- their work, so leave it alone, un-canonicalized, and say so loudly.
      kept_count := kept_count + 1;
      RAISE WARNING 'canonicalize: listing % (status %) collides with an older row on % — LEFT UNCHANGED, resolve by hand',
        collision.id, collision.status, collision.canonical;
    END IF;
  END LOOP;

  RAISE NOTICE 'canonicalize: % duplicate(s) deleted, % left for manual resolution',
    deleted_count, kept_count;
END $$;

-- Rewrite everything that can be rewritten without colliding.
--
-- The guard has to consider post-update state, not just current state: a single
-- UPDATE evaluates its WHERE against the pre-update snapshot, so two rows that
-- BOTH still need rewriting would both pass a naive "is the canonical URL free?"
-- check and then both be set to it. Hence the second branch — a row yields to
-- any older sibling that is heading for the same canonical URL. That older
-- sibling is exactly the row the DO block above chose to keep.
UPDATE public.listings AS l
SET apply_url = public.__canonicalize_internshala_url(l.apply_url)
WHERE l.apply_url IS NOT NULL
  AND public.__canonicalize_internshala_url(l.apply_url) <> l.apply_url
  AND NOT EXISTS (
    SELECT 1
    FROM public.listings AS other
    WHERE other.user_id = l.user_id
      AND other.id <> l.id
      AND (
        -- Another row already occupies the canonical URL.
        other.apply_url = public.__canonicalize_internshala_url(l.apply_url)
        -- Or an older row is about to be rewritten into it.
        OR (
          public.__canonicalize_internshala_url(other.apply_url)
            = public.__canonicalize_internshala_url(l.apply_url)
          AND (other.created_at, other.id) < (l.created_at, l.id)
        )
      )
  );

DROP FUNCTION public.__canonicalize_internshala_url(TEXT);
