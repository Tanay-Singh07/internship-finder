import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { getGmailStatus, startGmailConnect, disconnectGmail } from "@/lib/gmail.functions";
import { getIngestionStatus, runIngestionNow } from "@/lib/ingestion.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type CallbackOutcome = "connected" | "denied" | "invalid" | "failed";

interface SettingsSearch {
  gmail?: CallbackOutcome;
}

const OUTCOME_MESSAGES: Record<CallbackOutcome, string> = {
  connected: "Gmail connected. Internshala alerts will be ingested automatically.",
  denied: "Gmail connection cancelled — no access was granted.",
  invalid: "That sign-in link was invalid or expired. Please try connecting again.",
  failed: "Could not complete the Gmail connection. Check the server logs.",
};

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "Settings — Internship Radar" }] }),
  validateSearch: (search: Record<string, unknown>): SettingsSearch => {
    const gmail = search.gmail;
    const known: readonly string[] = Object.keys(OUTCOME_MESSAGES);
    return typeof gmail === "string" && known.includes(gmail)
      ? { gmail: gmail as CallbackOutcome }
      : {};
  },
  component: SettingsPage,
});

function SettingsPage() {
  const qc = useQueryClient();
  const { gmail: outcome } = Route.useSearch();
  const navigate = Route.useNavigate();

  const status = useServerFn(getGmailStatus);
  const connect = useServerFn(startGmailConnect);
  const disconnect = useServerFn(disconnectGmail);

  const { data, isLoading } = useQuery({
    queryKey: ["gmail-status"],
    queryFn: () => status(),
  });

  // Surface the callback result once, then strip it from the URL so a refresh
  // does not replay the toast.
  useEffect(() => {
    if (!outcome) return;
    const message = OUTCOME_MESSAGES[outcome];
    if (outcome === "connected") toast.success(message);
    else toast.error(message);
    void navigate({ search: {}, replace: true });
  }, [outcome, navigate]);

  const connectMutation = useMutation({
    mutationFn: () => connect(),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Could not start Gmail connection"),
  });

  const disconnectMutation = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["gmail-status"] });
      toast.success("Gmail disconnected.");
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Could not disconnect Gmail"),
  });

  const connected = data?.connected ?? false;

  const ingestionStatus = useServerFn(getIngestionStatus);
  const pollNow = useServerFn(runIngestionNow);

  const { data: ingestion = [] } = useQuery({
    queryKey: ["ingestion-status"],
    queryFn: () => ingestionStatus(),
    enabled: connected,
  });

  const pollMutation = useMutation({
    mutationFn: () => pollNow(),
    onSuccess: async (result) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["ingestion-status"] }),
        qc.invalidateQueries({ queryKey: ["listings"] }),
      ]);

      if (!result.connected) {
        toast.error("Gmail is not connected.");
        return;
      }
      toast.success(
        `Scanned ${result.messagesSeen} email(s): ${result.listingsInserted} new, ` +
          `${result.listingsAlreadyTracked} already tracked.` +
          (result.listingsMarkedApplied > 0
            ? ` ${result.listingsMarkedApplied} marked Applied.`
            : ""),
      );
      if (result.errors.length > 0) {
        toast.warning(`${result.errors.length} listing(s) could not be processed.`);
      }
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "Poll failed"),
  });

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Connections that feed the radar.
      </p>

      <section className="mt-8 rounded-xl border border-border bg-card p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-medium">Gmail</h2>
              {isLoading ? null : connected ? (
                <Badge variant="default">Connected</Badge>
              ) : (
                <Badge variant="outline">Not connected</Badge>
              )}
            </div>
            <p className="mt-2 max-w-prose text-sm text-muted-foreground">
              Read-only access, used to pick up Internshala alert emails. Internship
              Radar never sends, deletes, or modifies mail, and never contacts job
              sites directly.
            </p>
            {connected && data?.email ? (
              <p className="mt-3 font-mono text-xs text-muted-foreground">{data.email}</p>
            ) : null}
            {connected && data?.connectedAt ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Connected {new Date(data.connectedAt).toLocaleDateString()}
              </p>
            ) : null}
          </div>

          <div className="shrink-0">
            {connected ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => disconnectMutation.mutate()}
                disabled={disconnectMutation.isPending}
              >
                {disconnectMutation.isPending ? "Disconnecting..." : "Disconnect"}
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => connectMutation.mutate()}
                disabled={connectMutation.isPending || isLoading}
              >
                {connectMutation.isPending ? "Redirecting..." : "Connect Gmail"}
              </Button>
            )}
          </div>
        </div>
      </section>

      {connected ? (
        <section className="mt-6 rounded-xl border border-border bg-card p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-medium">Ingestion</h2>
              <p className="mt-2 max-w-prose text-sm text-muted-foreground">
                Runs automatically every 30 minutes. Only Internshala alerts are
                ingested today — the other platforms send no usable job alerts.
              </p>
              {ingestion.length === 0 ? (
                <p className="mt-3 text-xs text-muted-foreground">Not run yet.</p>
              ) : (
                <ul className="mt-3 space-y-1">
                  {ingestion.map((row) => (
                    <li key={row.platform} className="font-mono text-xs text-muted-foreground">
                      {row.platform}: {row.listingsIngested} ingested
                      {row.lastRunAt
                        ? ` · last run ${new Date(row.lastRunAt).toLocaleString()}`
                        : ""}
                      {row.lastRunStatus && row.lastRunStatus !== "ok"
                        ? ` · ${row.lastRunStatus}`
                        : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => pollMutation.mutate()}
                disabled={pollMutation.isPending}
              >
                {pollMutation.isPending ? "Polling..." : "Poll now"}
              </Button>
            </div>
          </div>
        </section>
      ) : null}
    </main>
  );
}
