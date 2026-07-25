import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseInternshalaDigest } from "./internshala";

const FIXTURES = join(import.meta.dirname, "..", "__fixtures__");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.html`), "utf8");
}

const RECEIVED_AT = "2026-07-20T09:52:47.000Z";

describe("parseInternshalaDigest — jobs digest", () => {
  const html = fixture("internshala-jobs-digest-2026-07-20");

  it("returns every listing in the digest, not just the first", () => {
    expect(parseInternshalaDigest(html, "", RECEIVED_AT)).toHaveLength(10);
  });

  it("extracts title, company and stipend for a job listing", () => {
    const [first] = parseInternshalaDigest(html, "", RECEIVED_AT);

    expect(first.title).toBe("Geographic Information System Developer");
    expect(first.company).toBe("People Tech Group Inc");
    expect(first.stipendText).toBe("Competitive salary");
  });

  it("unwraps click tracking and strips the per-recipient path tokens", () => {
    const [first] = parseInternshalaDigest(html, "", RECEIVED_AT);

    // The raw href is an et.internshala.com redirect whose decoded target still
    // carries /<subscriberId>/<digestToken>. Both must be gone or the same
    // listing re-inserts on every digest.
    //
    // The two literals below are the REDACTED stand-ins the fixture now carries
    // (see ../__fixtures__/README.md) — they must match the fixture, or these
    // assertions pass vacuously and prove nothing.
    expect(first.applyUrl).toBe(
      "https://internshala.com/appcast/job/remote-geographic-information-system-developer-job-at-people-tech-group-inc1784334630",
    );
    expect(first.applyUrl).not.toContain("et.internshala.com");
    expect(first.applyUrl).not.toContain("99999999");
    expect(first.applyUrl).not.toContain("redacted00_");
  });

  it("stamps every listing with the email's received timestamp", () => {
    const listings = parseInternshalaDigest(html, "", RECEIVED_AT);
    expect(listings.every((l) => l.receivedAt === RECEIVED_AT)).toBe(true);
  });

  it("is fed a fixture that actually contains the per-recipient token", () => {
    // Without this, the not.toContain assertions above would still pass on a
    // fixture that had the token removed entirely rather than replaced — the
    // parser would be proven to strip nothing at all.
    expect(html).toContain("99999999");
    expect(html).toContain("redacted00_");
  });
});

describe("parseInternshalaDigest — internship digest", () => {
  const html = fixture("internshala-internship-digest-2026-07-23");

  it("returns every listing in the digest", () => {
    expect(parseInternshalaDigest(html, "", RECEIVED_AT)).toHaveLength(15);
  });

  it("extracts a rupee stipend range verbatim", () => {
    const [first] = parseInternshalaDigest(html, "", RECEIVED_AT);

    expect(first.title).toBe("Data Science");
    expect(first.company).toBe("Tantrabodh AI (OPC) Private Limited");
    expect(first.stipendText).toBe("₹ 20,000 - 40,000 /month");
  });

  it("strips the tracking query string from an internship detail URL", () => {
    const [first] = parseInternshalaDigest(html, "", RECEIVED_AT);

    expect(first.applyUrl).toBe(
      "https://internshala.com/internship/detail/work-from-home-data-science-internship-at-tantrabodh-ai-opc-private-limited1784718492",
    );
    expect(first.applyUrl).not.toContain("utm_source");
    expect(first.applyUrl).not.toContain("student_digest");
  });

  it("ignores course promos, unsubscribe and social links", () => {
    const listings = parseInternshalaDigest(html, "", RECEIVED_AT);

    // The digest also links trainings.internshala.com, play.google.com,
    // instagram.com and an unsubscribe URL. None are listings.
    expect(listings.every((l) => /internshala\.com\/(internship\/detail|appcast\/job)\//.test(l.applyUrl))).toBe(true);
    expect(listings.some((l) => l.applyUrl.includes("trainings.internshala.com"))).toBe(false);
  });

  it("produces a distinct canonical URL per listing", () => {
    const listings = parseInternshalaDigest(html, "", RECEIVED_AT);
    expect(new Set(listings.map((l) => l.applyUrl)).size).toBe(listings.length);
  });
});

describe("parseInternshalaDigest — every fixture", () => {
  const names = [
    "internshala-jobs-digest-2026-07-20",
    "internshala-internship-digest-2026-07-21",
    "internshala-internship-digest-2026-07-23",
    "internshala-internship-digest-2026-07-24",
  ];

  it.each(names)("%s yields listings with all required fields populated", (name) => {
    const listings = parseInternshalaDigest(fixture(name), "", RECEIVED_AT);

    expect(listings.length).toBeGreaterThan(0);
    for (const listing of listings) {
      expect(listing.title.length).toBeGreaterThan(0);
      expect(listing.company.length).toBeGreaterThan(0);
      expect(listing.applyUrl.startsWith("https://internshala.com/")).toBe(true);
      expect(listing.title).not.toContain("<");
    }
  });
});

describe("parseInternshalaDigest — malformed input", () => {
  const goodBlock = `
    <a href="https://et.internshala.com/CL0/https:%2F%2Finternshala.com%2Finternship%2Fdetail%2Fweb-development-internship-at-acme1234%3Futm_source=x/1/abc/def">
      <div style="border-bottom:1px solid #DDDDDD;margin-top:20px" id="111">
        <table><tr><td><h5 style="font-size:18px;line-height:24px;color:#008BDC;margin:0 0 2px;display:inline-block">Web Development</h5></td></tr>
        <tr><td><span style=";color:#666666;line-height:22px;font-family:'Arial'"> Acme </span></td></tr></table>
        <div><img src="https://cdn.internshala.com//static/images/student_digest/money.png"><span style="vertical-align:middle;margin:0 40px 0 4px">₹ 10,000 /month</span></div>
      </div>
    </a>`;

  // Same wrapper, but the title element is missing entirely.
  const brokenBlock = `
    <a href="https://et.internshala.com/CL0/https:%2F%2Finternshala.com%2Finternship%2Fdetail%2Fbroken-internship-at-nowhere9999/1/abc/def">
      <div style="border-bottom:1px solid #DDDDDD;margin-top:20px" id="222">
        <table><tr><td></td></tr></table>
      </div>
    </a>`;

  it("keeps parsing the rest of the email when one block is unreadable", () => {
    const listings = parseInternshalaDigest(`${brokenBlock}${goodBlock}`, "", RECEIVED_AT);

    expect(listings).toHaveLength(1);
    expect(listings[0].title).toBe("Web Development");
    expect(listings[0].company).toBe("Acme");
  });

  it("returns an empty array rather than throwing on unrecognised html", () => {
    expect(parseInternshalaDigest("<p>not a digest</p>", "", RECEIVED_AT)).toEqual([]);
  });

  it("returns an empty array on empty input", () => {
    expect(parseInternshalaDigest("", "", RECEIVED_AT)).toEqual([]);
  });
});
