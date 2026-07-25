// Application-confirmation matching (Task 5).
//
// Wellfound and Unstop email AFTER an application is submitted. That makes them
// useless as listing sources — the listing already exists and has been acted on
// — but a clean signal that status should become "Applied".
//
// Rules, deliberately conservative:
//   - never create a listing row from these emails
//   - never guess: an ambiguous match changes nothing
//
// Matching is subject-line only. Every pattern below was written against real
// subjects observed in the connected inbox, including the near-misses that must
// NOT match (incomplete-application nudges, rejections, marketing).

export const WELLFOUND_SENDER = "team@hi.wellfound.com";
export const UNSTOP_SENDER = "noreply@emails.unstop.com";

export const STATUS_SIGNAL_SENDERS: readonly string[] = [WELLFOUND_SENDER, UNSTOP_SENDER];

export interface ApplicationSignal {
  company: string;
  /** Unstop names the role in the subject; Wellfound does not. */
  title: string | null;
}

/** "Application to <Company> successfully submitted" */
const WELLFOUND_CONFIRMATION = /^Application to (.+?) successfully submitted$/i;

/** "Your Application for <Title> at <Company> successfully submitted" */
const UNSTOP_CONFIRMATION = /^Your Application for (.+?) at (.+?) successfully submitted$/i;

function bareAddress(sender: string): string {
  return (sender.match(/<([^>]+)>/)?.[1] ?? sender).trim().toLowerCase();
}

/**
 * Returns the application signal carried by a subject line, or null when the
 * email is not a confirmation. Null is the safe default: reminders like
 * "Registration pending reminder | ..." and "Your application window is closing
 * soon — ..." prove an application was NOT completed.
 */
export function parseApplicationConfirmation(
  sender: string,
  subject: string,
): ApplicationSignal | null {
  const address = bareAddress(sender);
  const trimmed = subject.trim();

  if (address === WELLFOUND_SENDER) {
    const match = trimmed.match(WELLFOUND_CONFIRMATION);
    return match ? { company: match[1].trim(), title: null } : null;
  }

  if (address === UNSTOP_SENDER) {
    const match = trimmed.match(UNSTOP_CONFIRMATION);
    return match ? { company: match[2].trim(), title: match[1].trim() } : null;
  }

  return null;
}

export function buildStatusGmailQuery(newerThanDays: number): string {
  const clauses = STATUS_SIGNAL_SENDERS.map((sender) => `from:${sender}`).join(" ");
  return `{${clauses}} newer_than:${newerThanDays}d`;
}

export interface MatchableListing {
  id: string;
  title: string;
  company: string | null;
  status: string;
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Finds the one listing a confirmation refers to, or null.
 *
 * Returns null whenever the answer is not unambiguous — several open listings at
 * the same company with no title to separate them is a guess, not a match.
 */
export function matchListing(
  listings: readonly MatchableListing[],
  signal: ApplicationSignal,
): MatchableListing | null {
  const company = normalise(signal.company);

  const candidates = listings.filter(
    (listing) =>
      listing.status !== "Applied" && listing.company && normalise(listing.company) === company,
  );

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  if (!signal.title) return null; // ambiguous, and nothing to disambiguate with

  const title = normalise(signal.title);
  const byTitle = candidates.filter((listing) => normalise(listing.title) === title);
  return byTitle.length === 1 ? byTitle[0] : null;
}
