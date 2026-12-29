import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { plainCheckReason, plainPrompt } from "@shared/coordinator-proof-integrity";
import { AlertCircle, CheckCircle, Clock, Play, XCircle, Hourglass, UserCheck, RefreshCw } from "lucide-react";

export type JobStatus = "waiting" | "running" | "finished" | "failed" | "awaiting_person" | "cancelled";

export interface CoordinatorAgentBacklog {
  agentId: string;
  displayName: string;
  psiChannel: string;
  band: string;
  cadenceMs: number | null;
  active: boolean;
  waiting: number;
  running: number;
  awaitingPerson: number;
  finished24h: number;
  failed24h: number;
  overdue: number;
  oldestWaitingSeconds: number | null;
  lastFinishedAt: string | null;
  avgDurationMs24h: number | null;
  behind: boolean;
  behindReason: "overdue_jobs" | "no_recent_finish" | null;
}

export interface CoordinatorSummary {
  generatedAt: string;
  totals: Record<JobStatus, number>;
  last24h: { finished: number; failed: number; avgDurationMs: number | null; p95DurationMs: number | null };
  agents: CoordinatorAgentBacklog[];
  behindAgents: string[];
}

interface JobRow {
  id: string;
  jobKey: string;
  kind: string;
  targetChannel: string;
  status: JobStatus;
  priority: number;
  attempts: number;
  maxAttempts: number;
  deadlineAt: string | null;
  durationMs: number | null;
  errorCode: string | null;
  personPrompt: string | null;
  updatedAt: string;
}

const fmtMs = (ms: number | null | undefined) =>
  ms == null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

const STATUS_STYLE: Record<JobStatus, string> = {
  waiting: "bg-yellow-500/15 text-yellow-300 border-yellow-500/30",
  running: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  finished: "bg-green-500/15 text-green-300 border-green-500/30",
  failed: "bg-red-500/15 text-red-300 border-red-500/30",
  awaiting_person: "bg-purple-500/15 text-purple-300 border-purple-500/30",
  cancelled: "bg-gray-500/15 text-gray-400 border-gray-500/30",
};

const STATUS_LABEL: Record<JobStatus, string> = {
  waiting: "Waiting", running: "Running", finished: "Finished", failed: "Failed",
  awaiting_person: "Needs a person", cancelled: "Cancelled",
};

export function CoordinatorJobStats({ summary }: { summary?: CoordinatorSummary }) {
  const t = summary?.totals;
  const items: { label: string; value: string | number; color: string; testId: string }[] = [
    { label: "Waiting", value: t?.waiting ?? "—", color: "text-yellow-300", testId: "jobs-waiting" },
    { label: "Running", value: t?.running ?? "—", color: "text-cyan-300", testId: "jobs-running" },
    { label: "Finished (24h)", value: summary?.last24h.finished ?? "—", color: "text-green-300", testId: "jobs-finished" },
    { label: "Failed (24h)", value: summary?.last24h.failed ?? "—", color: "text-red-300", testId: "jobs-failed" },
    { label: "Avg time (24h)", value: fmtMs(summary?.last24h.avgDurationMs), color: "text-purple-300", testId: "jobs-avg-time" },
    { label: "Agents behind", value: summary ? summary.behindAgents.length : "—",
      color: summary?.behindAgents.length ? "text-red-300" : "text-gray-200", testId: "jobs-behind" },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      {items.map(i => (
        <Card key={i.label} className="bg-gray-900/60 border-gray-700 p-3">
          <div className="text-xs text-gray-400 mb-1">{i.label}</div>
          <div className={`text-xl font-bold ${i.color}`} data-testid={i.testId}>{i.value}</div>
        </Card>
      ))}
    </div>
  );
}

