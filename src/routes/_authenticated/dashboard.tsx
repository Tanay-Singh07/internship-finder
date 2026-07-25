import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { addJdToListing, updateListingStatus, deleteListing } from "@/lib/scoring.functions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { isScoreStale } from "@/lib/score-version";
import type { TriageLabel } from "@/lib/triage-version";

type Status = "New" | "Reviewed" | "Applied" | "Skipped";
type SortKey = "score" | "received";
/** Scored rows carry a number; triage rows are waiting for a JD to produce one. */
type View = "all" | "scored" | "awaiting";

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
  triage_label: TriageLabel | null;
  triage_rationale: string | null;
  status: Status;
};

/**
 * A row is scored only if a real JD produced the number. match_score is the
 * single source of truth for that — jd_text is not fetched here (it is large
 * and unused in the list), and a triage label says nothing about scoring.
 */
function isScored(row: Row): boolean {
  return row.match_score !== null;
}

async function fetchListings(): Promise<Row[]> {
  const { data, error } = await supabase
    .from("listings")
    .select(
      "id,title,company,source_platform,apply_url,received_at,match_score,match_rationale,score_prompt_version,triage_label,triage_rationale,status",
    )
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
  const [view, setView] = useState<View>("all");
  const [addJdFor, setAddJdFor] = useState<Row | null>(null);

  const platforms = useMemo(
    () => Array.from(new Set(listings.map((l) => l.source_platform))).sort(),
    [listings],
  );

  const awaitingJd = useMemo(() => listings.filter((l) => !isScored(l)).length, [listings]);
  const strongMatches = useMemo(
    () => listings.filter((l) => (l.match_score ?? 0) >= 65).length,
    [listings],
  );

  const filtered = useMemo(() => {
    const rows = listings.filter((l) => {
      if (status !== "all" && l.status !== status) return false;
      if (platform !== "all" && l.source_platform !== platform) return false;
      if (view === "scored" && !isScored(l)) return false;
      if (view === "awaiting" && isScored(l)) return false;
      // Unscored rows are EXEMPT from the score threshold rather than treated
      // as zero. `(l.match_score ?? 0) < minScore` would have silently hidden
      // every triage row the moment the user picked any threshold above Any —
      // they would look like they had been assessed and rejected, when in fact
      // they have never been scored at all. Use the view filter to hide them.
      if (isScored(l) && l.match_score! < minScore) return false;
      return true;
    });
    rows.sort((a, b) => {
      // Unscored rows sink below every scored row. Intended — a number the app
      // does not have cannot outrank one it does.
      if (sortKey === "score") return (b.match_score ?? -1) - (a.match_score ?? -1);
      return +new Date(b.received_at) - +new Date(a.received_at);
    });
    return rows;
  }, [listings, sortKey, status, platform, minScore, view]);

  const setStatusFn = useServerFn(updateListingStatus);
  const deleteFn = useServerFn(deleteListing);
  const addJdFn = useServerFn(addJdToListing);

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
  const addJdMut = useMutation({
    mutationFn: (v: { id: string; jd_text: string }) => addJdFn({ data: v }),
    onSuccess: ({ listing }) => {
      qc.invalidateQueries({ queryKey: ["listings"] });
      setAddJdFor(null);
      toast.success(`Scored ${listing.match_score}% — ${listing.title}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-8 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {listings.length} listing{listings.length === 1 ? "" : "s"} tracked · {strongMatches}{" "}
            strong match{strongMatches === 1 ? "" : "es"}
            {awaitingJd > 0 && (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={() => setView("awaiting")}
                  className="underline decoration-dotted underline-offset-4 hover:text-foreground"
                >
                  {awaitingJd} awaiting JD
                </button>
              </>
            )}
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
        <FilterGroup label="Show">
          <Select value={view} onValueChange={(v) => setView(v as View)}>
            <SelectTrigger className="h-8 w-[140px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="scored">Scored</SelectItem>
              <SelectItem value="awaiting">Awaiting JD</SelectItem>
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
        {minScore > 0 && view !== "scored" && awaitingJd > 0 && (
          <span className="text-xs text-muted-foreground">
            Unscored listings ignore this threshold.
          </span>
        )}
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
              onAddJd={() => setAddJdFor(row)}
              onDelete={() => {
                if (confirm(`Delete "${row.title}"?`)) deleteMut.mutate(row.id);
              }}
            />
          ))}
        </ul>
      )}

      <AddJdDialog
        row={addJdFor}
        pending={addJdMut.isPending}
        onCancel={() => setAddJdFor(null)}
        onSubmit={(jdText) => {
          if (addJdFor) addJdMut.mutate({ id: addJdFor.id, jd_text: jdText });
        }}
      />
    </main>
  );
}

/**
 * Paste box for promoting a triaged row to a scored one.
 *
 * Uses the same Textarea primitive as /new — the paste-in form — so the two JD
 * inputs cannot drift into looking or behaving differently.
 */
function AddJdDialog({
  row,
  pending,
  onCancel,
  onSubmit,
}: {
  row: Row | null;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (jdText: string) => void;
}) {
  const [jd, setJd] = useState("");
  const canSubmit = jd.trim().length >= 20 && !pending;

  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) {
          setJd("");
          onCancel();
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add job description</DialogTitle>
          <DialogDescription>
            {row?.title}
            {row?.company ? ` · ${row.company}` : ""} — open the listing, copy the JD, and paste it
            here. This replaces the triage label with a real score from the same rubric as a
            pasted-in listing.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={jd}
          onChange={(e) => setJd(e.target.value)}
          placeholder="Paste the full JD here…"
          className="min-h-[260px] font-mono text-sm"
          aria-label="Job description"
        />
        <p className="text-xs text-muted-foreground">{jd.trim().length} chars · minimum 20</p>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onSubmit(jd.trim());
              setJd("");
            }}
            disabled={!canSubmit}
          >
            {pending ? "Scoring…" : "Score listing"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  onAddJd,
  onDelete,
}: {
  row: Row;
  onStatus: (s: Status) => void;
  onAddJd: () => void;
  onDelete: () => void;
}) {
  const scored = isScored(row);
  const strong = scored && row.match_score! >= 65;
  const rationale = scored ? row.match_rationale : row.triage_rationale;

  return (
    <li className="group rounded-lg border border-border bg-card p-4 transition hover:border-ring/50">
      <div className="flex items-start gap-4">
        {scored ? <ScoreBadge score={row.match_score!} /> : <TriageChip label={row.triage_label} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h3 className="truncate text-base font-semibold">{row.title}</h3>
            {row.company && (
              <span className="text-sm text-muted-foreground">· {row.company}</span>
            )}
          </div>
          {rationale && (
            <p className={`mt-1 text-sm ${strong ? "text-foreground/90" : "text-muted-foreground"}`}>
              {rationale}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
            <Badge variant="outline" className="font-mono text-xs font-normal">
              {row.source_platform}
            </Badge>
            {!scored && (
              <>
                <span>·</span>
                <span>no job description yet</span>
              </>
            )}
            {/* Staleness is a property of a SCORE. An unscored row has no
                score_prompt_version by definition, so testing it here would
                brand every triage row "stale rubric" for no reason. */}
            {scored && isScoreStale(row.score_prompt_version) && (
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
          {!scored && (
            <Button variant="outline" size="sm" onClick={onAddJd}>
              Add JD
            </Button>
          )}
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

const TRIAGE_CHIP_STYLES: Record<TriageLabel, string> = {
  Likely: "border-triage-likely text-triage-likely",
  Unlikely: "border-triage-unlikely text-triage-unlikely",
  Unknown: "border-triage-unknown text-triage-unknown",
};

/**
 * The unscored counterpart to ScoreBadge — and it must be impossible to
 * confuse with one.
 *
 * Three things separate them, any one of which would do on its own: a word
 * instead of a number, an unfilled dashed outline instead of a solid fill, and
 * a cool hue instead of the amber score signal. It occupies the same 14x14 slot
 * only so rows stay aligned down the list.
 */
function TriageChip({ label }: { label: TriageLabel | null }) {
  // NULL label with a NULL score means a Phase 1 row that predates triage
  // entirely — never assessed, as opposed to assessed as inconclusive.
  const shown: TriageLabel = label ?? "Unknown";
  const description = label
    ? `Triage: ${label}. Not scored — no job description available.`
    : "Never assessed. No job description available.";

  return (
    <div
      className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed font-mono ${TRIAGE_CHIP_STYLES[shown]}`}
      title={description}
      aria-label={description}
    >
      <span className="px-0.5 text-[10px] font-bold uppercase leading-tight tracking-tight">
        {label ?? "—"}
      </span>
      <span className="mt-1 text-[8px] uppercase tracking-wider opacity-70">triage</span>
    </div>
  );
}
