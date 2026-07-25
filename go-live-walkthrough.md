# Internship Radar — Go-Live Walkthrough

Work through this in order. **Do not skip ahead**, and do not mark a stage done
until its checkpoint actually passes. The whole point of this session is to
replace "written" with "observed".

---

## Sequencing correction (read first)

You asked for: OAuth client → env vars → Vault secrets → migrations → poll.

Do it in this order instead:

**Migrations → Google Cloud → env vars → connect Gmail → manual poll → *then*
Vault + cron.**

Two reasons:

1. **The Vault secrets and `pg_cron` are only needed for the *scheduled* poll.**
   `/settings` already has a **Poll now** button (`runIngestionNow` in
   `settings.tsx:82`). You can prove the entire pipeline without cron existing.
   Turn on the schedule last, once you know the thing it schedules works.
2. **`pg_cron` cannot call your laptop.** `pg_net` makes the HTTP request from
   Supabase's cloud, so `http://localhost:3000/api/ingest/poll` is unreachable.
   If you're testing locally, cron is not merely unnecessary — it's impossible.

---

## Stage 0 — Decide where you're running

Pick one before touching anything, because the OAuth redirect URI must match exactly.

- **Local** (`npm run dev`, `http://localhost:3000`) — best for the first run.
  Errors land in your terminal instead of a hosted log you have to go find.
- **Deployed** (Lovable Cloud host) — required eventually for cron.

Recommendation: local for Stages 1–5, deploy for Stage 6.

---

## Stage 1 — Apply the migrations

Seven files, none ever applied. They are timestamp-named, so alphabetical order
*is* the correct order:

```
20260724174038_50fd946f-...  (Phase 1 — may already be applied)
20260725090000_gmail_credentials.sql
20260725100000_ingestion_state.sql
20260725110000_score_prompt_version.sql
20260725120000_schedule_ingestion_poll.sql   <-- SKIP FOR NOW (Stage 6)
20260725130000_listings_apply_url_conflict_target.sql
20260725140000_triage.sql
20260725150000_canonicalize_apply_urls.sql   <-- destructive, read below
```

### 1a. Pre-flight — know what you have before you change it

In the Supabase SQL editor, run:

```sql
select count(*) as total,
       count(*) filter (where apply_url is not null) as with_url,
       count(*) filter (where status <> 'New') as touched
from public.listings;

select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'listings'
order by ordinal_position;
```

Write the numbers down. If `total` is 0 or single digits, the destructive
migration in 1c has essentially no blast radius and you can relax about it.

Also confirm Phase 1 is already applied — if `listings` doesn't exist, run
`20260724174038_...` first.

### 1b. Apply, one at a time

Paste each file's contents into the SQL editor and run it **individually**, in
the order above, **skipping `20260725120000`**. After each one, confirm no error
before moving to the next. Do not paste all six at once — if something fails you
want to know exactly which one.

Expected results:

| Migration | What should happen |
| --- | --- |
| `090000_gmail_credentials` | new `gmail_credentials` table, RLS on |
| `100000_ingestion_state` | new watermark table |
| `110000_score_prompt_version` | new column, all existing rows NULL |
| `130000_apply_url_conflict_target` | index dropped and recreated without `WHERE` |
| `140000_triage` | `triage_label` enum + 3 columns |

If `130000` fails with a unique-violation, you have genuine duplicate
`(user_id, apply_url)` rows — stop and tell me, don't force it.

### 1c. The destructive one

`20260725150000_canonicalize_apply_urls.sql` rewrites existing `apply_url`
values and **deletes** duplicate rows — but only rows with `status = 'New'`.
Rows you've marked Reviewed/Applied/Skipped are never deleted; they're left
alone and reported via `RAISE WARNING`.

Before running it, snapshot the table so a mistake is reversible:

```sql
create table public.listings_backup_20260725 as
  select * from public.listings;
```

Then run the migration and **read the NOTICE/WARNING output** in the editor. It
tells you how many rows were deleted and how many need manual attention. If it
reports any warnings, deal with them now rather than later.

Drop the backup table once Stage 5 passes and you're happy.

**Checkpoint 1:** all six applied without error, and you have read the
canonicalization output rather than scrolled past it.

---

## Stage 2 — Google Cloud OAuth client

