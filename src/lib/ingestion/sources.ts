import { parseInternshalaDigest } from "./parsers/internshala";

/**
 * A single listing extracted from one alert email.
 * `applyUrl` must already be canonical — see canonicalizeDigestHref in
 * ./canonical-url, which is the same normaliser the paste-in path uses.
 */
export interface ParsedListing {
  title: string;
  company: string;
  stipendText: string | null;
  applyUrl: string;
  receivedAt: string;
}

export interface AlertSource {
  /** Written to listings.source_platform. */
  platform: string;
  /**
   * EXACT sender addresses. Never a bare domain.
   *
   * Domain-level matching floods the database: `from:linkedin.com` returns ~201
   * emails per 90 days of which ~2 are job-related, and internshala.com vs
   * mail.internshala.com are different subdomains carrying different content.
   */
  senders: string[];
  enabled: boolean;
  parse: (html: string, plaintext: string, receivedAt: string) => ParsedListing[];
}

/** Thrown if a disabled source is ever handed an email. Should be unreachable. */
function notImplemented(platform: string): AlertSource["parse"] {
  return () => {
    throw new Error(
      `No parser implemented for ${platform}. Set enabled: true and implement parse() together.`,
    );
  };
}

/**
 * The single source of truth for what gets ingested.
 *
 * Turning a platform on is a one-line `enabled` flip plus a `parse`
 * implementation. Nothing outside this file and the parser directory changes.
 *
 * Status below reflects a real audit of the connected inbox performed
 * 2026-07-25. Five of the six platforms send no usable job alerts today.
 */
export const ALERT_SOURCES: readonly AlertSource[] = [
  {
    platform: "internshala",
    // Internshala sends from four addresses; only this one carries listings.
    //   student@internshala.com        -> job/internship alerts   (INGEST)
    //   student@mail.internshala.com   -> PPO/engagement promos   (ignore)
    //   trainings@mail.internshala.com -> course marketing        (ignore)
    //   jos@mail.internshala.com       -> course marketing        (ignore)
    // Note the different subdomain: internshala.com != mail.internshala.com.
    senders: ["student@internshala.com"],
    enabled: true,
    parse: parseInternshalaDigest,
  },
  {
    platform: "linkedin",
    senders: ["linkedin@em.linkedin.com"],
    // OFF: this address sends marketing only — no job alerts are configured on
    // the account. A domain-level filter would pull in ~201 connection invites
    // per 90 days for ~2 job-related emails. Configure LinkedIn job alerts
    // first, capture a real alert, then write the parser.
    enabled: false,
    parse: notImplemented("linkedin"),
  },
  {
    platform: "unstop",
    senders: ["noreply@emails.unstop.com"],
    // OFF: these are application *reminders*, not new listings — they fire after
    // an application exists, so ingesting them creates rows for listings already
    // acted on. Useful for status tracking instead (see status-matching).
    enabled: false,
    parse: notImplemented("unstop"),
  },
  {
    platform: "wellfound",
    senders: ["team@hi.wellfound.com"],
    // OFF: application *confirmations* ("Application to X successfully
    // submitted"), i.e. the wrong direction. Used for status tracking instead.
    enabled: false,
    parse: notImplemented("wellfound"),
  },
  {
    platform: "naukri",
    senders: ["info@naukri.com", "recommendationnc@naukri.com"],
    // OFF: account created 2026-07-23; zero alert emails received so far. There
    // is no real template to write a parser against yet.
    enabled: false,
    parse: notImplemented("naukri"),
  },
  {
    platform: "cuvette",
    // No address observed — zero Cuvette emails have ever reached this inbox.
    senders: [],
    enabled: false,
    parse: notImplemented("cuvette"),
  },
];

export function enabledSources(): AlertSource[] {
  return ALERT_SOURCES.filter((source) => source.enabled && source.senders.length > 0);
}

/**
 * Builds the Gmail query from enabled senders only, e.g.
 *   from:student@internshala.com newer_than:2d
 */
export function buildGmailQuery(newerThanDays: number): string {
  const senders = enabledSources().flatMap((source) => source.senders);
  if (senders.length === 0) return "";

  const fromClause =
    senders.length === 1 ? `from:${senders[0]}` : `{${senders.map((s) => `from:${s}`).join(" ")}}`;

  return `${fromClause} newer_than:${newerThanDays}d`;
}

export function sourceForSender(sender: string): AlertSource | undefined {
  // Gmail returns "Name <addr@host>"; compare on the bare address, case-insensitively.
  const address = (sender.match(/<([^>]+)>/)?.[1] ?? sender).trim().toLowerCase();
  return enabledSources().find((source) =>
    source.senders.some((candidate) => candidate.toLowerCase() === address),
  );
}
