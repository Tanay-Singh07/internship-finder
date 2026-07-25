// Ingestion entry point: fetch -> parse -> persist -> advance watermark.
//
// SERVER ONLY. Shared by the manual "Poll now" action and the scheduled cron
// route so there is exactly one ingestion path.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { collectNewListings, commitWatermarks, type PollResult } from "./poll.server";

export interface IngestionRunSummary extends PollResult {
  listingsInserted: number;
  listingsAlreadyTracked: number;
  listingsMarkedApplied: number;
}

/**
 * Status sync is best-effort and must never fail the ingestion run: marking a
 * row Applied is a convenience, ingesting new listings is the job.
 */
async function syncStatusesQuietly(userId: string, errors: string[]): Promise<number> {
  try {
    const { getValidAccessToken } = await import("@/lib/gmail/credentials.server");
    const accessToken = await getValidAccessToken(userId);
    if (!accessToken) return 0;

    const { syncApplicationStatuses } = await import("./status.server");
    const status = await syncApplicationStatuses(userId, accessToken);
    return status.listingsMarkedApplied;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("[ingestion] status sync failed", error);
    errors.push(`status sync: ${reason}`);
    return 0;
  }
}

export async function runIngestionForUser(userId: string): Promise<IngestionRunSummary> {
  const outcome = await collectNewListings(userId);

  if (!outcome.result.connected) {
    return {
      ...outcome.result,
      listingsInserted: 0,
      listingsAlreadyTracked: 0,
      listingsMarkedApplied: 0,
    };
  }

  if (outcome.batches.length === 0) {
    const markedApplied = await syncStatusesQuietly(userId, outcome.result.errors);
    return {
      ...outcome.result,
      listingsInserted: 0,
      listingsAlreadyTracked: 0,
      listingsMarkedApplied: markedApplied,
    };
  }

  const ingestedByPlatform = new Map<string, number>();
  let listingsInserted = 0;
  let listingsAlreadyTracked = 0;

  for (const batch of outcome.batches) {
    const { ingestListings } = await import("./ingest.server");
    const persisted = await ingestListings(userId, batch);

    ingestedByPlatform.set(batch.platform, persisted.inserted);
    listingsInserted += persisted.inserted;
    listingsAlreadyTracked += persisted.alreadyTracked;
    outcome.result.errors.push(...persisted.errors);
  }

  await commitWatermarks(userId, outcome, ingestedByPlatform);

  // Runs after ingestion so a listing inserted this cycle can still be matched
  // by a confirmation email that arrived in the same window.
  const listingsMarkedApplied = await syncStatusesQuietly(userId, outcome.result.errors);

  return { ...outcome.result, listingsInserted, listingsAlreadyTracked, listingsMarkedApplied };
}

/**
 * Runs ingestion for every user who has connected Gmail. Used by the scheduled
 * poll, which has no user context of its own.
 */
export async function runIngestionForAllUsers(): Promise<
  Array<{ userId: string; summary: IngestionRunSummary | null; error: string | null }>
> {
  const { data, error } = await supabaseAdmin.from("gmail_credentials").select("user_id");
  if (error) throw new Error(`Failed to list connected users: ${error.message}`);

  const results = [];
  for (const row of data ?? []) {
    try {
      results.push({ userId: row.user_id, summary: await runIngestionForUser(row.user_id), error: null });
    } catch (err) {
      // One user's failure must not abort the rest of the scheduled run.
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[ingestion] run failed for ${row.user_id}`, err);
      results.push({ userId: row.user_id, summary: null, error: message });
    }
  }

  return results;
}
