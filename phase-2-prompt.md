# Phase 2 Build Prompt — Internship Radar (Gmail Ingestion)

> Paste this into Claude Code at the root of the Internship Radar repo.
> It is grounded in a real audit of tanaysingh349@gmail.com performed 2026-07-25 —
> the sender addresses and volumes below are observed facts, not assumptions.

---

## Context

You are working on **Internship Radar**, a single-user tool that scores internship
listings against a fixed resume profile and ranks them by fit. Phase 1 (Supabase
schema, Google OAuth, dashboard, manual paste-in scorer) is complete and in this repo.

Stack: TanStack Start + React + TypeScript + Supabase. Server logic runs as
`createServerFn` handlers in `*.server.ts` / `*.functions.ts` files, **not** Supabase
Edge Functions. Follow the existing pattern — do not introduce Edge Functions.

Read `internship-radar-prd.md` before starting. Where this prompt contradicts the PRD,
**this prompt wins** — it reflects an inbox audit the PRD was written before.

## What the inbox audit found (read this before writing any parser)

The PRD assumes six platforms send job alerts. **Only one actually does.**

| Platform | Alert sender | Status | Volume |
|---|---|---|---|
| Internshala | `student@internshala.com` | ✅ **Live** | ~2/day |
| LinkedIn | `linkedin@em.linkedin.com` | ⚠️ Marketing only, no job alerts configured | ~2 / 90d |
| Unstop | `noreply@emails.unstop.com` | ⚠️ Application *reminders* only, not new listings | ~14 / 90d |
| Wellfound | `team@hi.wellfound.com` | ⚠️ Application *confirmations* only | ~7 / 90d |
| Naukri | `info@naukri.com`, `recommendationnc@naukri.com` | ❌ Account created 2026-07-23, no alerts yet | 0 alerts |
| Cuvette | — | ❌ Zero emails in inbox, ever | 0 |

**Consequences you must build around:**

1. **Build one real parser, not six.** Internshala is the only ingestion source.
   Do not write speculative LinkedIn/Naukri/Cuvette parsers against email templates
   nobody has seen. Stub them behind a registry (below) and leave them unimplemented.

2. **Sender matching must be exact-address, never domain-wildcard.**
   `from:linkedin.com` returns ~201 emails per 90 days, of which ~2 are job-related.
   A domain-level filter floods the DB with connection invites. Likewise Internshala
   has four distinct senders and only one is alerts:
   - `student@internshala.com` → ✅ job/internship alerts — **ingest**
   - `student@mail.internshala.com` → ❌ PPO/engagement promos — **ignore**
   - `trainings@mail.internshala.com` → ❌ course marketing — **ignore**
   - `jos@mail.internshala.com` → ❌ course marketing — **ignore**

   Note `internshala.com` vs `mail.internshala.com` are different subdomains carrying
   different content. Match the full address string.

