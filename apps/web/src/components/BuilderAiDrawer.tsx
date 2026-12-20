import { useMemo, useState } from "react";
import {
  Sparkles,
  Send,
  X,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Wand2,
  Plus,
  Minus,
  Pencil,
  Info,
} from "lucide-react";
import type { WorkflowGraph, WorkflowNode } from "@mint/shared";
import { apiRequest } from "../lib/api.ts";

interface BuilderAiDrawerProps {
  currentGraph: WorkflowGraph;
  onApplyGraph: (newGraph: WorkflowGraph, summary: string) => void;
  onClose: () => void;
}

interface ChatEntry {
  role: "user" | "assistant";
  content: string;
  questions?: string[];
}

interface PendingEdit {
  graph: WorkflowGraph;
  summary: string;
  validationErrors: Array<{ code: string; message: string }>;
}

interface FieldChange {
  field: string;
  before: string;
  after: string;
}

interface GraphDiff {
  addedNodes: WorkflowNode[];
  removedNodes: WorkflowNode[];
  modifiedNodes: Array<{
    nodeId: string;
    label: string;
    type: WorkflowNode["type"];
    changes: FieldChange[];
  }>;
  addedEdges: string[];
  removedEdges: string[];
  totalChanges: number;
}

function fmtValue(val: unknown): string {
  if (val === undefined || val === null || val === "") return "(empty)";
  if (typeof val === "string") return val.length > 60 ? `${val.slice(0, 57)}…` : val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  const s = JSON.stringify(val);
  return s.length > 72 ? `${s.slice(0, 69)}…` : s;
}

function diffNodeConfigs(before: WorkflowNode, after: WorkflowNode): FieldChange[] {
  const changes: FieldChange[] = [];
  if (before.label !== after.label) {
    changes.push({ field: "label", before: before.label, after: after.label });
  }
  if (before.type !== after.type) {
    changes.push({ field: "type", before: before.type, after: after.type });
    return changes;
  }

  if (before.type === "condition" && after.type === "condition") {
    if (before.config.combinator !== after.config.combinator) {
      changes.push({
        field: "combinator",
        before: before.config.combinator,
        after: after.config.combinator,
      });
    }
    const maxLen = Math.max(before.config.rules.length, after.config.rules.length);
    for (let i = 0; i < maxLen; i++) {
      const br = before.config.rules[i];
      const ar = after.config.rules[i];
      const bStr = br ? `${br.left} ${br.operator} ${br.right ?? ""}`.trim() : "(none)";
      const aStr = ar ? `${ar.left} ${ar.operator} ${ar.right ?? ""}`.trim() : "(none)";
      if (bStr !== aStr) {
        changes.push({ field: `rule #${i + 1}`, before: bStr, after: aStr });
      }
    }
    return changes;
  }

  // Generic config field-by-field diff for trigger, webhook, task
  const bCfg = before.config as Record<string, unknown>;
  const aCfg = after.config as Record<string, unknown>;
  const keys = new Set([...Object.keys(bCfg), ...Object.keys(aCfg)]);
  for (const k of keys) {
    if (JSON.stringify(bCfg[k]) !== JSON.stringify(aCfg[k])) {
      changes.push({
        field: k,
        before: fmtValue(bCfg[k]),
        after: fmtValue(aCfg[k]),
      });
    }
  }
  return changes;
}

function computeGraphDiff(before: WorkflowGraph, after: WorkflowGraph): GraphDiff {
  const beforeNodes = new Map(before.nodes.map((n) => [n.id, n]));
  const afterNodes = new Map(after.nodes.map((n) => [n.id, n]));

  const addedNodes: WorkflowNode[] = [];
  const removedNodes: WorkflowNode[] = [];
  const modifiedNodes: GraphDiff["modifiedNodes"] = [];

  for (const n of after.nodes) {
    const prev = beforeNodes.get(n.id);
    if (!prev) {
      addedNodes.push(n);
    } else {
      const changes = diffNodeConfigs(prev, n);
      if (changes.length > 0) {
        modifiedNodes.push({ nodeId: n.id, label: n.label, type: n.type, changes });
      }
    }
  }

  for (const n of before.nodes) {
    if (!afterNodes.has(n.id)) {
      removedNodes.push(n);
    }
  }

  const edgeKey = (e: { source: string; target: string; branch: string }) =>
    `${e.source} → ${e.target} (${e.branch})`;
  const beforeEdgeSet = new Set(before.edges.map(edgeKey));
  const afterEdgeSet = new Set(after.edges.map(edgeKey));

  const addedEdges = [...afterEdgeSet].filter((k) => !beforeEdgeSet.has(k));
  const removedEdges = [...beforeEdgeSet].filter((k) => !afterEdgeSet.has(k));

  const totalChanges =
    addedNodes.length +
    removedNodes.length +
    modifiedNodes.length +
    addedEdges.length +
    removedEdges.length;

  return {
    addedNodes,
    removedNodes,
    modifiedNodes,
    addedEdges,
    removedEdges,
    totalChanges,
  };
}

