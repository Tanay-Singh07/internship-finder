// Title-only triage: the assessment that is honest about having no JD.
//
// SERVER ONLY: reads LOVABLE_API_KEY. The dashboard reads TRIAGE_PROMPT_VERSION
// and TriageLabel from ./triage-version, never from here.
//
// Sibling of scoring-core.server.ts, and deliberately NOT a mode of it. The two
// answer different questions from different inputs, so they get different
// prompts, different output shapes and independently versioned rubrics. What
// they share — and must never diverge on — is CANDIDATE_PROFILE.
//
// The output is a LABEL, not a number. That is the whole point: a digest email
// carries a title, a company and a stipend line, which is not enough
// information to justify "72%" and never will be. `Unknown` is a first-class,
// expected answer here rather than a failure mode.

import { generateText, NoObjectGeneratedError, Output } from "ai";
import { z } from "zod";
import { createLovableAiGateway } from "./ai-gateway.server";
import { CANDIDATE_PROFILE } from "./candidate-profile.server";
import { TRIAGE_PROMPT_VERSION, type TriageLabel } from "./triage-version";

// Bump TRIAGE_PROMPT_VERSION (in triage-version.ts) on ANY change to
// TRIAGE_PROMPT or TRIAGE_MODEL below.
export { TRIAGE_PROMPT_VERSION } from "./triage-version";

const TRIAGE_MODEL = "google/gemini-2.5-flash";

const TriageOutput = z.object({
  label: z.enum(["Likely", "Unlikely", "Unknown"]),
  rationale: z.string(),
});

export const TRIAGE_PROMPT = `You triage job and internship listings for Tanay. You are NOT scoring them. Never output a number.

${CANDIDATE_PROFILE}

What you are actually working with:
- You get ONLY a job title, a company name, and sometimes a stipend line. They come from an alert email digest.
- There is NO job description. No skill list, no requirements, no responsibilities. None will ever be provided for this decision.
- Therefore you cannot know which technologies the role uses. If you find yourself reasoning about skills the listing never stated, stop — that is the signal for "Unknown".

Choose exactly one label:
- "Likely" — the title by itself is strong, specific evidence of fit: a backend, full-stack, or LLM/API-integration engineering role at a fresher-appropriate level. Examples: "Backend Development Intern", "Java Developer Intern", "Full Stack Web Development Intern".
- "Unlikely" — the title by itself is clear evidence of a mismatch. Use it for: data analyst and data science roles; roles whose title demands real ML depth (ML Engineer, Deep Learning, Computer Vision, NLP Research); hardware, embedded, VLSI or electronics-only roles; and roles that are not software engineering at all (sales, teaching, content, design, operations, finance).
- "Unknown" — everything else. This is the DEFAULT and should be your most frequent answer.

Rules:
- Prefer "Unknown" over guessing. An "Unknown" costs nothing but a request for the job description; a wrong "Likely" wastes a real application.
- "AI" or "ML" in a title is NOT evidence of fit. Such a title is either "Unlikely" (it demands genuine ML depth) or "Unknown" (the words are being used loosely). It is never "Likely" on the strength of those words.
- A vague-but-plausible software title ("Software Engineer Intern", "Technology Analyst", "SDE Intern") with no stack named is "Unknown", not "Likely".
- The company name is context, never the deciding factor. A well-known company does not make a mismatched title fit.
- Same title and company -> same label on repeat runs. Be deterministic.
- rationale: ONE line, under 140 characters. Name the words in the title that drove the label. For "Unknown", say what the job description would need to state to settle it.

Return ONLY JSON with fields: label (exactly one of "Likely", "Unlikely", "Unknown") and rationale (string).`;

export interface TriageRequest {
  title: string;
  company: string;
  stipendText: string | null;
  /** Source platform, for context only — it never drives the label. */
  platform: string;
}

export interface TriageOutcome {
  label: TriageLabel;
  rationale: string;
  promptVersion: string;
}

export async function triageListing(request: TriageRequest): Promise<TriageOutcome> {
  const key = process.env.LOVABLE_API_KEY;
  if (!key) throw new Error("Missing LOVABLE_API_KEY");

  const gateway = createLovableAiGateway(key);
  const model = gateway(TRIAGE_MODEL);

  const userMsg = [
    `Title: ${request.title}`,
    `Company: ${request.company}`,
    `Stipend/salary: ${request.stipendText ?? "not stated"}`,
    `Source: ${request.platform} alert email digest`,
    "",
    "No job description is available for this listing.",
  ].join("\n");

  try {
    const { output } = await generateText({
      model,
      output: Output.object({ schema: TriageOutput }),
      messages: [
        { role: "system", content: TRIAGE_PROMPT },
        { role: "user", content: userMsg },
      ],
      temperature: 0,
    });

    return {
      label: output.label,
      rationale: output.rationale.trim().slice(0, 300),
      promptVersion: TRIAGE_PROMPT_VERSION,
    };
  } catch (err) {
    if (!NoObjectGeneratedError.isInstance(err)) throw err;

    // A parse failure is genuinely "we do not know", which is a label this
    // vocabulary already has. No fake certainty, and the row still shows up in
    // the dashboard asking for a JD.
    return {
      label: "Unknown",
      rationale:
        "Triage did not return a usable answer. Add the job description to score this listing.",
      promptVersion: TRIAGE_PROMPT_VERSION,
    };
  }
}
