# Parser fixtures — redacted

These are real Internshala digest emails captured from a live inbox, kept
verbatim so the regex parsers are pinned against the actual template rather
than against an idealised version of it.

**They are redacted, and new ones must be redacted before commit.**

## What gets redacted

Internshala digests embed a per-recipient pair in every listing link and in the
unsubscribe link:

```
https://internshala.com/appcast/job/<slug>/<subscriberId>/<token>
https://internshala.com/subscribe/unsubscribe_link/<subscriberId>/<token>/digest/
```

That pair identifies the mailbox the digest was sent to, and the unsubscribe
form is actionable by anyone holding it. It is replaced consistently across all
fixtures with structurally identical fakes — same length, same character class,
so the parser exercises the same shape of input:

| Real | Redacted |
| --- | --- |
| subscriber ID (8 digits) | `99999999` |
| digest token (11 chars) | `redacted00_` |

Substituting fakes costs the tests nothing. `internshala.test.ts` asserts on the
parser's **output** — the canonical URL with the token already stripped — plus
negative assertions that the redacted values do not survive canonicalization.
Both hold against fakes exactly as they held against the real values.

## What is deliberately not redacted

The recipient's first name appears in each digest's hidden preheader text
("Tanay, check out jobs…"). That is the repo owner's own name, already present
in the scoring prompt and in every git commit, so removing it here would buy
nothing. It is not a per-recipient credential.

## Adding a fixture

1. Export the raw HTML body and write a sibling `<name>.meta.json` with
   `{ id, sender, subject, date }`.
2. Replace the subscriber ID and token with the fake values in the table above.
   Search the whole file — they appear in listing links *and* in the
   unsubscribe link near the footer.
3. Grep the file for anything else recipient-specific before committing.
4. Register the fixture name in the `every fixture` block of
   `../parsers/internshala.test.ts`.
