import { useEffect, useMemo, useState } from "react";
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  PauseCircle,
  Clock,
  Activity,
  Zap,
  GitFork,
  Globe,
  ClipboardCheck,
} from "lucide-react";
import { apiRequest } from "../lib/api.ts";
import type { NodeRunRow, WorkflowRunRow } from "../types.ts";

interface RunsPageProps {
  initialWorkflowId?: string;
}

const STATUS_BADGE: Record<string, string> = {
  completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
  failed: "bg-rose-50 text-rose-700 border-rose-200",
  paused: "bg-violet-50 text-violet-700 border-violet-200",
  running: "bg-sky-50 text-sky-700 border-sky-200",
  pending: "bg-slate-100 text-slate-600 border-slate-200",
};

const NODE_DOT: Record<string, { bg: string; icon: typeof Zap }> = {
  trigger: { bg: "bg-emerald-50 text-emerald-600 border-emerald-200", icon: Zap },
  condition: { bg: "bg-amber-50 text-amber-600 border-amber-200", icon: GitFork },
  webhook: { bg: "bg-sky-50 text-sky-600 border-sky-200", icon: Globe },
  task: { bg: "bg-violet-50 text-violet-600 border-violet-200", icon: ClipboardCheck },
};

export default function RunsPage({ initialWorkflowId }: RunsPageProps) {
  const [runs, setRuns] = useState<WorkflowRunRow[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<{
    run: WorkflowRunRow;
    nodeRuns: NodeRunRow[];
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadRuns = async () => {
    setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (initialWorkflowId) params.set("workflowId", initialWorkflowId);
      if (statusFilter) params.set("status", statusFilter);
      const res = await apiRequest<{ runs: WorkflowRunRow[] }>(`/api/v1/runs?${params.toString()}`);
      setRuns(res.runs);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadRuns();
  }, [initialWorkflowId, statusFilter]);

  useEffect(() => {
    if (!selectedRunId) {
      setSelectedDetail(null);
      return;
    }
    apiRequest<{ run: WorkflowRunRow; nodeRuns: NodeRunRow[] }>(`/api/v1/runs/${selectedRunId}`).then(
      setSelectedDetail
    );
  }, [selectedRunId]);

  const counts = useMemo(() => {
    return {
      total: runs.length,
      completed: runs.filter((r) => r.status === "completed").length,
      paused: runs.filter((r) => r.status === "paused").length,
      failed: runs.filter((r) => r.status === "failed").length,
    };
  }, [runs]);

  const iconFor = (status: string) => {
    if (status === "completed") return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />;
    if (status === "failed") return <XCircle className="h-3.5 w-3.5 text-rose-600" />;
    if (status === "paused") return <PauseCircle className="h-3.5 w-3.5 text-violet-600" />;
    return <Clock className="h-3.5 w-3.5 text-sky-600" />;
  };

  return (
    <div className="p-8 max-w-7xl mx-auto space-y-6 fx-enter">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Run History</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Inspect trigger payloads, execution status, and step-by-step node outputs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
            {[
              { value: "", label: "All" },
              { value: "completed", label: "Completed" },
              { value: "paused", label: "Paused" },
              { value: "running", label: "Running" },
              { value: "failed", label: "Failed" },
            ].map((opt) => (
              <button
                key={opt.label}
                onClick={() => setStatusFilter(opt.value)}
                className={`px-3 py-1 text-[11px] font-semibold rounded-lg transition-colors ${
                  statusFilter === opt.value
                    ? "bg-slate-900 text-white"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button onClick={loadRuns} className="ui-btn-secondary">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Quick KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        {[
          { label: "Shown Runs", value: counts.total, color: "text-slate-900" },
          { label: "Completed", value: counts.completed, color: "text-emerald-700" },
          { label: "Paused on Task", value: counts.paused, color: "text-violet-700" },
          { label: "Failed", value: counts.failed, color: "text-rose-700" },
        ].map((k) => (
          <div key={k.label} className="ui-card-interactive px-4 py-3 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">{k.label}</span>
            <span className={`text-xl font-bold ${k.color}`}>{k.value}</span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Runs List */}
        <div className="lg:col-span-5 space-y-2.5">
          {runs.length === 0 ? (
            <div className="ui-card border-dashed p-10 text-center">
              <Activity className="h-7 w-7 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">No workflow runs</p>
              <p className="text-xs text-slate-400 mt-1">
                Trigger a published workflow to inspect executions here.
              </p>
            </div>
          ) : (
            runs.map((run) => {
              const selected = selectedRunId === run.id;
              return (
                <button
                  key={run.id}
                  onClick={() => setSelectedRunId(run.id)}
                  className={`w-full text-left ui-card-interactive p-4 ${
                    selected
                      ? "border-teal-500 ring-2 ring-teal-500/20 shadow-card-hover"
                      : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-slate-900 truncate">
                      {run.workflow_name}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-semibold border rounded-full inline-flex items-center gap-1 capitalize shrink-0 ${
                        STATUS_BADGE[run.status] ?? ""
                      }`}
                    >
                      {iconFor(run.status)}
                      {run.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        v{run.version_number}
                      </span>
                      <span className="capitalize">{run.trigger_mode}</span>
                    </span>
                    <span>{new Date(run.created_at).toLocaleString()}</span>
                  </div>
                  <p className="text-[10px] font-mono text-slate-400 mt-1.5 truncate">{run.id}</p>
                </button>
              );
            })
          )}
        </div>

        {/* Detail Inspector */}
        <div className="lg:col-span-7">
          {!selectedDetail ? (
            <div className="ui-card border-dashed p-16 text-center">
              <div className="h-12 w-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                <Activity className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-slate-700">Select a run to inspect</p>
              <p className="text-xs text-slate-400 mt-1">
                View trigger payload and step-by-step node execution outputs.
              </p>
            </div>
          ) : (
            <div className="ui-card fx-modal p-6 space-y-5">
              <div className="flex items-start justify-between border-b border-slate-100 pb-4 gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    {selectedDetail.run.workflow_name}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                    {selectedDetail.run.id} · pinned v{selectedDetail.run.version_number}
                  </p>
                </div>
                <span
                  className={`px-3 py-1 text-xs font-semibold border rounded-full inline-flex items-center gap-1.5 capitalize shrink-0 ${
                    STATUS_BADGE[selectedDetail.run.status] ?? ""
                  }`}
                >
                  {iconFor(selectedDetail.run.status)}
                  {selectedDetail.run.status}
                </span>
              </div>

              {selectedDetail.run.error_message && (
                <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-3.5">
                  <strong className="font-semibold">Execution Error:</strong>{" "}
                  {selectedDetail.run.error_message}
                </div>
              )}

              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400 mb-2">
                  Inbound Trigger Payload
                </h4>
                <pre className="text-[11px] font-mono bg-[#0B1120] text-emerald-300 p-4 rounded-xl overflow-auto max-h-44 border border-slate-800">
                  {JSON.stringify(selectedDetail.run.trigger_payload, null, 2)}
                </pre>
              </div>

              {/* Vertical Timeline */}
              <div>
                <h4 className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400 mb-3">
                  Execution Timeline ({selectedDetail.nodeRuns.length} step
                  {selectedDetail.nodeRuns.length === 1 ? "" : "s"})
                </h4>
                <div className="relative pl-9 space-y-3 before:content-[''] before:absolute before:left-[15px] before:top-3 before:bottom-3 before:w-[2px] before:bg-slate-200">
                  {selectedDetail.nodeRuns.map((nr) => {
                    const meta = NODE_DOT[nr.node_type] ?? {
                      bg: "bg-slate-100 text-slate-600 border-slate-200",
                      icon: Activity,
                    };
                    const StepIcon = meta.icon;
                    return (
                      <div key={nr.id} className="relative">
                        <span
                          className={`absolute -left-9 top-2.5 h-8 w-8 rounded-xl border flex items-center justify-center shadow-sm ${meta.bg}`}
                        >
                          <StepIcon className="h-3.5 w-3.5" />
                        </span>
                        <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800">
                              <span className="font-mono">{nr.node_id}</span>{" "}
                              <span className="font-medium text-slate-400 capitalize">
                                · {nr.node_type}
                              </span>
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[10px] font-semibold border rounded-full capitalize ${
                                STATUS_BADGE[nr.status] ?? ""
                              }`}
                            >
                              {nr.status}
                              {nr.attempt_count > 1 ? ` · ${nr.attempt_count}x` : ""}
                            </span>
                          </div>
                          {nr.error_message && (
                            <p className="text-xs text-rose-600 font-medium">{nr.error_message}</p>
                          )}
                          {nr.output_data !== null && nr.output_data !== undefined && (
                            <pre className="text-[10px] font-mono bg-white border border-slate-200 text-slate-700 p-2.5 rounded-lg overflow-auto max-h-40">
                              {JSON.stringify(nr.output_data, null, 2)}
                            </pre>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