const QUICK_EDIT_PROMPTS = [
  "Add a condition checking if {{trigger.payload.amount}} >= 1000",
  "Add a POST webhook to https://httpbin.org/post at the end",
  "Add a manual review task for high-value orders",
];

export default function BuilderAiDrawer({
  currentGraph,
  onApplyGraph,
  onClose,
}: BuilderAiDrawerProps) {
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      role: "assistant",
      content:
        "I can edit or extend your current workflow directly on this canvas. Tell me what node, condition, webhook, or task you'd like to add or modify.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingEdit | null>(null);

  const sendMessage = async (e?: React.FormEvent, overrideText?: string) => {
    e?.preventDefault();
    const text = (overrideText ?? input).trim();
    if (!text || loading) return;

    setInput("");
    setError(null);

    const nextMessages: ChatEntry[] = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    setLoading(true);

    try {
      const apiMessages = nextMessages
        .slice(1)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await apiRequest<{
        mode: "clarify" | "workflow" | "invalid_graph";
        message: string;
        questions?: string[];
        graph?: WorkflowGraph;
        validationErrors?: Array<{ code: string; message: string }>;
      }>("/api/v1/ai/workflow-copilot", {
        method: "POST",
        body: JSON.stringify({
          messages: apiMessages,
          currentDraftGraph: pending?.graph ?? currentGraph,
        }),
      });

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.message,
          questions: res.mode === "clarify" ? res.questions : undefined,
        },
      ]);

      if (res.mode === "workflow" && res.graph) {
        setPending({
          graph: res.graph,
          summary: res.message,
          validationErrors: [],
        });
      } else if (res.mode === "invalid_graph" && res.graph) {
        setPending({
          graph: res.graph,
          summary: res.message,
          validationErrors: res.validationErrors ?? [],
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach AI Copilot");
    } finally {
      setLoading(false);
    }
  };

  const resetChat = () => {
    setPending(null);
    setError(null);
    setMessages([
      {
        role: "assistant",
        content: "Chat cleared. Tell me what change you'd like to make to your current canvas.",
      },
    ]);
  };

  const diff = useMemo(
    () => (pending ? computeGraphDiff(currentGraph, pending.graph) : null),
    [currentGraph, pending]
  );

  return (
    <div className="fx-panel-right w-[400px] bg-white border-l border-slate-200 flex flex-col shrink-0 shadow-2xl shadow-slate-900/10 z-20">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="h-7 w-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900 leading-tight">AI Canvas Assistant</p>
            <p className="text-[10px] text-slate-500 truncate">
              Context: {currentGraph.nodes.length} node{currentGraph.nodes.length === 1 ? "" : "s"} ·{" "}
              {currentGraph.edges.length} edge{currentGraph.edges.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={resetChat}
            className="ui-btn-ghost p-1.5"
            title="Reset chat"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ui-btn-ghost p-1.5"
            title="Close AI Assistant"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`fx-enter rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
              m.role === "user"
                ? "bg-slate-900 text-white ml-8"
                : "bg-slate-50 border border-slate-200 text-slate-800 mr-4"
            }`}
          >
            <p className="whitespace-pre-wrap">{m.content}</p>
            {m.questions && m.questions.length > 0 && (
              <ul className="list-disc pl-4 mt-2 space-y-1 text-slate-700 font-medium">
                {m.questions.map((q, qIdx) => (
                  <li key={qIdx}>{q}</li>
                ))}
              </ul>
            )}
          </div>
        ))}

        {messages.length === 1 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-400 px-1">
              Quick Actions
            </p>
            {QUICK_EDIT_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setInput(p)}
                className="w-full text-left text-[11px] text-slate-600 bg-white border border-slate-200 hover:border-violet-300 hover:bg-violet-50/50 rounded-xl px-3 py-2 transition-all hover:-translate-y-0.5 hover:shadow-card"
              >
                &ldquo;{p}&rdquo;
              </button>
            ))}
          </div>
        )}

        {loading && (
          <div className="bg-violet-50 border border-violet-200/70 text-violet-700 rounded-2xl px-3.5 py-2.5 text-xs font-medium mr-10 inline-flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 animate-pulse" />
            Updating workflow graph…
          </div>
        )}

        {error && (
          <div className="bg-rose-50 text-rose-700 border border-rose-200 rounded-xl px-3 py-2 text-xs font-medium">
            {error}
          </div>
        )}

        {/* Proposed Graph Diff Preview Card */}
        {pending && diff && (
          <div
            className={`fx-modal rounded-2xl border p-3.5 space-y-3 ${
              pending.validationErrors.length > 0
                ? "bg-rose-50/60 border-rose-200"
                : diff.totalChanges === 0
                ? "bg-slate-50 border-slate-200"
                : "bg-white border-teal-200 ring-1 ring-teal-500/15 shadow-sm"
            }`}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2">
              {pending.validationErrors.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-800">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                  {pending.validationErrors.length} validation error(s)
                </span>
              ) : diff.totalChanges === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                  <Info className="h-3.5 w-3.5 text-slate-400" />
                  No changes vs current canvas
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Review {diff.totalChanges} change{diff.totalChanges === 1 ? "" : "s"}
                </span>
              )}
              <span className="text-[10px] font-mono text-slate-500">
                {diff.addedNodes.length > 0 && (
                  <span className="text-emerald-700 mr-1.5">+{diff.addedNodes.length}n</span>
                )}
                {diff.removedNodes.length > 0 && (
                  <span className="text-rose-700 mr-1.5">-{diff.removedNodes.length}n</span>
                )}
                {diff.modifiedNodes.length > 0 && (
                  <span className="text-amber-700 mr-1.5">~{diff.modifiedNodes.length}n</span>
                )}
                {(diff.addedEdges.length > 0 || diff.removedEdges.length > 0) && (
                  <span className="text-slate-500">
                    {diff.addedEdges.length > 0 ? `+${diff.addedEdges.length}e` : ""}
                    {diff.removedEdges.length > 0 ? ` -${diff.removedEdges.length}e` : ""}
                  </span>
                )}
              </span>
            </div>

            {/* Validation Errors */}
            {pending.validationErrors.length > 0 && (
              <ul className="list-disc pl-4 text-[11px] text-rose-700 space-y-0.5">
                {pending.validationErrors.map((err, i) => (
                  <li key={i}>{err.message}</li>
                ))}
              </ul>
            )}

            {/* Exact Before → After Diff Breakdown */}
            {diff.totalChanges > 0 && (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                {/* Modified Nodes */}
                {diff.modifiedNodes.map((m) => (
                  <div
                    key={m.nodeId}
                    className="rounded-xl bg-amber-50/70 border border-amber-200/80 p-2.5 space-y-1.5"
                  >
                    <p className="text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
                      <Pencil className="h-3 w-3 text-amber-600 shrink-0" />
                      <span className="truncate">{m.label}</span>
                      <span className="font-mono text-[9px] font-medium text-amber-700/80 uppercase">
                        {m.type}
                      </span>
                    </p>
                    <div className="space-y-1">
                      {m.changes.map((ch, idx) => (
                        <div key={idx} className="text-[10px] font-mono leading-snug space-y-0.5">
                          <span className="font-semibold text-slate-600">{ch.field}:</span>
                          <div className="pl-2 border-l-2 border-rose-300 text-rose-700 break-all">
                            − {ch.before}
                          </div>
                          <div className="pl-2 border-l-2 border-emerald-400 text-emerald-800 break-all">
                            + {ch.after}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                {/* Added Nodes */}
                {diff.addedNodes.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-semibold text-emerald-900 inline-flex items-center gap-1.5 truncate">
                      <Plus className="h-3 w-3 text-emerald-600 shrink-0" />
                      {n.label}
                    </span>
                    <span className="font-mono text-[9px] font-semibold uppercase text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                      {n.type}
                    </span>
                  </div>
                ))}

                {/* Removed Nodes */}
                {diff.removedNodes.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-xl bg-rose-50/70 border border-rose-200/80 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-semibold text-rose-900 line-through inline-flex items-center gap-1.5 truncate">
                      <Minus className="h-3 w-3 text-rose-600 shrink-0" />
                      {n.label}
                    </span>
                    <span className="font-mono text-[9px] font-semibold uppercase text-rose-700 bg-rose-100 px-1.5 py-0.5 rounded">
                      {n.type}
                    </span>
                  </div>
                ))}

                {/* Added / Removed Edges */}
                {diff.addedEdges.map((ek) => (
                  <div
                    key={`add-${ek}`}
                    className="text-[10px] font-mono text-emerald-800 bg-emerald-50/50 border border-emerald-200/60 rounded-lg px-2 py-1 truncate"
                  >
                    + edge: {ek}
                  </div>
                ))}
                {diff.removedEdges.map((ek) => (
                  <div
                    key={`rm-${ek}`}
                    className="text-[10px] font-mono text-rose-700 bg-rose-50/50 border border-rose-200/60 rounded-lg px-2 py-1 truncate line-through"
                  >
                    − edge: {ek}
                  </div>
                ))}
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={pending.validationErrors.length > 0 || diff.totalChanges === 0}
                onClick={() => {
                  onApplyGraph(pending.graph, pending.summary);
                  setPending(null);
                }}
                className="flex-1 ui-btn-primary py-2 text-[11px]"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Apply to Canvas
              </button>
              <button
                type="button"
                onClick={() => setPending(null)}
                className="ui-btn-secondary py-2 px-3 text-[11px]"
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <form onSubmit={sendMessage} className="p-3 border-t border-slate-200 bg-slate-50/70 flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask AI to add or edit nodes…"
          className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:ring-violet-500/20 focus:border-violet-500"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="ui-btn-ai px-3 py-2"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