export function CoordinatorJobsPanel({ summary, isOperator }: { summary?: CoordinatorSummary; isOperator: boolean }) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<JobStatus | "all">("all");

  const { data: jobs, refetch, isError } = useQuery<{ jobs: JobRow[] }>({
    queryKey: ["coordinator-jobs", filter],
    queryFn: async () => {
      const qs = filter === "all" ? "" : `?status=${filter}`;
      const r = await fetch(`/api/coordinator/jobs${qs}`, { credentials: "include" });
      if (!r.ok) throw new Error("Could not load jobs");
      return r.json();
    },
    enabled: isOperator,
    refetchInterval: 10_000,
  });

  const action = useMutation({
    mutationFn: async ({ id, kind }: { id: string; kind: "resume" | "cancel" }) => {
      const r = await fetch(`/api/coordinator/jobs/${id}/${kind}`, { method: "POST", credentials: "include" });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? "Action failed");
      return body;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["coordinator-jobs"] });
      qc.invalidateQueries({ queryKey: ["coordinator-summary"] });
    },
  });

  return (
    <div className="space-y-4">
      <Card className="bg-gray-900/60 border-gray-700 p-5">
        <h2 className="text-sm font-bold text-gray-200 flex items-center gap-2 mb-1">
          <Clock className="w-4 h-4 text-cyan-400" /> Agent backlog
        </h2>
        <p className="text-xs text-gray-500 mb-4">
          Each agent only picks up work addressed to its own Ψ channel. Agents carry out work; they never approve,
          sign, move money or publish. A step that needs a person waits here until someone acts.
        </p>
        {!summary ? (
          <div className="text-gray-500 text-sm text-center py-6">Job system numbers are not available yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="table-agent-backlog">
              <thead className="text-gray-400 text-left">
                <tr>
                  <th className="py-1 pr-3">Agent</th>
                  <th className="py-1 pr-3">Ψ channel</th>
                  <th className="py-1 pr-3 text-right">Waiting</th>
                  <th className="py-1 pr-3 text-right">Running</th>
                  <th className="py-1 pr-3 text-right">Needs a person</th>
                  <th className="py-1 pr-3 text-right">Finished 24h</th>
                  <th className="py-1 pr-3 text-right">Failed 24h</th>
                  <th className="py-1 pr-3 text-right">Avg time</th>
                  <th className="py-1">State</th>
                </tr>
              </thead>
              <tbody>
                {summary.agents.map(a => (
                  <tr key={a.agentId} className="border-t border-gray-800" data-testid={`row-agent-${a.agentId}`}>
                    <td className="py-1.5 pr-3 text-gray-200">{a.displayName}</td>
                    <td className="py-1.5 pr-3 font-mono text-cyan-300">{a.psiChannel}</td>
                    <td className="py-1.5 pr-3 text-right">{a.waiting}</td>
                    <td className="py-1.5 pr-3 text-right">{a.running}</td>
                    <td className="py-1.5 pr-3 text-right">{a.awaitingPerson}</td>
                    <td className="py-1.5 pr-3 text-right text-green-300">{a.finished24h}</td>
                    <td className="py-1.5 pr-3 text-right text-red-300">{a.failed24h}</td>
                    <td className="py-1.5 pr-3 text-right">{fmtMs(a.avgDurationMs24h)}</td>
                    <td className="py-1.5">
                      {!a.active ? (
                        <Badge className="bg-gray-500/15 text-gray-400 border-gray-500/30">Released</Badge>
                      ) : a.behind ? (
                        <Badge className="bg-red-500/15 text-red-300 border-red-500/30 flex items-center gap-1 w-fit">
                          <AlertCircle className="w-3 h-3" />
                          {a.behindReason === "overdue_jobs" ? "Behind: overdue work" : "Behind: no recent finish"}
                        </Badge>
                      ) : a.finished24h === 0 && a.waiting === 0 && a.running === 0 ? (
                        <Badge className="bg-gray-500/15 text-gray-400 border-gray-500/30">No work queued</Badge>
                      ) : (
                        <Badge className="bg-green-500/15 text-green-300 border-green-500/30 flex items-center gap-1 w-fit">
                          <CheckCircle className="w-3 h-3" /> On time
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="bg-gray-900/60 border-gray-700 p-5">
        <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
          <h2 className="text-sm font-bold text-gray-200 flex items-center gap-2">
            <Hourglass className="w-4 h-4 text-purple-400" /> Jobs
          </h2>
          {isOperator && (
            <div className="flex items-center gap-1 flex-wrap">
              {(["all", "awaiting_person", "waiting", "running", "failed", "finished"] as const).map(f => (
                <button
                  key={f}
                  data-testid={`filter-jobs-${f}`}
                  onClick={() => setFilter(f)}
                  className={`px-2 py-1 rounded text-xs ${filter === f ? "bg-cyan-500/20 text-cyan-300" : "text-gray-400 hover:text-gray-200"}`}
                >
                  {f === "all" ? "All" : STATUS_LABEL[f]}
                </button>
              ))}
              <Button onClick={() => refetch()} variant="outline" className="border-gray-600 text-gray-300 h-7 text-xs ml-1">
                <RefreshCw className="w-3 h-3" />
              </Button>
            </div>
          )}
        </div>

        {!isOperator ? (
          <div className="text-gray-500 text-sm text-center py-6" data-testid="jobs-signin-required">
            Sign in with an authorised account to see individual jobs and resume or cancel them.
          </div>
        ) : isError ? (
          <div className="text-red-300 text-sm text-center py-6">Could not load jobs.</div>
        ) : !jobs?.jobs.length ? (
          <div className="text-gray-500 text-sm text-center py-6">No jobs in this view.</div>
        ) : (
          <div className="space-y-1.5 max-h-[480px] overflow-y-auto">
            {jobs.jobs.map(j => (
              <div key={j.id} data-testid={`job-${j.id}`} className="p-2 bg-gray-800/40 rounded border border-gray-700/50 text-xs flex items-center gap-2 flex-wrap">
                <Badge className={STATUS_STYLE[j.status]}>{STATUS_LABEL[j.status]}</Badge>
                <span className="text-gray-200 font-mono">{j.kind}</span>
                <span className="text-cyan-300 font-mono">{j.targetChannel}</span>
                <span className="text-gray-500">P{j.priority} · try {j.attempts}/{j.maxAttempts} · {fmtMs(j.durationMs)}</span>
                {j.errorCode && <span className="text-red-300 font-mono">{j.errorCode}</span>}
                {j.personPrompt && <span className="text-purple-300 font-mono">{j.personPrompt}</span>}
                {(j.status === "failed" || j.status === "waiting") && j.errorCode && (
                  <span data-testid={`job-reason-${j.id}`} className="basis-full text-red-200">{plainCheckReason(j.errorCode)}</span>
                )}
                {j.status === "awaiting_person" && j.personPrompt && (
                  <span data-testid={`job-prompt-${j.id}`} className="basis-full text-purple-200">{plainPrompt(j.personPrompt)}</span>
                )}
                <span className="text-gray-600 ml-auto">{new Date(j.updatedAt).toLocaleString()}</span>
                {j.status === "awaiting_person" && (
                  <Button
                    data-testid={`button-resume-${j.id}`}
                    disabled={action.isPending}
                    onClick={() => action.mutate({ id: j.id, kind: "resume" })}
                    className="h-6 px-2 text-xs bg-purple-700 hover:bg-purple-600"
                  >
                    <UserCheck className="w-3 h-3 mr-1" /> Done, resume
                  </Button>
                )}
                {(j.status === "waiting" || j.status === "awaiting_person") && (
                  <Button
                    data-testid={`button-cancel-${j.id}`}
                    disabled={action.isPending}
                    variant="outline"
                    onClick={() => action.mutate({ id: j.id, kind: "cancel" })}
                    className="h-6 px-2 text-xs border-gray-600 text-gray-300"
                  >
                    <XCircle className="w-3 h-3 mr-1" /> Cancel
                  </Button>
                )}
                {j.status === "running" && <Play className="w-3 h-3 text-cyan-300" />}
              </div>
            ))}
          </div>
        )}
        {action.isError && <div className="mt-2 text-xs text-red-300">{(action.error as Error).message}</div>}
      </Card>
    </div>
  );
}