3. **Unstop and Wellfound emails are the wrong direction.** They fire *after* Tanay
   applies ("Application to WhatBytes successfully submitted", "Registration pending
   reminder"). Ingesting them creates rows for listings already acted on. They are
   however a clean signal for **§3.5 status tracking** — see Task 5, which is optional.

4. **Internshala alerts are digests, not single listings.** Subjects like
   "Hiring now: new opportunities at UPES and others" imply multiple listings per email.
   The parser must return `Listing[]`, not `Listing`.

---

## Tasks

Work through these in order. Commit after each. Do not batch them into one commit.

### Task 1 — Gmail OAuth (read-only, least privilege)

- Add `https://www.googleapis.com/auth/gmail.readonly` to the existing Google OAuth flow.
  Reuse the Phase 1 Supabase Google provider — do not create a second auth system.
- Store the refresh token **server-side only**, in a Supabase table with RLS enabled,
  or in server env. It must never appear in the client bundle. Phase 1 already keeps
  `LOVABLE_API_KEY` server-side via `process.env` inside `.server.ts` — match that pattern.
- Add a `/settings` route showing connection status and a disconnect action.
- **Verify before moving on:** run the production build and grep the client bundle for
  the refresh token and for `gmail`. Zero hits required. Report what you grepped.

### Task 2 — Poll job with a sender registry

Create a server function `pollGmail` that:

- Reads from a single source of truth, `src/lib/ingestion/sources.ts`:

  ```ts
  export type ParsedListing = {
    title: string;
    company: string;
    stipendText: string | null;
    applyUrl: string;
    receivedAt: string;
  };

  export type AlertSource = {
    platform: string;            // -> listings.source_platform
    senders: string[];           // exact addresses, never domains
    enabled: boolean;
    parse: (html: string, plaintext: string, receivedAt: string) => ParsedListing[];
  };
  ```

- Registers exactly one enabled source (Internshala) plus disabled stubs for the
  other five, each carrying its observed sender address and a comment explaining
  why it is off. Turning a platform on later must be a one-line `enabled` flip
  plus a `parse` implementation — no other file should need touching.

- Builds its Gmail query from `senders` of enabled sources only, e.g.
  `from:student@internshala.com newer_than:2d`.

- Tracks a watermark (last processed message ID or internalDate) in Supabase so
  re-runs do not reprocess. Do not rely on Gmail's unread flag — the inbox is
  full of unread mail and Tanay reading an email must not change ingestion behaviour.

- Runs every 30 minutes. At ~2 alerts/day this is generous; do not poll more often.

### Task 3 — Internshala parser

- Write `src/lib/ingestion/parsers/internshala.ts` implementing `parse`.
- Extract `title`, `company`, `stipendText`, `applyUrl` per listing block.
- Internshala wraps links in click-tracking redirects. **Unwrap to the canonical
  `internshala.com/internship/detail/...` URL before storing** — the tracking URL
  contains per-email tokens, so storing it raw defeats the `apply_url` dedupe index
  and the same listing will insert repeatedly.
- Save 3–5 real alert emails as HTML fixtures under `src/lib/ingestion/__fixtures__/`
  and write tests asserting exact extracted values. This parser will break when
  Internshala changes its template; fixtures are how you find out fast.
- On a block the parser cannot read: skip it, log the reason, keep processing the
  rest of the email. One malformed listing must never abort the batch.

### Task 4 — Wire into scoring + fix the dedupe path

- Feed each parsed listing into the existing scoring function from Phase 1.
  Reuse it; do not fork a second scoring path.
- **Fix this known bug:** `scoreListing` in `scoring.functions.ts` (~line 88) uses a
  plain `.insert()`. The partial unique index on `(user_id, apply_url)` will now be
  hit constantly by re-sent digests. Change to an upsert with
  `onConflict: 'user_id,apply_url'` and `ignoreDuplicates: true`, and surface a clean
  "already tracked" result instead of a raw Postgres error in a toast.
- **Score versioning.** Scores are stored, not recomputed, so today any prompt change
  silently leaves old rows scored under an old rubric while the dashboard sorts them
  together. Add a `score_prompt_version` column, write the current version on every
  score, and show a subtle indicator on rows scored under a stale version.
  Do not silently rescore.
- Skip the LLM call entirely when a listing already exists — no wasted tokens on dupes.

### Task 5 — Auto-status from application confirmations (optional, do last)

Only if Tasks 1–4 are green. Wellfound (`team@hi.wellfound.com`, subject
`Application to X successfully submitted`) and Unstop confirmations prove an
application was sent. Match them to existing rows by company + title and flip status
to `Applied`. If no confident match, do nothing — never create a listing row from
these, and never guess.

---

## Constraints (non-negotiable)

- **Zero network calls to job-platform domains.** Everything comes from the Gmail API.
  No scraping, no fetching listing pages to enrich data. PRD §8 makes this
  code-reviewable — keep it true.
- **No apply/submit action anywhere.** External links only.
- Read-only Gmail scope. Never request write, modify, or send.
- No secrets in the client bundle. Re-verify at the end, not just in Task 1.

## Definition of done

- 30-minute poll ingests Internshala alerts, scored, onto the dashboard unattended.
- Re-running the poll on already-seen emails inserts zero rows and makes zero LLM calls.
- Parser tests pass against real fixtures.
- Production bundle grep for Gmail token / refresh token / LLM key returns nothing.
- The five disabled sources are one `enabled: true` + one `parse` away from working.

## Report back

When done, state plainly: what you built, what you skipped, what you are unsure about,
and any place you guessed at an email structure rather than verifying against a fixture.
Do not report success on anything you did not actually run.
