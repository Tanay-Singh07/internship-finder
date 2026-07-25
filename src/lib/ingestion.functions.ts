import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface IngestionStatus {
  platform: string;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  lastRunError: string | null;
  listingsIngested: number;
}

export interface ManualPollResult {
  connected: boolean;
  messagesSeen: number;
  listingsParsed: number;
  listingsInserted: number;
  listingsAlreadyTracked: number;
  listingsMarkedApplied: number;
  errors: string[];
}

/** Manual "Poll now" for the settings page. Same code path as the cron run. */
export const runIngestionNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ManualPollResult> => {
    const { runIngestionForUser } = await import("./ingestion/run.server");
    const summary = await runIngestionForUser(context.userId);

    return {
      connected: summary.connected,
      messagesSeen: summary.messagesSeen,
      listingsParsed: summary.listingsParsed,
      listingsInserted: summary.listingsInserted,
      listingsAlreadyTracked: summary.listingsAlreadyTracked,
      listingsMarkedApplied: summary.listingsMarkedApplied,
      errors: summary.errors,
    };
  });

export const getIngestionStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<IngestionStatus[]> => {
    const { data, error } = await context.supabase
      .from("ingestion_state")
      .select("platform,last_run_at,last_run_status,last_run_error,listings_ingested")
      .eq("user_id", context.userId);

    if (error) throw new Error(error.message);

    return (data ?? []).map((row) => ({
      platform: row.platform,
      lastRunAt: row.last_run_at,
      lastRunStatus: row.last_run_status,
      lastRunError: row.last_run_error,
      listingsIngested: row.listings_ingested,
    }));
  });