1. <https://console.cloud.google.com/> → create a project (name it anything).
2. **APIs & Services → Library** → search **Gmail API** → **Enable**.
3. **APIs & Services → OAuth consent screen** → **External**.
   Fill in app name, your support email, developer contact email.
4. **Scopes** → Add → `https://www.googleapis.com/auth/gmail.readonly`.
   Add nothing else. Not `gmail.modify`, not `gmail.metadata`.
5. **Test users** → add `tanaysingh349@gmail.com`.
6. **Credentials → Create Credentials → OAuth client ID → Web application.**
   Authorised redirect URIs — add both so you don't have to come back:
   - `http://localhost:3000/api/gmail/callback`
   - `https://<your-deployed-host>/api/gmail/callback`
7. Copy the **Client ID** and **Client secret**.

### ⚠️ The 7-day trap — `docs/gmail-ingestion.md` is wrong about this

That doc says staying in **Testing** mode "is fine for a single user". It isn't.
Google expires refresh tokens after **7 days** for any app whose publishing
status is *Testing*. Your ingestion would run fine for a week, then start
failing with `invalid_grant`, and the dashboard would just quietly stop getting
new listings — the worst possible failure mode for a tool whose job is to tell
you about things.

Fix: on the OAuth consent screen, set publishing status to **In production**.
You are not submitting for verification — you'll get an "Google hasn't verified
this app" interstitial when you connect, and you click **Advanced → Go to
\<app\> (unsafe)** as the app's own owner. That's expected for a personal app
using a restricted scope. Verification is only needed to remove the warning and
to go past 100 users.

Refresh tokens can still be revoked by: 6 months unused, you revoking access,
**a Google password change** (specifically affects Gmail scopes), or exceeding
50 outstanding tokens. Reconnecting via `/settings` fixes all of them.

Also worth fixing in code later: check that a failed refresh surfaces
"Gmail disconnected — reconnect" in the UI rather than failing silently in a
server log. Add it to the next prompt if it doesn't.

**Checkpoint 2:** you have a Client ID and secret, both redirect URIs are
registered, and publishing status reads **In production**.

---

## Stage 3 — Environment variables

Create `.dev.vars` in the repo root. It's already git-ignored
(`.gitignore:21`). **Do not put any of this in `.env`** — that file is
committed and currently holds only publishable Supabase values.

```
GOOGLE_CLIENT_ID=<from Stage 2>
GOOGLE_CLIENT_SECRET=<from Stage 2>
GOOGLE_REDIRECT_URI=http://localhost:3000/api/gmail/callback
GMAIL_OAUTH_STATE_SECRET=<any long random string>
INGESTION_CRON_SECRET=<any long random string — save it, Stage 6 needs it>
```

Generate the two random secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

You also need, from Lovable Cloud's env (they're injected in the hosted
environment but absent locally):

```
SUPABASE_SERVICE_ROLE_KEY=<Supabase dashboard → Settings → API → service_role>
LOVABLE_API_KEY=<from your Lovable project settings>
```

The service-role key bypasses RLS. It belongs in `.dev.vars` and nowhere else —
never in `.env`, never in a `VITE_` variable, never in a commit.

**Checkpoint 3:** `npm run dev` starts clean, and `git status` shows
`.dev.vars` as untracked-and-ignored (it should not appear at all).

---

## Stage 4 — Connect Gmail

1. `npm run dev`, open `http://localhost:3000`, sign in as usual.
2. Go to **/settings** → **Connect Gmail**.
3. Click through the unverified-app warning (Stage 2).
4. Grant the read-only permission. Google should show exactly one Gmail
   permission: *Read all resources and their metadata*. If it asks for anything
   write-related, stop — the scope config is wrong.

Then verify server-side, in the SQL editor:

```sql
select user_id, email, created_at,
       refresh_token is not null as has_token
from public.gmail_credentials;
```

**Checkpoint 4:** one row, `has_token = true`, and `/settings` shows connected.
If the callback errored, the message is in your terminal — the redirect URI
mismatching by even a trailing slash is the usual cause.

---

## Stage 5 — Run one poll, by hand

On `/settings`, click **Poll now**.

This is the first time the Gmail API, the parser, the triage prompt, and the DB
writes have ever run together. Expect something to break. That's the point of
doing it before cron exists.

Watch your terminal, then check the result:

