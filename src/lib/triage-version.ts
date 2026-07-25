/**
 * Version of the triage prompt that produced a stored triage_label.
 *
 * Bump on ANY change to TRIAGE_PROMPT or the model in triage-core.server.ts.
 *
 * Client-safe, and separate from score-version.ts on purpose: a triage label
 * and a match score come from different prompts with different inputs, so
 * changing one must not invalidate the other. Mirrors the score-version split
 * so the dashboard can read the constant without importing server code.
 */
export const TRIAGE_PROMPT_VERSION = "2026-07-25.1";

/**
 * The three triage outcomes.
 *
 * A label is NOT a score and is never comparable to one. `Unknown` is the
 * correct, expected answer for most job titles — it means "a title alone cannot
 * settle this", not "the model failed".
 */
export type TriageLabel = "Likely" | "Unlikely" | "Unknown";

export const TRIAGE_LABELS: readonly TriageLabel[] = ["Likely", "Unlikely", "Unknown"];
