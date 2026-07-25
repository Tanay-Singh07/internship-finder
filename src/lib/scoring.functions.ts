import { createServerFn } from "@tanstack/react-start";
import { generateText, NoObjectGeneratedError, Output } from "ai";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createLovableAiGateway } from "./ai-gateway.server";

const ScoreInput = z.object({
  title: z.string().min(1).max(300).optional(),
  company: z.string().max(300).optional(),
  jd_text: z.string().min(20).max(30000),
  apply_url: z.string().max(2000).optional(),
});

const ScoreOutput = z.object({
  score: z.number(),
  rationale: z.string(),
  title_guess: z.string(),
  company_guess: z.string(),
});

const SCORING_PROMPT = `You score internship listings for Tanay against a FIXED profile. Do NOT invent skills he doesn't have.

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

export const scoreListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => ScoreInput.parse(data))
  .handler(async ({ data, context }) => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) throw new Error("Missing LOVABLE_API_KEY");

    const gateway = createLovableAiGateway(key);
    const model = gateway("google/gemini-2.5-flash");

    const userMsg = [
      data.title ? `Title (given): ${data.title}` : "",
      data.company ? `Company (given): ${data.company}` : "",
      "",
      "Job description:",
      data.jd_text,
    ]
      .filter(Boolean)
      .join("\n");

    let score = 0;
    let rationale = "Unable to score";
    let titleGuess = data.title ?? "";
    let companyGuess = data.company ?? "";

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
      titleGuess = (data.title || output.title_guess || "Untitled listing").trim().slice(0, 300);
      companyGuess = (data.company || output.company_guess || "").trim().slice(0, 300);
    } catch (err) {
      if (!NoObjectGeneratedError.isInstance(err)) throw err;
      rationale = "Scoring failed to parse. Try again.";
    }

    const { data: inserted, error } = await context.supabase
      .from("listings")
      .insert({
        user_id: context.userId,
        source_platform: "manual",
        title: titleGuess || "Untitled listing",
        company: companyGuess || null,
        apply_url: data.apply_url || null,
        jd_text: data.jd_text,
        match_score: score,
        match_rationale: rationale,
        status: "New",
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return inserted;
  });

const IdInput = z.object({
  id: z.string().uuid(),
  status: z.enum(["New", "Reviewed", "Applied", "Skipped"]),
});

export const updateListingStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => IdInput.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("listings")
      .update({ status: data.status })
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

const DeleteInput = z.object({ id: z.string().uuid() });

export const deleteListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => DeleteInput.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("listings")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
