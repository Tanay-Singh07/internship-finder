// Applies "you applied" signals from Wellfound/Unstop confirmation emails.
//
// SERVER ONLY.
//
// This path NEVER creates a listing. It only flips an existing row to Applied,
// and only when exactly one row matches. Ambiguity is left alone.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getMessage, listMessageIds } from "@/lib/gmail/client.server";
import {
  buildStatusGmailQuery,
  matchListing,
  parseApplicationConfirmation,
  type MatchableListing,
} from "./status-matching";

/** Watermark key in ingestion_state for this non-listing signal source. */
const STATUS_PLATFORM = "status-signals";

const STATUS_WINDOW_DAYS = 7;

export interface StatusSyncResult {
  confirmationsSeen: number;
  listingsMarkedApplied: number;
  unmatched: number;
}

export async function syncApplicationStatuses(
  userId: string,
  accessToken: string,
): Promise<StatusSyncResult> {
  const result: StatusSyncResult = {
    confirmationsSeen: 0,
    listingsMarkedApplied: 0,
    unmatched: 0,
  };

  const { data: stateRow } = await supabaseAdmin
    .from("ingestion_state")
    .select("last_internal_date")
    .eq("user_id", userId)
    .eq("platform", STATUS_PLATFORM)
    .maybeSingle();

  const watermark = Number(stateRow?.last_internal_date ?? 0);

  const summaries = await listMessageIds(accessToken, buildStatusGmailQuery(STATUS_WINDOW_DAYS));
  if (summaries.length === 0) return result;

  const { data: listingRows, error } = await supabaseAdmin
    .from("listings")
    .select("id,title,company,status")
    .eq("user_id", userId);

  if (error) throw new Error(`Failed to load listings for status matching: ${error.message}`);

  // Kept in memory and mutated as we go, so two confirmations for the same
  // company in one run cannot both claim the same listing.
  const listings: MatchableListing[] = (listingRows ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    company: row.company,
    status: row.status,
  }));

  let highWater = watermark;
  let highWaterId: string | null = null;

  for (const summary of summaries) {
    let message;
    try {
      message = await getMessage(accessToken, summary.id);
    } catch (err) {
      console.error(`[status] failed to fetch ${summary.id}`, err);
      continue;
    }

    if (message.internalDate <= watermark) continue;
    if (message.internalDate > highWater) {
      highWater = message.internalDate;
      highWaterId = message.id;
    }

    const signal = parseApplicationConfirmation(message.sender, message.subject);
    if (!signal) continue; // reminder, rejection or marketing — not a confirmation

    result.confirmationsSeen += 1;

    const match = matchListing(listings, signal);
    if (!match) {
      // No confident match. Deliberately do nothing: never create a row, never guess.
      result.unmatched += 1;
      continue;
    }

    const { error: updateError } = await supabaseAdmin
      .from("listings")
      .update({ status: "Applied" })
      .eq("id", match.id)
      .eq("user_id", userId);

    if (updateError) {
      console.error(`[status] failed to mark ${match.id} applied`, updateError.message);
      continue;
    }

    match.status = "Applied";
    result.listingsMarkedApplied += 1;
  }

  if (highWater > watermark) {
    await supabaseAdmin.from("ingestion_state").upsert(
      {
        user_id: userId,
        platform: STATUS_PLATFORM,
        last_internal_date: highWater,
        last_message_id: highWaterId,
        last_run_at: new Date().toISOString(),
        last_run_status: "ok",
        listings_ingested: result.listingsMarkedApplied,
      },
      { onConflict: "user_id,platform" },
    );
  }

  return result;
}
