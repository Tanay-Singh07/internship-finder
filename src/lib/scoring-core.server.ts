// The scoring rubric and the LLM call, extracted so there is exactly ONE
// scoring implementation with two callers:
//   - scoreListing (createServerFn, user-initiated paste-in flow)
//   - ingestListings (scheduled Gmail ingestion, which has no user JWT and so
//     cannot invoke a createServerFn)
//
// SERVER ONLY: reads LOVABLE_API_KEY.

import { generateText, NoObjectGeneratedError, Output } from "ai";
import { z } from "zod";
import { createLovableAiGateway } from "./ai-gateway.server";

/**
 * Bump on ANY change to SCORING_PROMPT or the model.
 *
 * Scores are stored, not recomputed, so without this a prompt change leaves old
 * rows scored under an old rubric while the dashboard sorts them alongside new
 * ones. Rows carrying a stale version are flagged in the UI; nothing is
 * silently rescored.
 */
export const SCORE_PROMPT_VERSION = "2026-07-25.1";

const SCORING_MODEL = "google/gemini-2.5-flash";

const ScoreOutput = z.object({
  score: z.number(),
  rationale: z.string(),
  title_guess: z.string(),
  company_guess: z.string(),
});

export const SCORING_PROMPT = `You score internship listings for Tanay against a FIXED profile. Do NOT invent skills he doesn't have.

Tanay's profile (fixed):
- Core stack: FastAPI, Pydantic, Spring Boot, Java 17+, Next.js/React, LLM API integration via OpenAI-compatible clients
- Secondary: Python, JavaScript, DSA fundamentals, Git
- NOT claimable: ML/data science beyond Andrew Ng Course 1 (Supervised ML: Regression and Classification). Do NOT inflate scores for generic "AI/ML" keyword overlap — a role requiring real ML depth is a WEAK match.
- Experience level: fresher / pre-final-year intern, no professional experience
- Domain fit: backend/systems engineering, LLM API integration, full-stack. NOT data analyst/data science, NOT hardware/embedded-only.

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
  title?: string;
  company?: string;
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
    titleGuess = (request.title || output.title_guess || "Untitled listing").trim().slice(0, 300);
    companyGuess = (request.company || output.company_guess || "").trim().slice(0, 300);
  } catch (err) {
    if (!NoObjectGeneratedError.isInstance(err)) throw err;
    rationale = "Scoring failed to parse. Try again.";
  }

  return { score, rationale, titleGuess, companyGuess, promptVersion: SCORE_PROMPT_VERSION };
}
