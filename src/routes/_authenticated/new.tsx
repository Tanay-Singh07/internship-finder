import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { scoreListing } from "@/lib/scoring.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/new")({
  head: () => ({ meta: [{ title: "Score a listing — Internship Radar" }] }),
  component: NewListing,
});

function NewListing() {
  const navigate = useNavigate();
  const fn = useServerFn(scoreListing);
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [applyUrl, setApplyUrl] = useState("");
  const [jd, setJd] = useState("");

  const mutation = useMutation({
    mutationFn: async () =>
      fn({
        data: {
          title: title.trim() || undefined,
          company: company.trim() || undefined,
          apply_url: applyUrl.trim() || undefined,
          jd_text: jd.trim(),
        },
      }),
    onSuccess: ({ listing, alreadyTracked }) => {
      if (alreadyTracked) {
        toast.info(`Already tracked — ${listing.title} (${listing.match_score}%)`);
      } else {
        toast.success(`Scored ${listing.match_score}% — ${listing.title}`);
      }
      navigate({ to: "/dashboard" });
    },
    onError: (err: Error) => {
      const msg = err.message || "Scoring failed";
      if (msg.includes("429")) toast.error("Rate limit hit. Try again in a moment.");
      else if (msg.includes("402"))
        toast.error("AI credits exhausted. Top up in workspace settings.");
      else toast.error(msg);
    },
  });

  const canSubmit = jd.trim().length >= 20 && !mutation.isPending;

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <div className="mb-8">
        <Link to="/dashboard" className="font-mono text-xs text-muted-foreground hover:text-foreground">
          ← dashboard
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Score a listing</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Paste the JD from a listing found outside your email alerts (Instahyre,
          HackerEarth Jobs, direct company postings). Same rubric as inbox alerts.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) mutation.mutate();
        }}
        className="space-y-5 rounded-xl border border-border bg-card p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="title">Title <span className="text-muted-foreground">(optional)</span></Label>
            <Input
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Backend Intern"
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="company">Company <span className="text-muted-foreground">(optional)</span></Label>
            <Input
              id="company"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Acme"
              className="mt-1.5"
            />
          </div>
        </div>
        <div>
          <Label htmlFor="url">Apply URL <span className="text-muted-foreground">(optional, dedupes listings)</span></Label>
          <Input
            id="url"
            value={applyUrl}
            onChange={(e) => setApplyUrl(e.target.value)}
            placeholder="https://…"
            className="mt-1.5"
          />
        </div>
        <div>
          <Label htmlFor="jd">Job description</Label>
          <Textarea
            id="jd"
            value={jd}
            onChange={(e) => setJd(e.target.value)}
            placeholder="Paste the full JD here…"
            className="mt-1.5 min-h-[280px] font-mono text-sm"
            required
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {jd.trim().length} chars · minimum 20
          </p>
        </div>
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            Scored with a fixed rubric — same JD scores consistently.
          </p>
          <Button type="submit" disabled={!canSubmit} size="lg">
            {mutation.isPending ? "Scoring…" : "Score listing"}
          </Button>
        </div>
      </form>
    </main>
  );
}
