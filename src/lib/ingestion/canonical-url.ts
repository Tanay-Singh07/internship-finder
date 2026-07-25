// Apply-URL canonicalization, shared by BOTH paths that can create a listing.
//
// PURE: no network, no DOM, no server-only imports. It is imported by the
// scoring server fn as well as by the digest parser, which is why it lives here
// rather than inside a parser module — the scoring path must not depend on a
// platform parser to normalise a URL.
//
// Why this matters more than it looks: `apply_url` is the dedupe key. A listing
// that arrives in a digest and the same listing pasted in by hand after
// clicking through must produce byte-identical strings, or the unique index on
// (user_id, apply_url) never fires and the user gets two rows for one job. That
// is the single most likely duplicate in practice, because pasting in something
// already seen in the inbox is exactly what a user does.

/** Stripped on every host: pure attribution, never part of listing identity. */
const TRACKING_PARAMS = new Set(["gclid", "fbclid", "msclkid", "mc_cid", "mc_eid"]);

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_PARAMS.has(lower);
}

const INTERNSHALA_HOSTS = new Set(["internshala.com", "www.internshala.com"]);

/** The two Internshala listing shapes. Everything after the slug is per-recipient. */
const INTERNSHALA_LISTING_KINDS = new Set(["internship/detail", "appcast/job"]);

/** Matches a URL that already states its scheme, so we do not prepend one. */
const HAS_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

/** Canonical Internshala listing URL, used to recognise our own output. */
const INTERNSHALA_LISTING_RE =
  /^https:\/\/internshala\.com\/(internship\/detail|appcast\/job)\/[^/]+$/;

function parseLoosely(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // A URL pasted out of an address bar sometimes loses its scheme
  // ("internshala.com/internship/detail/x"). Assuming https lets it dedupe
  // against the digest form instead of being stored as a distinct string.
  const candidate = HAS_SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const url = new URL(candidate);
    // Anything that is not http(s) is unusable as an apply link AND unsafe to
    // render as an href later (javascript:, data:). Reject rather than clean.
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Normalises any listing URL to a stable dedupe key.
 *
 * Conservative by design on hosts it does not recognise: it strips known
 * tracking params, lowercases the host (the URL parser does this) and drops a
 * trailing slash, but touches nothing else — `www.` is left alone because
 * www.example.com and example.com can be different servers, and non-tracking
 * query params are left alone because they routinely carry the job id.
 *
 * Returns null when `raw` is empty or is not a usable http(s) URL.
 */
export function canonicalizeApplyUrl(raw: string): string | null {
  const url = parseLoosely(raw);
  if (!url) return null;

  // Internshala listings collapse to their three identifying path segments.
  // The query string (internship digests) and the trailing
  // /<subscriberId>/<token> pair (jobs digests) are both per-recipient.
  if (INTERNSHALA_HOSTS.has(url.hostname)) {
    const [first, second, slug] = url.pathname.split("/").filter(Boolean);
    const kind = `${first}/${second}`;
    if (slug && INTERNSHALA_LISTING_KINDS.has(kind)) {
      return `https://internshala.com/${kind}/${slug}`;
    }
  }

  for (const name of [...url.searchParams.keys()]) {
    if (isTrackingParam(name)) url.searchParams.delete(name);
  }

  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  const query = url.searchParams.toString();

  return `${url.protocol}//${url.host}${path}${query ? `?${query}` : ""}${url.hash}`;
}

/**
 * Resolves an anchor href from a digest email to a canonical listing URL.
 *
 * Returns null for anything that is not a listing (course promos, unsubscribe,
 * social icons, "view more jobs"), which is how non-listing anchors get skipped
 * by the parser.
 */
export function canonicalizeDigestHref(rawHref: string): string | null {
  let target = rawHref;

  // Unwrap the click tracker: .../CL0/<percent-encoded target>/1/<ids>/<hash>
  if (target.includes("et.internshala.com/CL0/")) {
    const match = target.match(/\/CL0\/(.+?)\/1\//);
    if (!match) return null;
    try {
      target = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }

  const canonical = canonicalizeApplyUrl(target);
  if (!canonical) return null;

  // Only the two listing shapes count. trainings.internshala.com is course
  // marketing, /subscribe/unsubscribe_link is the footer opt-out, and neither
  // is a job.
  return INTERNSHALA_LISTING_RE.test(canonical) ? canonical : null;
}
