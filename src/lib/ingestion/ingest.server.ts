// Persists parsed listings: dedupe first, triage second, insert third.
//
// SERVER ONLY.
//
// Order matters. The duplicate check runs BEFORE the LLM call so a re-sent
// digest costs zero tokens — at ~2 digests/day with 10-15 listings each and
// heavy overlap between consecutive digests, calling the model blindly would
// waste the large majority of calls.
//
// This path produces a TRIAGE LABEL and never a match_score.
//
// It used to synthesise a fake JD ("<title> at <company>. Stipend: ...") and
// feed it to the scorer. That string contains zero skills, while 60% of the
// scoring rubric is skill overlap — so the model was inferring a skill list
// from a job title and the result was returned as a percentage. Both paths then
// stamped the same score_prompt_version, so nothing downstream could tell a
// title-derived 72 from a JD-derived 72 and the dashboard sorted them as peers.
//
// Digest emails carry only title, company and stipend, and enriching them is
// not an option: Phase 2 makes zero network calls to job-platform domains. So
// the honest output is a coarse label plus a NULL match_score, which the
// dashboard surfaces as "awaiting JD".

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { triageListing } from "@/lib/triage-core.server";
import type { ParsedBatch } from "./poll.server";

export interface IngestOutcome {
  inserted: number;
  alreadyTracked: number;
  errors: string[];
}

async function findExistingApplyUrls(userId: string, applyUrls: string[]): Promise<Set<string>> {
  if (applyUrls.length === 0) return new Set();

  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("apply_url")
    .eq("user_id", userId)
    .in("apply_url", applyUrls);

  if (error) throw new Error(`Failed to check existing listings: ${error.message}`);

  return new Set((data ?? []).map((row) => row.apply_url).filter((url): url is string => Boolean(url)));
}

export async function ingestListings(userId: string, batch: ParsedBatch): Promise<IngestOutcome> {
  const errors: string[] = [];

  // Collapse duplicates within the batch itself before touching the database.
  const unique = new Map(batch.listings.map((listing) => [listing.applyUrl, listing]));
  const existing = await findExistingApplyUrls(userId, [...unique.keys()]);

  let inserted = 0;
  let alreadyTracked = 0;

  for (const [applyUrl, listing] of unique) {
    if (existing.has(applyUrl)) {
      alreadyTracked += 1;
      continue; // no LLM call, no write
    }

    try {
      const triaged = await triageListing({
        title: listing.title,
        company: listing.company,
        stipendText: listing.stipendText,
        platform: batch.platform,
      });

      const { data, error } = await supabaseAdmin
        .from("listings")
        .upsert(
          {
            user_id: userId,
            source_platform: batch.platform,
            // The PARSED values win, always. They came out of the digest's own
            // markup. Nothing here may substitute a model's guess for them —
            // an earlier revision wrote `scored.titleGuess || listing.title`,
            // which let inference override a value we actually read.
            title: listing.title,
            company: listing.company,
            stipend_text: listing.stipendText,
            apply_url: applyUrl,
            // jd_text stays NULL. There is no job description, and writing a
            // synthetic one back would make "needs a JD" unqueryable — the
            // dashboard's Add JD action keys off exactly this.
            received_at: listing.receivedAt,
            triage_label: triaged.label,
            triage_rationale: triaged.rationale,
            triage_prompt_version: triaged.promptVersion,
            // match_score / match_rationale / score_prompt_version stay NULL:
            // no JD, no number.
            status: "New",
          },
          { onConflict: "user_id,apply_url", ignoreDuplicates: true },
        )
        .select("id");

      if (error) throw new Error(error.message);

      // ignoreDuplicates returns zero rows when another run won the race.
      if (data && data.length > 0) inserted += 1;
      else alreadyTracked += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      errors.push(`${listing.title} @ ${listing.company}: ${reason}`);
      console.error(`[ingestion] failed to persist ${applyUrl}`, error);
    }
  }

  return { inserted, alreadyTracked, errors };
}