```sql
select source_platform, title, company, stipend_text,
       triage_label, match_score, apply_url, received_at
from public.listings
where source_platform = 'internshala'
order by created_at desc
limit 20;
```

### What "working" looks like

- Rows exist with `source_platform = 'internshala'`.
- `match_score` is **NULL** on all of them, `triage_label` is populated. A number
  here means the triage rewrite didn't take effect.
- `apply_url` is canonical: `https://internshala.com/internship/detail/<slug>`
  or `.../appcast/job/<slug>` — **no** `et.internshala.com`, no subscriber ID,
  no `utm_`.
- Titles and companies are real, not `Untitled listing`.

### Then immediately click Poll now a second time

```sql
select count(*) from public.listings where source_platform = 'internshala';
```

The count must be **identical**. If it doubled, dedupe is broken and you found
it in the cheapest possible way. This is the single most valuable check in this
document.

### Sanity-check the triage prompt

It has never returned a label. Look at the actual distribution:

```sql
select triage_label, count(*) from public.listings
where triage_label is not null group by 1;
```

If everything is `Likely`, the prompt is useless — it's not discriminating, just
agreeing. Given your inbox, you should expect a meaningful number of `Unlikely`
(the digests are full of Data Science / AI-ML / Web Designing roles that PRD §3.3
explicitly excludes) and some `Unknown`. Spot-check five rows against
`triage_rationale` and see whether the reasoning is defensible. If it isn't,
that's a prompt-tuning round — but now you'd be tuning against real output
instead of guessing.

**Checkpoint 5:** two polls, one set of rows, triage labels that discriminate.

---

## Stage 6 — Only now: deploy, Vault, cron

Do not start this until Checkpoint 5 passes.

1. **Deploy**, and set every `.dev.vars` variable as a server-side env var in
   Lovable Cloud, with `GOOGLE_REDIRECT_URI` pointing at the deployed host.
2. **Reconnect Gmail on the deployed app** — the token you minted locally is
   tied to the same account but you want to confirm the deployed callback works.
3. **Poll now** on the deployed `/settings`. It must work there before cron,
   because cron calls the same endpoint.
4. **Vault secrets** — in the SQL editor:

   ```sql
   select vault.create_secret(
     'https://<your-deployed-host>/api/ingest/poll', 'ingestion_poll_url');
   select vault.create_secret(
     '<the exact INGESTION_CRON_SECRET value>', 'ingestion_cron_secret');
   ```

   Both names must match exactly — `trigger_ingestion_poll()` looks them up by
   name and logs a `RAISE WARNING` and silently returns if either is missing.

5. **Apply `20260725120000_schedule_ingestion_poll.sql`.**

6. **Verify the endpoint before trusting the schedule:**

   ```bash
   curl -i -X POST https://<host>/api/ingest/poll \
     -H "Authorization: Bearer <INGESTION_CRON_SECRET>" \
     -H "Content-Type: application/json" -d '{}'
   ```

   Expect `200` and `{"ok":true,...}`. Then run it again with a wrong secret and
   confirm `401`. An endpoint that authenticates correctly is worth ten minutes.

7. **Confirm the schedule exists and then that it fired:**

   ```sql
   select jobid, schedule, jobname, active from cron.job;

   -- after waiting past the next :00 or :30
   select jobid, status, return_message, start_time
   from cron.job_run_details
   order by start_time desc limit 5;
   ```

**Checkpoint 6:** `cron.job_run_details` shows a successful run you did not
trigger by hand.

---

## Afterwards

Update the Status table at the top of `docs/gmail-ingestion.md` to reflect what
actually ran. Every ❌ you can honestly turn into ✅ is worth more than the last
three rounds of code.

Things likely to need a follow-up round once you have real output:

- Triage prompt tuning, if the label distribution is degenerate.
- `invalid_grant` handling surfaced in the UI.
- Whether ~2 digests/day at 10–15 listings each makes the dashboard noisy enough
  to want a `triage_label = 'Unlikely'` default filter.

---

Sources for the 7-day refresh token behaviour:
[Google OAuth Refresh Token: Expiration, 7-Day Limit & Lifetime Explained](https://www.unipile.com/google-oauth-refresh-token/) ·
[Google OAuth invalid_grant — what it means & how to fix it (Nango)](https://nango.dev/blog/google-oauth-invalid-grant-token-has-been-expired-or-revoked) ·
[Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2)
