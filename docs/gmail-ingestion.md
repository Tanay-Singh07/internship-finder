# Gmail ingestion (Phase 2)

Internship Radar reads internship alert emails out of Gmail and scores them.
It makes **zero network calls to job-platform domains** — every listing comes
from the contents of an email. There is no scraping and no apply/submit action.

## Why a separate Google OAuth client

App sign-in uses Lovable Cloud's managed Google provider (`lovable.auth`).
That client is owned by Lovable and cannot be granted `gmail.readonly`, which is
a Google *restricted* scope. Gmail access therefore uses a **second, dedicated
OAuth client that you own**. The two are independent: Lovable auth logs you into
the app; this client only reads mail.

## One-time Google Cloud setup

1. Create a project at <https://console.cloud.google.com/>.
2. **APIs & Services → Library →** enable **Gmail API**.
3. **APIs & Services → OAuth consent screen**: choose *External*, fill in the
   app name and support email, then add **your own Google account under
   "Test users"**. Staying in *Testing* mode is fine for a single user and
   avoids Google's restricted-scope verification review.
4. Add the scope `https://www.googleapis.com/auth/gmail.readonly`. Do not add
   any other Gmail scope — the app never writes, sends, or deletes.
5. **Credentials → Create Credentials → OAuth client ID → Web application.**
   Add an authorised redirect URI:
   - production: `https://<your-deployed-host>/api/gmail/callback`
   - local dev: `http://localhost:3000/api/gmail/callback`

## Environment variables

Set these as **server-side secrets** (Lovable Cloud env vars, or `.dev.vars`
locally — which is git-ignored).

> Never put these in `.env`. That file **is committed** and currently holds only
> publishable Supabase values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | yes | OAuth client from the step above |
| `GOOGLE_CLIENT_SECRET` | yes | OAuth client secret; also signs the OAuth `state` |
| `GOOGLE_REDIRECT_URI` | recommended | Exact registered redirect URI. Falls back to the request origin if unset. |
| `GMAIL_OAUTH_STATE_SECRET` | optional | Separate HMAC key for the `state` parameter |
| `INGESTION_CRON_SECRET` | yes | Shared secret the scheduled poll presents |

## Connecting

Sign in, open **/settings**, click **Connect Gmail**, and grant read-only
access. The refresh token is stored in `public.gmail_credentials`, a table with
RLS enabled and **no grants to `authenticated`** — only `service_role` (used
exclusively from `*.server.ts` modules) can read it. The browser only ever
receives `{ connected, email, connectedAt }`.

**Disconnect** revokes the grant at Google and deletes the stored row.
