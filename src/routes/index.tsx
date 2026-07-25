import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Internship Radar — score listings against your resume" },
      {
        name: "description",
        content:
          "A private tool that scores internship listings against your actual resume so tailoring effort goes to the strongest matches.",
      },
      { property: "og:title", content: "Internship Radar" },
      {
        property: "og:description",
        content:
          "Score internship listings against your resume. Rank by fit. Skip the weak matches.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

function Landing() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSignedIn(!!s));
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2 font-mono text-sm">
            <span className="inline-block h-2 w-2 rounded-full bg-primary" />
            internship-radar
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link to={signedIn ? "/dashboard" : "/auth"}>
              {signedIn ? "Open dashboard" : "Sign in"}
            </Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-24">
        <p className="mb-4 font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Private tool · single user
        </p>
        <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Score internship listings against your{" "}
          <span className="text-primary">actual resume</span>.
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted-foreground">
          Paste a JD, get a 0–100 fit score with a 1–2 line rationale, and rank by score
          so tailoring effort goes to the listings most worth it.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to={signedIn ? "/dashboard" : "/auth"}>
              {signedIn ? "Open dashboard →" : "Sign in with Google →"}
            </Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <a href="#how">How the score works</a>
          </Button>
        </div>

        <section id="how" className="mt-24 grid gap-6 sm:grid-cols-2">
          <Rubric label="Required-skill overlap" weight="50%" />
          <Rubric label="Domain / role fit" weight="25%" />
          <Rubric label="Experience-level appropriateness" weight="15%" />
          <Rubric label="Nice-to-have skill overlap" weight="10%" />
        </section>

        <p className="mt-16 max-w-xl text-sm text-muted-foreground">
          No scraping. No auto-apply. You paste listings in; the app scores them and
          keeps a status-tracked list so nothing gets re-surfaced twice.
        </p>
      </main>
    </div>
  );
}

function Rubric({ label, weight }: { label: string; weight: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="font-mono text-xs text-muted-foreground">{weight}</div>
      <div className="mt-1 text-sm font-medium">{label}</div>
    </div>
  );
}
