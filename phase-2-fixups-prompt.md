# Phase 2 Fix-Up Prompt — Internship Radar

> Paste into Claude Code at the repo root, on top of commit `f3de957`.
> Everything below was verified against the actual working tree, not inferred.

---

## Context

Phase 2 Gmail ingestion is committed (`7138939..f3de957`) but **has never been
executed** — no live poll, no OAuth exchange, no migration applied, no LLM call.
The 50 passing tests cover pure functions only. Treat every network and DB path as
unproven. Do not describe anything in this round as verified unless you ran it.

Five changes below. Task A is a design change and is the reason for this round.
Tasks B–E are defects found by review.

---

## Task A — Replace fabricated digest scores with two-stage triage

### The problem

`src/lib/ingestion/ingest.server.ts` calls `synthesiseJdText()`, which builds:

```
"<title> at <company>. Stipend/salary: <x>. Source: <platform> alert email digest
 (title and company only — no job description body was available). Listing URL: <url>"
```

That string contains **zero skills**. The rubric in `scoring-core.server.ts` weights
required-skill overlap at 50% and nice-to-have overlap at 10%. So 60% of every
ingested score is the model inferring skills from a job title — which is exactly the
"generic AI/ML keyword overlap" inflation PRD §3.3 forbids. A title like
"AI Developer Internship" will score high against a profile that explicitly cannot
claim ML depth.

Worse, both paths currently stamp the same `SCORE_PROMPT_VERSION`, so
`isScoreStale()` cannot tell a title-only score from a JD-backed one. A 72 derived
from a full JD and a 72 derived from a job title sort identically in
`dashboard.tsx:74`. That defeats the dashboard's only job.

### The design

**A numeric 0–100 score requires a job description. No JD, no number.**

Digest-ingested listings get a coarse triage label instead, and are promoted to a
real score when a JD is supplied.

| Path | Input | Output |
|---|---|---|
| Gmail digest ingest | title + company + stipend | `triage_label`, `match_score` stays NULL |
| Manual paste-in | full JD | `match_score` + `match_rationale` + `score_prompt_version` |
| Promotion (new) | JD pasted onto an existing triage row | same as paste-in; triage label retained for history |

### A1 — Migration

New migration `20260725140000_triage.sql`:

```sql
CREATE TYPE public.triage_label AS ENUM ('Likely', 'Unlikely', 'Unknown');

ALTER TABLE public.listings
  ADD COLUMN triage_label public.triage_label,
  ADD COLUMN triage_rationale TEXT,
  ADD COLUMN triage_prompt_version TEXT;
```

Comment the columns the way `20260725110000` does — explain that `match_score` NULL
plus a non-NULL `triage_label` means "seen, not yet scorable", which is a different
state from Phase 1's NULL/NULL "unscored". Add an index on
`(user_id, triage_label)`.

Do **not** backfill or rescore existing rows.

### A2 — Triage function

New `src/lib/triage-core.server.ts`, sibling to `scoring-core.server.ts`:

- Own prompt, own `TRIAGE_PROMPT_VERSION` in a client-safe `triage-version.ts`
  (mirror the `score-version.ts` split — the dashboard must not import server code).
- Input: title, company, stipend text, platform.
- Output: `{ label: 'Likely' | 'Unlikely' | 'Unknown', rationale: string }`.
- The prompt must state plainly that only a job title and company are available, that
  no skill list exists, and that `Unknown` is the correct answer whenever the title is
  ambiguous. Instruct it to prefer `Unknown` over guessing. `Unlikely` is appropriate
  for clear domain mismatches from the PRD §3.3 exclusion list (data analyst /
  data science, ML-depth roles, hardware/embedded-only).
- `temperature: 0`, same gateway as scoring.

Reuse the fixed profile text from `SCORING_PROMPT` — extract the shared profile block
into one exported constant so the two prompts cannot drift apart.

### A3 — Rewire ingestion

In `ingest.server.ts`:

- Delete `synthesiseJdText`. Do not write a fabricated JD into `jd_text` — leave it
  NULL so the "needs a JD" state is queryable.
- Call the triage function, write `triage_label`, `triage_rationale`,
  `triage_prompt_version`. Leave `match_score`, `match_rationale`,
  `score_prompt_version` NULL.
- Keep the existing dedupe-before-LLM ordering.

### A4 — Promotion path

- Add a server fn `addJdToListing({ id, jdText })` that scores an existing row via
  `scoreJobDescription` and writes `match_score`, `match_rationale`, `jd_text`,
  `score_prompt_version`. Keep `triage_label` — do not clear it; it's useful to see
  later whether triage agreed with the real score.
- On the dashboard, rows with a NULL `match_score` get an **Add JD** action that opens
  a paste box (reuse the `new.tsx` textarea component rather than duplicating it) and
  calls the above.

### A5 — Dashboard

`src/routes/_authenticated/dashboard.tsx` — three concrete bugs this introduces if
you don't handle them:

1. **Line 70:** `if ((l.match_score ?? 0) < minScore) return false;` — a NULL score
   coerces to 0, so any score threshold above 0 silently hides every triage row.
   Triage rows must be exempt from the score filter, not swept under it.
