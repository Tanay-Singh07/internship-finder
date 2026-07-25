/**
 * Version of the scoring rubric that produced a stored match_score.
 *
 * Bump this on ANY change to the scoring prompt or the model in
 * scoring-core.server.ts, including changes to the shared CANDIDATE_PROFILE
 * block that prompt interpolates.
 *
 * .2 — profile block lifted into candidate-profile.server.ts, shared with the
 *      triage prompt. Wording of the "NOT claimable" line changed with it.
 *
 * Lives in its own client-safe module because the dashboard needs to compare a
 * row's stored version against the current one, and must not import the
 * server-only scoring module to do it.
 *
 * Scores are stored, never recomputed. A row whose version differs from this
 * value was scored under a different rubric and is flagged in the UI rather
 * than silently re-scored.
 */
export const SCORE_PROMPT_VERSION = "2026-07-25.2";

/** Phase 1 rows predate versioning (NULL) and count as stale. */
export function isScoreStale(storedVersion: string | null | undefined): boolean {
  return storedVersion !== SCORE_PROMPT_VERSION;
}
