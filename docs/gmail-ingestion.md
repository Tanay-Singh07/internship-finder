# Gmail ingestion (Phase 2)

Internship Radar reads internship alert emails out of Gmail and triages them.
It makes **zero network calls to job-platform domains** — every listing comes
from the contents of an email. There is no scraping and no apply/submit action.

## Status

Everything below is **written but not yet executed**. Nothing in this document
has been confirmed against a live Gmail account, a live database, or a live
model call. Update this table as things actually run — a green test suite is not
evidence that any of it works.

| Step | State | Notes |
| --- | --- | --- |
| Migrations applied | ❌ never | 7 files in `supabase/migrations/`, none pushed to any database |
| Google Cloud OAuth client created | ❌ never | the one-time setup below is unperformed |
| OAuth code exchange (`/api/gmail/callback`) | ❌ never | no token has ever been minted or stored |
| Gmail poll (`runIngestionForUser`) | ❌ never | no message has been fetched from the Gmail API |
| Triage LLM call (`triageListing`) | ❌ never | no listing has been triaged; the prompt is unproven |
| Scoring LLM call (`scoreJobDescription`) | ❌ never run in this phase | Phase 1 rows exist; the current prompt version has not been exercised |
| `pg_cron` 30-minute schedule | ❌ never installed | `20260725120000_schedule_ingestion_poll.sql` is unapplied like the rest |
| Status sync (`syncApplicationStatuses`) | ❌ never | unexercised against real confirmation mail |

What *has* been verified: the unit suite (parsers, source registry, status
matching, URL canonicalization) runs green against real captured digest emails,
`tsc --noEmit` is clean, and `vite build` succeeds. All of that covers pure
functions only. **Every network path and every database path in this pipeline is
unproven.**

## Scores vs triage labels

Two different outputs, and they are not interchangeable:

| Path | Input available | Output |
| --- | --- | --- |
| Gmail digest ingest | title, company, stipend | `triage_label` — `Likely` / `Unlikely` / `Unknown`. `match_score` stays NULL. |
| Paste-in (`/new`) | full job description | `match_score` 0-100 + `match_rationale` |
| Promotion (**Add JD** on the dashboard) | JD pasted onto a triaged row | `match_score`, with `triage_label` retained for comparison |

A digest email contains no job description, and the scoring rubric is 60%
skill overlap. Scoring a digest listing would mean the model inventing a skill
list from a job title and returning it as a percentage. So **no listing gets a
number unless a real JD produced it** — a title-only assessment gets a coarse
label instead, and the dashboard shows it as awaiting a JD.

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
