import { describe, expect, it } from "vitest";
import {
  STATUS_SIGNAL_SENDERS,
  buildStatusGmailQuery,
  matchListing,
  parseApplicationConfirmation,
} from "./status-matching";

// Every subject below is a real subject line observed in the connected inbox.

describe("parseApplicationConfirmation — Wellfound", () => {
  const sender = "team@hi.wellfound.com";

  it.each([
    ["Application to Emplay successfully submitted", "Emplay"],
    ["Application to WhatBytes successfully submitted", "WhatBytes"],
    ["Application to Mowka successfully submitted", "Mowka"],
  ])("extracts the company from %s", (subject, company) => {
    expect(parseApplicationConfirmation(sender, subject)).toEqual({ company, title: null });
  });

  it("ignores a rejection notice", () => {
    // "An update from WhatBytes" is a rejection, not proof of application.
    expect(parseApplicationConfirmation(sender, "An update from WhatBytes")).toBeNull();
  });

  it.each([
    "Make the most of your job search.",
    "Our top tips to make an all-star profile.",
    "A job you love is waiting. Complete your profile and start connecting.",
  ])("ignores marketing subject %s", (subject) => {
    expect(parseApplicationConfirmation(sender, subject)).toBeNull();
  });
});

describe("parseApplicationConfirmation — Unstop", () => {
  const sender = "noreply@emails.unstop.com";

  it.each([
    [
      "Your Application for AI/ML Internship at Kisan Udyog successfully submitted",
      "Kisan Udyog",
      "AI/ML Internship",
    ],
    [
      "Your Application for Web Development Internship at Nexora successfully submitted",
      "Nexora",
      "Web Development Internship",
    ],
  ])("extracts company and title from %s", (subject, company, title) => {
    expect(parseApplicationConfirmation(sender, subject)).toEqual({ company, title });
  });

  it.each([
    "Registration pending reminder | Full Stack Developer Internship",
    "Your application window is closing soon — Data Science Internship",
    "Finish your application for the Software Developer Internship role at The Developers Arena",
  ])("ignores the incomplete-application nudge %s", (subject) => {
    // These prove the opposite of an application: it was never finished.
    expect(parseApplicationConfirmation(sender, subject)).toBeNull();
  });

  it("ignores a multi-opportunity confirmation naming no single company", () => {
    expect(
      parseApplicationConfirmation(sender, "Registered successfully for multiple opportunities!"),
    ).toBeNull();
  });
});

describe("parseApplicationConfirmation — unknown senders", () => {
  it("ignores a confirmation-shaped subject from an unregistered sender", () => {
    expect(
      parseApplicationConfirmation("student@internshala.com", "Application to Acme successfully submitted"),
    ).toBeNull();
  });
});

describe("buildStatusGmailQuery", () => {
  it("uses exact addresses for both status senders", () => {
    const query = buildStatusGmailQuery(2);
    for (const sender of STATUS_SIGNAL_SENDERS) expect(query).toContain(`from:${sender}`);
    expect(query).toContain("newer_than:2d");
  });
});

describe("matchListing", () => {
  const rows = [
    { id: "a", title: "Backend Developer Intern", company: "WhatBytes", status: "New" },
    { id: "b", title: "Fullstack Developer Intern", company: "Emplay", status: "New" },
    { id: "c", title: "Data Science Intern", company: "Emplay", status: "New" },
  ];

  it("matches a single company hit", () => {
    expect(matchListing(rows, { company: "WhatBytes", title: null })?.id).toBe("a");
  });

  it("matches case- and whitespace-insensitively", () => {
    expect(matchListing(rows, { company: "  whatbytes ", title: null })?.id).toBe("a");
  });

  it("refuses to guess when a company has several open listings", () => {
    // Emplay has two; with no title there is no confident answer.
    expect(matchListing(rows, { company: "Emplay", title: null })).toBeNull();
  });

  it("disambiguates by title when one is supplied", () => {
    expect(matchListing(rows, { company: "Emplay", title: "Fullstack Developer Intern" })?.id).toBe("b");
  });

  it("returns null when the company is unknown", () => {
    expect(matchListing(rows, { company: "Nowhere Inc", title: null })).toBeNull();
  });

  it("ignores listings already marked Applied", () => {
    const applied = [{ id: "a", title: "Backend Developer Intern", company: "WhatBytes", status: "Applied" }];
    expect(matchListing(applied, { company: "WhatBytes", title: null })).toBeNull();
  });
});
