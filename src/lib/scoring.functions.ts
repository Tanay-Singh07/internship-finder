import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { canonicalizeApplyUrl } from "@/lib/ingestion/canonical-url";
import type { Tables } from "@/integrations/supabase/types";

const ScoreInput = z.object({
  title: z.string().min(1).max(300).optional(),
  company: z.string().max(300).optional(),
  jd_text: z.string().min(20).max(30000),
  apply_url: z.string().max(2000).optional(),
});

export interface ScoreListingResult {
  listing: Tables<"listings">;
  /** True when this apply_url was already tracked, so nothing was re-scored. */
  alreadyTracked: boolean;
}

export const scoreListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => ScoreInput.parse(data))
  .handler(async ({ data, context }): Promise<ScoreListingResult> => {
    // Canonicalize with the SAME function the digest parser uses. Trimming
    // alone would let a hand-pasted URL carrying tracking params sit alongside
    // the digest-ingested row for the identical listing — dedupe would hold
    // within each path and break exactly between them.
    const rawApplyUrl = data.apply_url?.trim() || null;
    const applyUrl = rawApplyUrl ? canonicalizeApplyUrl(rawApplyUrl) : null;
    if (rawApplyUrl && !applyUrl) {
      throw new Error("Apply URL must be an http(s) URL.");
    }

    // Dedupe BEFORE the LLM call. Re-submitting a listing that is already
    // tracked must not spend tokens, and must not surface a raw Postgres
    // uniqueness error to the user.
    if (applyUrl) {
      const { data: existing, error: lookupError } = await context.supabase
        .from("listings")
        .select("*")
        .eq("user_id", context.userId)
        .eq("apply_url", applyUrl)
        .maybeSingle();

      if (lookupError) throw new Error(lookupError.message);
      if (existing) return { listing: existing, alreadyTracked: true };
    }

    // One scoring implementation, shared with Gmail ingestion.
    const { scoreJobDescription } = await import("./scoring-core.server");
    const scored = await scoreJobDescription({
      title: data.title,
      company: data.company,
      jdText: data.jd_text,
    });

    const { data: rows, error } = await context.supabase
      .from("listings")
      .upsert(
        {
          user_id: context.userId,
          source_platform: "manual",
          title: scored.titleGuess || "Untitled listing",
          company: scored.companyGuess || null,
          apply_url: applyUrl,
          jd_text: data.jd_text,
          match_score: scored.score,
          match_rationale: scored.rationale,
          score_prompt_version: scored.promptVersion,
          status: "New",
        },
        { onConflict: "user_id,apply_url", ignoreDuplicates: true },
      )
      .select();

    if (error) throw new Error(error.message);

    if (rows && rows.length > 0) return { listing: rows[0], alreadyTracked: false };

    // ignoreDuplicates swallowed the write: another request inserted the same
    // apply_url between the lookup above and this upsert. Return the winner.
    // Unreachable when applyUrl is null, since a NULL apply_url never conflicts.
    if (!applyUrl) throw new Error("Listing could not be saved.");

    const { data: existing, error: raceError } = await context.supabase
      .from("listings")
      .select("*")
      .eq("user_id", context.userId)
      .eq("apply_url", applyUrl)
      .maybeSingle();

    if (raceError) throw new Error(raceError.message);
    if (!existing) throw new Error("Listing could not be saved.");

    return { listing: existing, alreadyTracked: true };
  });

const AddJdInput = z.object({
  id: z.string().uuid(),
  jd_text: z.string().min(20).max(30000),
});

/**
 * Promotes a triaged listing to a scored one.
 *
 * Gmail ingestion can only produce a triage label, because a digest email has
 * no job description in it. This is how a row crosses over: the user pastes the
 * JD they found by opening the listing, and the row gets a real match_score
 * from the same rubric the paste-in flow uses.
 *
 * triage_label is deliberately NOT cleared. Keeping both makes it possible to
 * see later whether title-only triage agreed with the JD-backed score, which is
 * the only feedback the triage prompt will ever get.
 */
export const addJdToListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => AddJdInput.parse(data))
  .handler(async ({ data, context }): Promise<{ listing: Tables<"listings"> }> => {
    const { data: existing, error: lookupError } = await context.supabase
      .from("listings")
      .select("*")
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .maybeSingle();

    if (lookupError) throw new Error(lookupError.message);
    if (!existing) throw new Error("Listing not found.");

    const { scoreJobDescription } = await import("./scoring-core.server");
    const scored = await scoreJobDescription({
      title: existing.title,
      company: existing.company ?? undefined,
      jdText: data.jd_text,
    });

    // title and company are NOT written back. The stored values were parsed
    // from the digest's own markup (or typed by the user); the model's guesses
    // are inference over prose and must never overwrite them. Passing them in
    // above is what keeps the rationale talking about the right role.
    const { data: updated, error } = await context.supabase
      .from("listings")
      .update({
        jd_text: data.jd_text,
        match_score: scored.score,
        match_rationale: scored.rationale,
        score_prompt_version: scored.promptVersion,
      })
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return { listing: updated };
  });

const IdInput = z.object({
  id: z.string().uuid(),
  status: z.enum(["New", "Reviewed", "Applied", "Skipped"]),
});

export const updateListingStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => IdInput.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("listings")
      .update({ status: data.status })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

const DeleteInput = z.object({ id: z.string().uuid() });

export const deleteListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => DeleteInput.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("listings")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
