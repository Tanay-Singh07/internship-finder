import { describe, expect, it } from "vitest";
import { ALERT_SOURCES, buildGmailQuery, enabledSources, sourceForSender } from "./sources";

describe("alert source registry", () => {
  it("enables exactly one platform today", () => {
    expect(enabledSources().map((s) => s.platform)).toEqual(["internshala"]);
  });

  it("never matches on a bare domain", () => {
    // A domain-level filter is the documented failure mode: from:linkedin.com
    // returns ~201 emails per 90 days for ~2 job-related ones.
    for (const source of ALERT_SOURCES) {
      for (const sender of source.senders) {
        expect(sender).toContain("@");
        expect(sender.split("@")[0].length).toBeGreaterThan(0);
      }
    }
  });

  it("carries an observed sender for every platform that has ever mailed us", () => {
    const withoutSenders = ALERT_SOURCES.filter((s) => s.senders.length === 0).map((s) => s.platform);
    // Only Cuvette has never sent anything to this inbox.
    expect(withoutSenders).toEqual(["cuvette"]);
  });

  it("refuses to parse with a disabled source rather than silently returning nothing", () => {
    const linkedin = ALERT_SOURCES.find((s) => s.platform === "linkedin");
    expect(() => linkedin?.parse("<p>x</p>", "", new Date().toISOString())).toThrow(
      /No parser implemented/,
    );
  });
});

describe("buildGmailQuery", () => {
  it("queries only enabled senders, by exact address", () => {
    expect(buildGmailQuery(2)).toBe("from:student@internshala.com newer_than:2d");
  });

  it("does not include disabled platforms' senders", () => {
    const query = buildGmailQuery(2);
    for (const sender of ["linkedin@em.linkedin.com", "noreply@emails.unstop.com", "team@hi.wellfound.com", "info@naukri.com"]) {
      expect(query).not.toContain(sender);
    }
  });
});

describe("sourceForSender", () => {
  it("matches the alerts address", () => {
    expect(sourceForSender("student@internshala.com")?.platform).toBe("internshala");
  });

  it("matches when Gmail wraps the address in a display name", () => {
    expect(sourceForSender("Internshala <student@internshala.com>")?.platform).toBe("internshala");
  });

  it("is case-insensitive on the address", () => {
    expect(sourceForSender("Student@Internshala.com")?.platform).toBe("internshala");
  });

  it.each([
    "student@mail.internshala.com",
    "trainings@mail.internshala.com",
    "jos@mail.internshala.com",
  ])("ignores the marketing subdomain sender %s", (sender) => {
    // internshala.com and mail.internshala.com are different subdomains carrying
    // different content; only the former sends listings.
    expect(sourceForSender(sender)).toBeUndefined();
  });

  it("ignores senders belonging to disabled platforms", () => {
    expect(sourceForSender("team@hi.wellfound.com")).toBeUndefined();
    expect(sourceForSender("linkedin@em.linkedin.com")).toBeUndefined();
  });
});
