import { canonicalizeDigestHref } from "../canonical-url";
import type { ParsedListing } from "../sources";

// Parser for Internshala's student digest emails (student@internshala.com).
//
// These emails are DIGESTS: one email carries 10-15 listings, so this returns an
// array. Two digest variants exist and share identical block markup, differing
// only in the link shape:
//
//   internships -> https://internshala.com/internship/detail/<slug>?utm_source=...
//   jobs        -> https://internshala.com/appcast/job/<slug>/<subscriberId>/<token>
//
// Both arrive wrapped in an et.internshala.com click-tracking redirect.
//
// This parser is pure: no network, no DOM. It is regex-based because the emails
// are machine-generated from a fixed template, and because pulling in a DOM
// implementation for a Cloudflare Workers target is not worth it. That makes it
// brittle by nature — which is exactly why it is pinned by fixture tests against
// real captured emails. When Internshala changes the template, those tests fail.

/** Anchor wrapping a whole listing card. Non-greedy: cards never nest anchors. */
const ANCHOR_RE = /<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

/** The listing title is the only 18px #008BDC heading inside a card. */
const TITLE_RE = /<h5[^>]*font-size:18px[^>]*>([\s\S]*?)<\/h5>/i;

/** Company sits in the row below the title, in a #666666 span. */
const COMPANY_RE = /<span[^>]*color:#666666[^>]*>([\s\S]*?)<\/span>/i;

/** Stipend/salary is the span immediately following the money icon. */
const STIPEND_RE = /money\.png[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/i;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&zwnj;": "",
};

function decodeEntities(value: string): string {
  return value
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|zwnj);/gi, (match) => ENTITIES[match.toLowerCase()] ?? match)
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
}

/** Strip any stray markup, decode entities, collapse the template's whitespace. */
function cleanText(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses every listing out of one Internshala digest email.
 *
 * A block that cannot be read is skipped with a logged reason; it never aborts
 * the batch, because one template change in one card must not cost the other
 * fourteen listings.
 */
export function parseInternshalaDigest(
  html: string,
  _plaintext: string,
  receivedAt: string,
): ParsedListing[] {
  if (!html) return [];

  const listings: ParsedListing[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(ANCHOR_RE)) {
    const [, href, inner] = match;

    const applyUrl = canonicalizeDigestHref(href);
    if (!applyUrl) continue; // not a listing anchor — expected, not an error

    if (seen.has(applyUrl)) continue;

    const title = cleanText(inner.match(TITLE_RE)?.[1] ?? "");
    const company = cleanText(inner.match(COMPANY_RE)?.[1] ?? "");

    if (!title || !company) {
      console.warn(
        `[internshala] skipping unreadable listing block (${applyUrl}): ` +
          `${!title ? "no title" : ""}${!title && !company ? " and " : ""}${!company ? "no company" : ""}`,
      );
      continue;
    }

    const stipendText = cleanText(inner.match(STIPEND_RE)?.[1] ?? "") || null;

    seen.add(applyUrl);
    listings.push({ title, company, stipendText, applyUrl, receivedAt });
  }

  return listings;
}
