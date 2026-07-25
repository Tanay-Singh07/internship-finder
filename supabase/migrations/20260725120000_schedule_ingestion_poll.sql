-- Phase 2 / Task 2: run the Gmail poll every 30 minutes.
--
-- pg_cron + pg_net rather than a Supabase Edge Function: the brief keeps all
-- server logic in TanStack Start server routes, so the database's only job is to
-- make a scheduled HTTPS call to /api/ingest/poll.
--
-- At ~2 alert emails/day this cadence is already generous. Do not poll faster.
--
-- ONE-TIME SETUP (run once, in the SQL editor, after deploying):
--
--   select vault.create_secret(
--     'https://<your-deployed-host>/api/ingest/poll', 'ingestion_poll_url');
--   select vault.create_secret(
--     '<same value as INGESTION_CRON_SECRET env var>', 'ingestion_cron_secret');
--
-- The secrets live in Vault rather than inline in this migration so the shared
-- secret is not committed to the repository.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.trigger_ingestion_poll()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, vault
AS $$
DECLARE
  v_url    text;
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_url
    FROM vault.decrypted_secrets WHERE name = 'ingestion_poll_url';
  SELECT decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets WHERE name = 'ingestion_cron_secret';

  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE WARNING 'Ingestion poll not configured: create the ingestion_poll_url and ingestion_cron_secret Vault secrets.';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_ingestion_poll() FROM anon, authenticated;

SELECT cron.schedule(
  'internship-radar-ingestion-poll',
  '*/30 * * * *',
  $$SELECT public.trigger_ingestion_poll();$$
);
