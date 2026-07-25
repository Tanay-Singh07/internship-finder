import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { updateListingStatus, deleteListing } from "@/lib/scoring.functions";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { isScoreStale } from "@/lib/score-version";

type Status = "New" | "Reviewed" | "Applied" | "Skipped";
type SortKey = "score" | "received";

type Row = {
  id: string;
  title: string;
  company: string | null;
  source_platform: string;
  apply_url: string | null;
  received_at: string;
  match_score: number | null;
  match_rationale: string | null;
  score_prompt_version: string | null;
  status: Status;
};

async function fetchListings(): Promise<Row[]> {
  const { data, error } = await supabase
    .from("listings")
    .select("id,title,company,source_platform,apply_url,received_at,match_score,match_rationale,score_prompt_version,status")
    .order("received_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Row[];
}

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — Internship Radar" }] }),
  component: Dashboard,
});

function Dashboard() {
  const qc = useQueryClient();
  const { data: listings = [], isLoading } = useQuery({
    queryKey: ["listings"],
    queryFn: fetchListings,
  });

  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [status, setStatus] = useState<"all" | Status>("all");
  const [platform, setPlatform] = useState<string>("all");
  const [minScore, setMinScore] = useState<number>(0);

  const platforms = useMemo(
    () => Array.from(new Set(listings.map((l) => l.source_platform))).sort(),
    [listings],
  );

  const filtered = useMemo(() => {
    const rows = listings.filter((l) => {
      if (status !== "all" && l.status !== status) return false;
      if (platform !== "all" && l.source_platform !== platform) return false;
      if ((l.match_score ?? 0) < minScore) return false;
      return true;
    });
    rows.sort((a, b) => {
      if (sortKey === "score") return (b.match_score ?? -1) - (a.match_score ?? -1);
      return +new Date(b.received_at) - +new Date(a.received_at);
    });
    return rows;
  }, [listings, sortKey, status, platform, minScore]);

  const setStatusFn = useServerFn(updateListingStatus);
  const deleteFn = useServerFn(deleteListing);

  const statusMut = useMutation({
    mutationFn: (v: { id: string; status: Status }) => setStatusFn({ data: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["listings"] }),
    onError: (e: Error) => toast.error(e.message),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["listings"] });
      toast.success("Deleted");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-8 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {listings.length} listing{listings.length === 1 ? "" : "s"} tracked ·{" "}
            {listings.filter((l) => (l.match_score ?? 0) >= 65).length} strong match
            {listings.filter((l) => (l.match_score ?? 0) >= 65).length === 1 ? "" : "es"}
          </p>
        </div>
        <Button asChild size="lg">
          <Link to="/new">+ Score a listing</Link>
        </Button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
        <FilterGroup label="Sort">
          <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
            <SelectTrigger className="h-8 w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="score">Score (high → low)</SelectItem>
              <SelectItem value="received">Date received</SelectItem>
            </SelectContent>
          </Select>
        </FilterGroup>
        <FilterGroup label="Status">
          <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
            <SelectTrigger className="h-8 w-[130px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="New">New</SelectItem>
              <SelectItem value="Reviewed">Reviewed</SelectItem>
              <SelectItem value="Applied">Applied</SelectItem>
              <SelectItem value="Skipped">Skipped</SelectItem>
            </SelectContent>
          </Select>
        </FilterGroup>
        <FilterGroup label="Platform">
          <Select value={platform} onValueChange={setPlatform}>
            <SelectTrigger className="h-8 w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              {platforms.map((p) => (
                <SelectItem key={p} value={p}>{p}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterGroup>
        <FilterGroup label="Min score">
          <Select value={String(minScore)} onValueChange={(v) => setMinScore(Number(v))}>
            <SelectTrigger className="h-8 w-[110px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {[0, 40, 50, 65, 75, 85].map((n) => (
                <SelectItem key={n} value={String(n)}>{n === 0 ? "Any" : `≥ ${n}%`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterGroup>
      </div>

      {isLoading ? (
        <EmptyState>Loading…</EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState>
          {listings.length === 0 ? (
            <>
              No listings yet.{" "}
              <Link to="/new" className="text-primary underline underline-offset-4">
                Paste your first JD →
              </Link>
            </>
          ) : (
            "No listings match your filters."
          )}
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {filtered.map((row) => (
            <ListingRow
              key={row.id}
              row={row}
              onStatus={(s) => statusMut.mutate({ id: row.id, status: s })}
              onDelete={() => {
                if (confirm(`Delete "${row.title}"?`)) deleteMut.mutate(row.id);
              }}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-card/50 p-16 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function ListingRow({
  row,
  onStatus,
  onDelete,
}: {
  row: Row;
  onStatus: (s: Status) => void;
  onDelete: () => void;
}) {
  const score = row.match_score ?? 0;
  const strong = score >= 65;

  return (
    <li className="group rounded-lg border border-border bg-card p-4 transition hover:border-ring/50">
      <div className="flex items-start gap-4">
        <ScoreBadge score={score} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h3 className="truncate text-base font-semibold">{row.title}</h3>
            {row.company && (
              <span className="text-sm text-muted-foreground">· {row.company}</span>
            )}
          </div>
          {row.match_rationale && (
            <p className={`mt-1 text-sm ${strong ? "text-foreground/90" : "text-muted-foreground"}`}>
              {row.match_rationale}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
            <Badge variant="outline" className="font-mono text-xs font-normal">
              {row.source_platform}
            </Badge>
            {isScoreStale(row.score_prompt_version) && (
              <>
                <span>·</span>
                <span
                  className="cursor-help text-amber-600/80 dark:text-amber-500/80"
                  title={
                    row.score_prompt_version
                      ? `Scored under rubric ${row.score_prompt_version}, which is no longer current. Re-score to compare like for like.`
                      : "Scored before rubric versioning existed. Re-score to compare like for like."
                  }
                >
                  stale rubric
                </span>
              </>
            )}
            <span>·</span>
            <span>{new Date(row.received_at).toLocaleDateString()}</span>
            {row.apply_url && (
              <>
                <span>·</span>
                <a
                  href={row.apply_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline"
                >
                  open listing ↗
                </a>
              </>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Select value={row.status} onValueChange={(v) => onStatus(v as Status)}>
            <SelectTrigger className="h-8 w-[120px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="New">New</SelectItem>
              <SelectItem value="Reviewed">Reviewed</SelectItem>
              <SelectItem value="Applied">Applied</SelectItem>
              <SelectItem value="Skipped">Skipped</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            className="opacity-0 transition group-hover:opacity-100"
            aria-label="Delete"
          >
            ✕
          </Button>
        </div>
      </div>
    </li>
  );
}

function ScoreBadge({ score }: { score: number }) {
  const strong = score >= 65;
  return (
    <div
      className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-lg font-mono ${
        strong
          ? "bg-score-strong text-score-strong-foreground"
          : "bg-score-weak text-score-weak-foreground"
      }`}
      aria-label={`Match score ${score}%`}
    >
      <span className="text-lg font-bold leading-none">{score}</span>
      <span className="mt-0.5 text-[9px] uppercase tracking-wider opacity-70">match</span>
    </div>
  );
}
