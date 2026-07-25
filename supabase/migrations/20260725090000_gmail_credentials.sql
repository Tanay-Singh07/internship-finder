-- Phase 2 / Task 1: Gmail read-only OAuth credential storage.
--
-- SECURITY MODEL
-- The refresh token is a long-lived credential for a restricted Google scope
-- (gmail.readonly). It must never reach the browser. This table is therefore
-- readable ONLY by service_role, which bypasses RLS and is used exclusively from
-- *.server.ts modules. RLS is enabled with zero policies for `authenticated`, so
-- even a leaked user JWT selects nothing here.
--
-- The client learns connection status through the get_gmail_status server
-- function, which returns { connected, email } and never the token itself.

CREATE TABLE public.gmail_credentials (
  user_id UUID NOT NULL PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  google_email TEXT,
  refresh_token TEXT NOT NULL,
  access_token TEXT,
  access_token_expires_at TIMESTAMPTZ,
  scope TEXT NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.gmail_credentials ENABLE ROW LEVEL SECURITY;

-- Supabase grants table privileges to anon/authenticated by default. Strip them:
-- no RLS policy exists for these roles, but revoking the grant is belt-and-braces
-- so a future policy added by mistake still cannot expose the token.
REVOKE ALL ON public.gmail_credentials FROM anon, authenticated;
GRANT ALL ON public.gmail_credentials TO service_role;

CREATE TRIGGER update_gmail_credentials_updated_at
  BEFORE UPDATE ON public.gmail_credentials
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
