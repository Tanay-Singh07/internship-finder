-- Phase 2 / Task 2: ingestion watermark.
--
-- Re-running the poll must not reprocess mail. The watermark is Gmail's
-- internalDate of the newest message already handled, per (user, platform).
--
-- Deliberately NOT based on Gmail's unread flag: the inbox is full of unread
-- mail, and Tanay opening an email in the Gmail UI must not change what the
-- poller does.

CREATE TABLE public.ingestion_state (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  -- Gmail internalDate, milliseconds since epoch. 0 = nothing processed yet.
  last_internal_date BIGINT NOT NULL DEFAULT 0,
  last_message_id TEXT,
  last_run_at TIMESTAMPTZ,
  last_run_status TEXT,
  last_run_error TEXT,
  messages_seen INTEGER NOT NULL DEFAULT 0,
  listings_ingested INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, platform)
);

ALTER TABLE public.ingestion_state ENABLE ROW LEVEL SECURITY;

-- Read-only for the owning user so /settings can show last-run diagnostics.
-- Writes come exclusively from the poller running as service_role.
REVOKE ALL ON public.ingestion_state FROM anon, authenticated;
GRANT SELECT ON public.ingestion_state TO authenticated;
GRANT ALL ON public.ingestion_state TO service_role;

CREATE POLICY "Users can view own ingestion state" ON public.ingestion_state
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TRIGGER update_ingestion_state_updated_at
  BEFORE UPDATE ON public.ingestion_state
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
