import { createFileRoute } from "@tanstack/react-router";

/** Length-safe, constant-time-ish comparison to avoid leaking the secret by timing. */
function secretsMatch(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i += 1) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Scheduled ingestion entry point, called every 30 minutes by pg_cron via
 * pg_net (see the schedule_ingestion_poll migration).
 *
 * Authenticated with a shared secret rather than a user JWT, because the caller
 * is the database and there is no signed-in user in the request.
 */
export const Route = createFileRoute("/api/ingest/poll")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env.INGESTION_CRON_SECRET;
        if (!expected) {
          console.error("[ingestion] INGESTION_CRON_SECRET is not set; refusing to run.");
          return new Response(JSON.stringify({ error: "Ingestion is not configured." }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }

        const header = request.headers.get("authorization") ?? "";
        const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";

        if (!provided || !secretsMatch(provided, expected)) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        try {
          const { runIngestionForAllUsers } = await import("@/lib/ingestion/run.server");
          const results = await runIngestionForAllUsers();

          return new Response(JSON.stringify({ ok: true, results }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        } catch (error) {
          console.error("[ingestion] scheduled run failed", error);
          return new Response(JSON.stringify({ ok: false, error: "Ingestion run failed." }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
    },
  },
});
