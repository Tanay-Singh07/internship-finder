// The one description of who these listings are being assessed FOR.
//
// SERVER ONLY. Not a secret, but there is no reason to ship it to the browser.
//
// Two prompts consume this — the JD scorer and the title-only triager — and they
// must never drift apart. If the profile lived in both prompts, editing one
// would silently produce a scorer and a triager that disagree about what Tanay
// can claim, which is worse than either being wrong on its own: the promotion
// path (triage row + JD -> score) would then contradict itself on the same row.
//
// Output-neutral on purpose. It says what is true about the candidate and
// nothing about scores, labels or thresholds; each prompt adds its own output
// rules. Anything mentioning a number belongs in SCORING_PROMPT, not here.
//
// Bump BOTH score-version.ts and triage-version.ts when this changes.

export const CANDIDATE_PROFILE = `Tanay's profile (fixed):
- Core stack: FastAPI, Pydantic, Spring Boot, Java 17+, Next.js/React, LLM API integration via OpenAI-compatible clients
- Secondary: Python, JavaScript, DSA fundamentals, Git
- NOT claimable: ML/data science beyond Andrew Ng Course 1 (Supervised ML: Regression and Classification). Generic "AI/ML" keyword overlap is NOT evidence of fit — a role requiring real ML depth is a WEAK match.
- Experience level: fresher / pre-final-year intern, no professional experience
- Domain fit: backend/systems engineering, LLM API integration, full-stack. NOT data analyst/data science, NOT hardware/embedded-only.`;
