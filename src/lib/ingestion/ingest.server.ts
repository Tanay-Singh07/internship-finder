// Persists parsed listings: dedupe first, score second, insert third.
//
// SERVER ONLY.
//
// Order matters. The duplicate check runs BEFORE the LLM call so a re-sent
// digest costs zero tokens — at ~2 digests/day with 10-15 listings each and
// heavy overlap between consecutive digests, scoring blindly would waste the
// large majority of calls.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { SCORE_PROMPT_VERSION, scoreJobDescription } from "@/lib/scoring-core.server";
import type { ParsedBatch } from "./poll.server";

export interface IngestOutcome {
  inserted: number;
  alreadyTracked: number;
  errors: string[];
}

/**
 * Digest emails carry only title, company and stipend — never the job
 * description body. Fetching the listing page to enrich this is deliberately
 * NOT done: Phase 2 makes zero network calls to job-platform domains. Scores are
 * therefore based on the role title and company alone, which is weaker than the
 * paste-in flow where a full JD is available.
 */
function synthesiseJdText(listing: ParsedBatch["listings"][number], platform: string): string {
  return [
    `${listing.title} at ${listing.company}.`,
    `Stipend/salary: ${listing.stipendText ?? "not stated"}.`,
    `Source: ${platform} alert email digest (title and company only — no job description body was available).`,
    `Listing URL: ${listing.applyUrl}`,
  ].join(" ");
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
      const scored = await scoreJobDescription({
        title: listing.title,
        company: listing.company,
        jdText: synthesiseJdText(listing, batch.platform),
      });

      const { data, error } = await supabaseAdmin
        .from("listings")
        .upsert(
          {
            user_id: userId,
            source_platform: batch.platform,
            title: scored.titleGuess || listing.title,
            company: scored.companyGuess || listing.company,
            stipend_text: listing.stipendText,
            apply_url: applyUrl,
            jd_text: synthesiseJdText(listing, batch.platform),
            received_at: listing.receivedAt,
            match_score: scored.score,
            match_rationale: scored.rationale,
            score_prompt_version: SCORE_PROMPT_VERSION,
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
