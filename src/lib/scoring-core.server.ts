// The scoring rubric and the LLM call, extracted so there is exactly ONE
// scoring implementation with two callers:
//   - scoreListing    (paste-in flow: a JD arrives with a brand new listing)
//   - addJdToListing  (promotion: a JD arrives for a row that was triaged first)
//
// REQUIRES A REAL JOB DESCRIPTION. This is a hard precondition, not a
// preference. 60% of the rubric below is skill overlap, so handing it a
// synthesised "<title> at <company>" string does not produce a weak score — it
// produces a confident number invented from a job title. Gmail ingestion used to
// do exactly that; it now calls triage-core.server.ts instead and leaves
// match_score NULL.
//
// SERVER ONLY: reads LOVABLE_API_KEY.

import { generateText, NoObjectGeneratedError, Output } from "ai";
import { z } from "zod";
import { createLovableAiGateway } from "./ai-gateway.server";
import { CANDIDATE_PROFILE } from "./candidate-profile.server";

// Bump SCORE_PROMPT_VERSION (in score-version.ts) on ANY change to
// SCORING_PROMPT or SCORING_MODEL below.
export { SCORE_PROMPT_VERSION } from "./score-version";
import { SCORE_PROMPT_VERSION } from "./score-version";

const SCORING_MODEL = "google/gemini-2.5-flash";

const ScoreOutput = z.object({
  score: z.number(),
  rationale: z.string(),
  title_guess: z.string(),
  company_guess: z.string(),
});

export const SCORING_PROMPT = `You score internship listings for Tanay against a FIXED profile. Do NOT invent skills he doesn't have.

${CANDIDATE_PROFILE}

Score rubric (0-100, weighted sum):
- Required-skill overlap: 50%
- Domain/role fit: 25%
- Experience-level appropriateness: 15%
- Nice-to-have skill overlap: 10%

Rules:
- Same JD -> same score on repeat runs. Be deterministic.
- Rationale: 1-2 lines. Name top 2-3 matching skills and the biggest single gap.
- If the JD is a data-science/ML-heavy or hardware-only role, score below 40 regardless of surface keyword hits.
- title_guess / company_guess: extract from the JD text. Empty string if not clearly stated.

Return ONLY JSON with fields: score (integer 0-100), rationale (string), title_guess (string), company_guess (string).`;

export interface ScoreRequest {
  /** Known-good title. Wins over the model's guess — see titleGuess below. */
  title?: string;
  company?: string;
  /** A real job description body. Never a string assembled from metadata. */
  jdText: string;
}

export interface ScoreOutcome {
  score: number;
  rationale: string;
  titleGuess: string;
  companyGuess: string;
  promptVersion: string;
}

export async function scoreJobDescription(request: ScoreRequest): Promise<ScoreOutcome> {
  const key = process.env.LOVABLE_API_KEY;
  if (!key) throw new Error("Missing LOVABLE_API_KEY");

  const gateway = createLovableAiGateway(key);
  const model = gateway(SCORING_MODEL);

  const userMsg = [
    request.title ? `Title (given): ${request.title}` : "",
    request.company ? `Company (given): ${request.company}` : "",
    "",
    "Job description:",
    request.jdText,
  ]
    .filter(Boolean)
    .join("\n");

  let score = 0;
  let rationale = "Unable to score";
  let titleGuess = request.title ?? "";
  let companyGuess = request.company ?? "";

  try {
    const { output } = await generateText({
      model,
      output: Output.object({ schema: ScoreOutput }),
      messages: [
        { role: "system", content: SCORING_PROMPT },
        { role: "user", content: userMsg },
      ],
      temperature: 0,
    });

    score = Math.max(0, Math.min(100, Math.round(output.score)));
    rationale = output.rationale.trim().slice(0, 500);

    // PRECEDENCE, deliberate and load-bearing: a caller-supplied value ALWAYS
    // beats the model's guess. `request.title` was parsed out of real digest
    // HTML or typed by the user; `output.title_guess` is inference over prose.
    // The guess is a fallback for the paste-in flow where the user left the
    // field blank — never an upgrade. Do not reorder these, and do not let a
    // call site re-apply the guess on top of the result.
    titleGuess = (request.title || output.title_guess || "Untitled listing").trim().slice(0, 300);
    companyGuess = (request.company || output.company_guess || "").trim().slice(0, 300);
  } catch (err) {
    if (!NoObjectGeneratedError.isInstance(err)) throw err;
    rationale = "Scoring failed to parse. Try again.";
  }

  return { score, rationale, titleGuess, companyGuess, promptVersion: SCORE_PROMPT_VERSION };
}