2. **Line 74:** `(b.match_score ?? -1) - (a.match_score ?? -1)` sinks all triage rows
   to the bottom in score order. Intended, but they must not look like 0% matches.
3. **Line 104:** the "N strong matches" counter uses `match_score >= 65`. Leave it —
   triage rows correctly don't count. Add a separate "M awaiting JD" count next to it.

Render scored and triage rows as visually distinct states:

- Scored row: existing `ScoreBadge` (`dashboard.tsx:299`), unchanged.
- Triage row: a label chip (`Likely` / `Unlikely` / `Unknown`) that is clearly **not**
  a percentage. Do not reuse `bg-score-strong` / `bg-score-weak` — a reader must never
  mistake a triage chip for a score. New tokens.

Add a filter for `all / scored / awaiting JD`. Default sort behaviour stays as-is.

---

## Task B — Canonicalize `apply_url` on the manual paste-in path

`src/lib/scoring.functions.ts:23` currently does:

```ts
const applyUrl = data.apply_url?.trim() || null;
```

Trim only. So a listing ingested from a digest (canonical:
`https://internshala.com/internship/detail/<slug>`) and the same listing pasted in by
hand with tracking params produce different `apply_url` values, and both insert.
Dedupe holds within each path and breaks between them — which is the one case a
single user will actually hit, because he'll paste in a listing he saw in the digest.

- Export `canonicalizeApplyUrl` from the parser module (or lift it to
  `src/lib/ingestion/canonical-url.ts` if that avoids importing a parser from the
  scoring path — prefer this).
- Route both paths through it.
- Make it a no-op passthrough for non-Internshala hosts: strip nothing it doesn't
  recognise, but do strip obvious tracking params (`utm_*`, `gclid`, `fbclid`) on any
  host. Trailing-slash and case normalisation on host too.
- Unit tests: same listing in digest form and in browser-address-bar form must
  canonicalize identically. That test is the point of the task.

**Backfill decision:** existing rows keep un-canonicalized URLs. The table is
near-empty, so write a one-off migration that canonicalizes existing Internshala
`apply_url` values, and make it idempotent. If two existing rows collide after
canonicalization, keep the one with the lower `created_at` and delete the other —
but only if `status = 'New'` on the row being deleted. Never delete a row the user has
marked Reviewed/Applied/Skipped; log those for manual resolution instead.

---

## Task C — Redact the fixtures

`src/lib/ingestion/__fixtures__/internshala-jobs-digest-2026-07-20.html` contains 11
real `appcast/job/<slug>/<subscriberId>/<token>` URLs carrying a per-recipient
subscriber ID. The three internship-digest fixtures contain none.

The stated reason for keeping them — that redacting would defeat the canonicalization
tests — is wrong. `internshala.test.ts:36` asserts the **output**,
`https://internshala.com/appcast/job/<slug>`, with the token already stripped. The
fixture's token value appears in no assertion. Replacing it with a fake changes nothing
about what the test proves.

- Replace the real subscriber ID and token with obviously-fake, structurally identical
  values (same length and character class) consistently across the file.
- Confirm the 16 parser tests still pass, unchanged.
- Add a short note in the fixtures directory explaining that fixtures are redacted and
  that new ones must be redacted before commit.

The repo has no remote yet. Do this before it gets one.

---

## Task D — Stop preferring the model's title over the parsed one

`ingest.server.ts` writes `scored.titleGuess || listing.title`. The parsed title came
out of real digest HTML; the guess is model inference. Where a parsed value exists it
wins. Apply the same to company. (`scoring-core.server.ts:99-100` already prefers
`request.title` internally — the ingest call site then overrides that, so this is
mostly about not letting a future edit reintroduce it. Make the precedence explicit
and comment why.)

---

## Task E — Make the unrun state visible

Add a short `## Status` block at the top of `docs/gmail-ingestion.md` listing exactly
what has and has not been executed: migrations applied (none), OAuth exchange
(never run), poll (never run), pg_cron schedule (never installed). Update it as
things actually run. This is the difference between "written" and "working" and it
should not live only in a chat message.

---

## Constraints (unchanged, still non-negotiable)

- Zero network calls to job-platform domains. Triage does not get to fetch the listing
  page to "just check" the JD.
- Read-only Gmail scope.
- No secrets in the client bundle. Re-run the bundle sweep after these changes —
  `triage-core.server.ts` is new server-only surface and the client must not import it.

## Definition of done

- No listing carries a numeric `match_score` unless a real JD produced it.
- A triage row is visually impossible to mistake for a scored row.
- Score threshold filter does not hide triage rows.
- Same listing via digest and via paste-in dedupes to one row, proven by test.
- Jobs-digest fixture contains no real subscriber ID; 16 parser tests still pass.
- `tsc --noEmit` clean, `vite build` clean, full suite green.

## Report back

State what you ran versus what you only wrote. If a path is still unexecuted, say so
in the first paragraph, not the last. Flag anything in this prompt you think is wrong —
the last round's pushback on the partial index and the `gmail` grep was correct and
worth more than compliance.
