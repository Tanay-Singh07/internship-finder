import { describe, expect, it } from "vitest";
import { canonicalizeApplyUrl, canonicalizeDigestHref } from "./canonical-url";

// The digest link and the browser address-bar link for ONE Internshala listing.
// These are the two shapes a single user actually produces: the first arrives in
// an alert email, the second gets pasted in by hand after clicking through.
const DIGEST_HREF =
  "https://et.internshala.com/CL0/https:%2F%2Finternshala.com%2Finternship%2Fdetail%2Fbackend-development-internship-at-acme1234%3Futm_source=student_digest%26utm_medium=email/1/010101/abcdef";
const ADDRESS_BAR =
  "https://internshala.com/internship/detail/backend-development-internship-at-acme1234?utm_source=student_digest&utm_medium=email&referral=x";
const CANONICAL =
  "https://internshala.com/internship/detail/backend-development-internship-at-acme1234";

describe("digest form and paste-in form converge — the point of this module", () => {
  it("canonicalizes an internship listing identically from either path", () => {
    expect(canonicalizeDigestHref(DIGEST_HREF)).toBe(CANONICAL);
    expect(canonicalizeApplyUrl(ADDRESS_BAR)).toBe(CANONICAL);
    expect(canonicalizeDigestHref(DIGEST_HREF)).toBe(canonicalizeApplyUrl(ADDRESS_BAR));
  });

  it("canonicalizes a job listing identically from either path", () => {
    // The jobs digest carries /<subscriberId>/<token> in the path; the browser
    // URL carries neither. Same listing, so same row.
    const digest =
      "https://et.internshala.com/CL0/https:%2F%2Finternshala.com%2Fappcast%2Fjob%2Fremote-backend-job-at-acme999%2F99999999%2Fredacted00_/1/010101/abcdef";
    const pasted = "https://www.internshala.com/appcast/job/remote-backend-job-at-acme999";

    expect(canonicalizeDigestHref(digest)).toBe(
      "https://internshala.com/appcast/job/remote-backend-job-at-acme999",
    );
    expect(canonicalizeApplyUrl(pasted)).toBe(canonicalizeDigestHref(digest));
  });

  it("converges even when the user pastes the URL with no scheme and a trailing slash", () => {
    expect(
      canonicalizeApplyUrl(
        "www.Internshala.com/internship/detail/backend-development-internship-at-acme1234/",
      ),
    ).toBe(CANONICAL);
  });
});

describe("canonicalizeApplyUrl — Internshala", () => {
  it("normalises www to the apex host", () => {
    expect(canonicalizeApplyUrl("https://www.internshala.com/internship/detail/x123")).toBe(
      "https://internshala.com/internship/detail/x123",
    );
  });

  it("drops per-recipient path segments after the slug", () => {
    expect(
      canonicalizeApplyUrl("https://internshala.com/appcast/job/x123/99999999/redacted00_"),
    ).toBe("https://internshala.com/appcast/job/x123");
  });

  it("upgrades http to https so the two schemes do not split a listing", () => {
    expect(canonicalizeApplyUrl("http://internshala.com/internship/detail/x123")).toBe(
      "https://internshala.com/internship/detail/x123",
    );
  });

  it("leaves non-listing Internshala URLs on the generic path", () => {
    // Not a listing shape, so no slug reduction — only generic cleanup.
    expect(canonicalizeApplyUrl("https://internshala.com/student/dashboard?utm_source=x")).toBe(
      "https://internshala.com/student/dashboard",
    );
  });
});

describe("canonicalizeApplyUrl — any host", () => {
  it("strips utm_*, gclid and fbclid but keeps meaningful params", () => {
    expect(
      canonicalizeApplyUrl(
        "https://boards.greenhouse.io/acme/jobs/42?gh_jid=99&utm_source=x&gclid=y&fbclid=z",
      ),
    ).toBe("https://boards.greenhouse.io/acme/jobs/42?gh_jid=99");
  });

  it("strips a query string that was nothing but tracking", () => {
    expect(canonicalizeApplyUrl("https://example.com/jobs/1?utm_campaign=a&UTM_Source=b")).toBe(
      "https://example.com/jobs/1",
    );
  });

  it("lowercases the host and drops a trailing slash", () => {
    expect(canonicalizeApplyUrl("https://Example.COM/Jobs/1/")).toBe("https://example.com/Jobs/1");
  });

  it("does not strip www from hosts it does not recognise", () => {
    // www.example.com and example.com can be genuinely different servers.
    expect(canonicalizeApplyUrl("https://www.example.com/jobs/1")).toBe(
      "https://www.example.com/jobs/1",
    );
  });

  it("preserves the path case and the fragment", () => {
    expect(canonicalizeApplyUrl("https://example.com/Jobs/AbC#apply")).toBe(
      "https://example.com/Jobs/AbC#apply",
    );
  });

  it("is idempotent", () => {
    const inputs = [
      ADDRESS_BAR,
      "https://Example.COM/Jobs/1/",
      "https://internshala.com/appcast/job/x/1/t",
    ];
    for (const input of inputs) {
      const once = canonicalizeApplyUrl(input);
      expect(canonicalizeApplyUrl(once!)).toBe(once);
    }
  });

  it("returns null for input that is not a usable http(s) URL", () => {
    expect(canonicalizeApplyUrl("")).toBeNull();
    expect(canonicalizeApplyUrl("   ")).toBeNull();
    expect(canonicalizeApplyUrl("mailto:jobs@acme.com")).toBeNull();
    // A javascript: URL would otherwise be stored and later rendered as an href.
    expect(canonicalizeApplyUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("canonicalizeDigestHref", () => {
  it("returns null for anything that is not a listing link", () => {
    expect(canonicalizeDigestHref("https://trainings.internshala.com/course/web-dev")).toBeNull();
    expect(
      canonicalizeDigestHref(
        "https://internshala.com/subscribe/unsubscribe_link/99999999/redacted00_/digest/",
      ),
    ).toBeNull();
    expect(canonicalizeDigestHref("https://www.instagram.com/internshala")).toBeNull();
    expect(canonicalizeDigestHref("#")).toBeNull();
  });

  it("returns null when the click tracker cannot be unwrapped", () => {
    expect(canonicalizeDigestHref("https://et.internshala.com/CL0/malformed")).toBeNull();
  });
});
