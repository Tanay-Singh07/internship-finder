// Ingestion entry point: fetch -> parse -> persist -> advance watermark.
//
// SERVER ONLY. Shared by the manual "Poll now" action and the scheduled cron
// route so there is exactly one ingestion path.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { collectNewListings, commitWatermarks, type PollResult } from "./poll.server";

export interface IngestionRunSummary extends PollResult {
  listingsInserted: number;
  listingsAlreadyTracked: number;
}

export async function runIngestionForUser(userId: string): Promise<IngestionRunSummary> {
  const outcome = await collectNewListings(userId);

  if (!outcome.result.connected || outcome.batches.length === 0) {
    return { ...outcome.result, listingsInserted: 0, listingsAlreadyTracked: 0 };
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

  return { ...outcome.result, listingsInserted, listingsAlreadyTracked };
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
