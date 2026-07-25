// Gmail ingestion poll.
//
// SERVER ONLY.
//
// Contract: re-running this over already-seen mail must insert nothing and cost
// nothing. Two independent guards enforce that —
//   1. the per-platform watermark below skips messages already processed;
//   2. the (user_id, apply_url) upsert in the persistence step ignores listings
//      that a previous digest already inserted.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getValidAccessToken } from "@/lib/gmail/credentials.server";
import { getMessage, listMessageIds } from "@/lib/gmail/client.server";
import type { ParsedListing } from "./sources";
import { buildGmailQuery, enabledSources, sourceForSender } from "./sources";

/**
 * Gmail search window. The poll runs every 30 minutes, so 2 days is a large
 * safety margin that still recovers from a multi-hour outage without a backfill.
 */
const POLL_WINDOW_DAYS = 2;

export interface PollResult {
  connected: boolean;
  messagesSeen: number;
  messagesProcessed: number;
  listingsParsed: number;
  errors: string[];
}

interface Watermark {
  lastInternalDate: number;
}

async function readWatermarks(userId: string): Promise<Map<string, Watermark>> {
  const { data, error } = await supabaseAdmin
    .from("ingestion_state")
    .select("platform,last_internal_date")
    .eq("user_id", userId);

  if (error) throw new Error(`Failed to read ingestion state: ${error.message}`);

  return new Map(
    (data ?? []).map((row) => [row.platform, { lastInternalDate: Number(row.last_internal_date) }]),
  );
}

interface WatermarkUpdate {
  platform: string;
  lastInternalDate: number;
  lastMessageId: string | null;
  messagesSeen: number;
  listingsIngested: number;
  status: string;
  error: string | null;
}

async function writeWatermark(userId: string, update: WatermarkUpdate): Promise<void> {
  const { error } = await supabaseAdmin.from("ingestion_state").upsert(
    {
      user_id: userId,
      platform: update.platform,
      last_internal_date: update.lastInternalDate,
      last_message_id: update.lastMessageId,
      last_run_at: new Date().toISOString(),
      last_run_status: update.status,
      last_run_error: update.error,
      messages_seen: update.messagesSeen,
      listings_ingested: update.listingsIngested,
    },
    { onConflict: "user_id,platform" },
  );

  if (error) throw new Error(`Failed to write ingestion state: ${error.message}`);
}

export interface ParsedBatch {
  platform: string;
  listings: ParsedListing[];
}

export interface HighWaterMark {
  internalDate: number;
  messageId: string;
}

export interface CollectOutcome {
  result: PollResult;
  batches: ParsedBatch[];
  /** Newest processed message per platform; used to advance the watermark. */
  highWater: Map<string, HighWaterMark>;
}

/**
 * Fetches new alert mail and parses it. Returns what was found without
 * persisting listings — persistence and scoring happen in the caller so the
 * LLM-touching path stays in one place.
 */
export async function collectNewListings(userId: string): Promise<CollectOutcome> {
  const empty: PollResult = {
    connected: false,
    messagesSeen: 0,
    messagesProcessed: 0,
    listingsParsed: 0,
    errors: [],
  };

  if (enabledSources().length === 0) {
    return {
      result: { ...empty, connected: true, errors: ["No ingestion sources enabled."] },
      batches: [],
      highWater: new Map(),
    };
  }

  const accessToken = await getValidAccessToken(userId);
  if (!accessToken) return { result: empty, batches: [], highWater: new Map() };

  const query = buildGmailQuery(POLL_WINDOW_DAYS);
  const summaries = await listMessageIds(accessToken, query);
  const watermarks = await readWatermarks(userId);

  const errors: string[] = [];
  const byPlatform = new Map<string, ParsedListing[]>();
  const highWater = new Map<string, HighWaterMark>();
  let messagesProcessed = 0;

  // Oldest first, so a mid-batch failure still leaves a correct watermark for
  // everything already handled rather than skipping the remainder next run.
  const messages = [];
  for (const summary of summaries) {
    try {
      messages.push(await getMessage(accessToken, summary.id));
    } catch (error) {
      errors.push(`fetch ${summary.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  messages.sort((a, b) => a.internalDate - b.internalDate);

  for (const message of messages) {
    const source = sourceForSender(message.sender);
    if (!source) continue; // sender not in the registry — expected, not an error

    const watermark = watermarks.get(source.platform)?.lastInternalDate ?? 0;
    if (message.internalDate <= watermark) continue;

    try {
      const listings = source.parse(message.html, message.plaintext, new Date(message.internalDate).toISOString());
      const bucket = byPlatform.get(source.platform) ?? [];
      bucket.push(...listings);
      byPlatform.set(source.platform, bucket);
      messagesProcessed += 1;

      const current = highWater.get(source.platform);
      if (!current || message.internalDate > current.internalDate) {
        highWater.set(source.platform, {
          internalDate: message.internalDate,
          messageId: message.id,
        });
      }
    } catch (error) {
      // One bad email must not stop the batch, and must not advance the
      // watermark past itself.
      const reason = error instanceof Error ? error.message : String(error);
      errors.push(`parse ${message.id} (${source.platform}): ${reason}`);
      console.error(`[ingestion] failed to parse ${message.id}`, error);
    }
  }

  const batches: ParsedBatch[] = [...byPlatform.entries()].map(([platform, listings]) => ({
    platform,
    listings,
  }));

  return {
    result: {
      connected: true,
      messagesSeen: summaries.length,
      messagesProcessed,
      listingsParsed: batches.reduce((total, batch) => total + batch.listings.length, 0),
      errors,
    },
    batches,
    highWater,
  };
}

/** Advances the watermark for each platform that produced a processed message. */
export async function commitWatermarks(
  userId: string,
  outcome: CollectOutcome,
  ingestedByPlatform: Map<string, number>,
): Promise<void> {
  const { batches, highWater, result } = outcome;

  for (const batch of batches) {
    const mark = highWater.get(batch.platform);
    if (!mark) continue;

    await writeWatermark(userId, {
      platform: batch.platform,
      lastInternalDate: mark.internalDate,
      lastMessageId: mark.messageId,
      messagesSeen: result.messagesProcessed,
      listingsIngested: ingestedByPlatform.get(batch.platform) ?? 0,
      status: result.errors.length > 0 ? "partial" : "ok",
      error: result.errors.length > 0 ? result.errors.slice(0, 3).join(" | ") : null,
    });
  }
}
