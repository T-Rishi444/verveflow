import { useState } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  type Node,
} from "@xyflow/react";
import {
  Sparkles,
  Send,
  RotateCcw,
  Rocket,
  FileEdit,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import type { WorkflowGraph } from "@mint/shared";
import { apiRequest } from "../lib/api.ts";
import { workflowNodeTypes } from "../components/WorkflowNodes.tsx";

interface AiCopilotPageProps {
  onBack: () => void;
  onAcceptedWorkflow: (workflowId: string) => void;
}

interface ChatEntry {
  role: "user" | "assistant";
  content: string;
  questions?: string[];
}

interface GeneratedProposal {
  name: string;
  description: string;
  graph: WorkflowGraph;
  validationErrors: Array<{ code: string; message: string }>;
}

const STARTER_PROMPTS = [
  "Build an order approval workflow",
  "When an order arrives via webhook, if amount >= 1000 assign an Order Approval task to Bob Reviewer, otherwise POST to https://httpbin.org/post. On approval or rejection POST to https://httpbin.org/post.",
];

function previewToFlow(graph: WorkflowGraph): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = (graph.nodes ?? []).map((n) => ({
    id: n.id,
    type: n.type,
    position: n.position ?? { x: 200, y: 100 },
    data: { workflowNode: n },
  }));

  const edges: Edge[] = (graph.edges ?? []).map((e) => {
    const color =
      e.branch === "true" || e.branch === "success"
        ? "#10b981"
        : e.branch === "false" || e.branch === "failure"
        ? "#f43f5e"
        : "#64748b";
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.branch,
      label: e.branch === "default" ? undefined : e.branch,
      labelStyle: { fill: color, fontWeight: 700, fontSize: 10 },
      labelBgPadding: [6, 3],
      labelBgStyle: { fill: "#ffffff", stroke: color, strokeWidth: 0.75, fillOpacity: 0.95 },
      style: { stroke: color, strokeWidth: 2 },
      animated: true,
    };
  });

  return { nodes, edges };
}

export default function AiCopilotPage({ onBack, onAcceptedWorkflow }: AiCopilotPageProps) {
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      role: "assistant",
      content:
        "Describe the automation you want in plain English. I only see your tenant's task types and active users, and I'll ask clarifying questions before generating a workflow graph.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<GeneratedProposal | null>(null);
  const [accepting, setAccepting] = useState(false);

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    const userText = input.trim();
    setInput("");
    setError(null);

    const nextMessages: ChatEntry[] = [...messages, { role: "user", content: userText }];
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
        workflowName?: string;
        workflowDescription?: string;
        graph?: WorkflowGraph;
        validationErrors?: Array<{ code: string; message: string }>;
      }>("/api/v1/ai/workflow-copilot", {
        method: "POST",
        body: JSON.stringify({
          messages: apiMessages,
          currentDraftGraph: proposal?.graph,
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
        setProposal({
          name: res.workflowName ?? "AI-Generated Workflow",
          description: res.workflowDescription ?? "",
          graph: res.graph,
          validationErrors: [],
        });
      } else if (res.mode === "invalid_graph" && res.graph) {
        setProposal({
          name: res.workflowName ?? "AI-Generated Workflow (Needs Fix)",
          description: res.workflowDescription ?? "",
          graph: res.graph,
          validationErrors: res.validationErrors ?? [],
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach AI Copilot");
    } finally {
      setLoading(false);
    }
  };

  const handleAccept = async (publishImmediately: boolean) => {
    if (!proposal || proposal.validationErrors.length > 0) return;
    setAccepting(true);
    setError(null);
    try {
      const res = await apiRequest<{ workflow: { id: string } }>("/api/v1/ai/accept-workflow", {
        method: "POST",
        body: JSON.stringify({
          name: proposal.name,
          description: proposal.description,
          graph: proposal.graph,
          publishImmediately,
        }),
      });
      onAcceptedWorkflow(res.workflow.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save workflow");
    } finally {
      setAccepting(false);
    }
  };

  const handleDiscard = () => {
    setProposal(null);
    setError(null);
    setMessages([
      {
        role: "assistant",
        content: "Proposal discarded. Describe a new automation you'd like to build.",
      },
    ]);
  };

  const flow = proposal ? previewToFlow(proposal.graph) : null;

  return (
    <div className="h-screen flex flex-col bg-[#F6F8FA]">
      {/* Top Bar */}
      <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 shadow-sm z-10">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 transition-colors"
            title="Back to workflows"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="h-6 w-px bg-slate-200" />
          <div className="flex items-center gap-2.5">
            <span className="h-8 w-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">AI Workflow Copilot</h2>
              <p className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                <ShieldCheck className="h-3 w-3 text-emerald-600" />
                Tenant-isolated generation · Human review required
              </p>
            </div>
          </div>
        </div>

        <button onClick={handleDiscard} className="ui-btn-secondary py-1.5 px-3">
          <RotateCcw className="h-3.5 w-3.5" /> Discard & Start Over
        </button>
      </div>

      {/* Split View */}
      <div className="flex-1 flex min-h-0">
        {/* Left: Chat */}
        <div className="w-[430px] bg-white border-r border-slate-200 flex flex-col shrink-0">
          <div className="flex-1 overflow-y-auto p-5 space-y-3.5">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`fx-enter rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  m.role === "user"
                    ? "bg-slate-900 text-white ml-10"
                    : "bg-slate-50 border border-slate-200 text-slate-800 mr-6"
                }`}
              >
                <p className="whitespace-pre-wrap">{m.content}</p>
                {m.questions && m.questions.length > 0 && (
                  <ul className="list-disc pl-4 mt-2.5 space-y-1.5 text-slate-700 font-medium">
                    {m.questions.map((q, qIdx) => (
                      <li key={qIdx}>{q}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            {messages.length === 1 && (
              <div className="space-y-2 pt-2">
                <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-slate-400 px-1">
                  Quick Examples
                </p>
                {STARTER_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setInput(p)}
                    className="w-full text-left text-[11px] leading-relaxed text-slate-600 bg-white border border-slate-200 hover:border-violet-300 hover:bg-violet-50/50 hover:-translate-y-0.5 hover:shadow-card active:scale-[0.99] rounded-xl px-3.5 py-2.5 transition-all duration-200"
                  >
                    &ldquo;{p}&rdquo;
                  </button>
                ))}
              </div>
            )}

            {loading && (
              <div className="bg-violet-50 border border-violet-200/60 text-violet-700 rounded-2xl px-4 py-3 text-xs font-medium mr-12 inline-flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                Designing workflow graph…
              </div>
            )}
            {error && (
              <div className="bg-rose-50 text-rose-700 border border-rose-200 rounded-xl px-3.5 py-2.5 text-xs font-medium">
                {error}
              </div>
            )}
          </div>

          <form onSubmit={sendMessage} className="p-3.5 border-t border-slate-200 bg-slate-50/60 flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                proposal
                  ? "Request modifications in plain English…"
                  : "Describe the workflow you want…"
              }
              className="flex-1 px-3.5 py-2.5 text-xs bg-white border border-slate-200 rounded-xl focus:ring-violet-500/20 focus:border-violet-500"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="ui-btn-ai px-3.5 py-2.5"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>

        {/* Right: Visual Preview */}
        <div className="flex-1 flex flex-col min-w-0">
          {!proposal || !flow ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-10 bg-[#F4F6F9]">
              <div className="h-12 w-12 rounded-xl bg-white border border-slate-200 text-slate-400 flex items-center justify-center mb-3 shadow-sm">
                <Sparkles className="h-5 w-5" />
              </div>
              <p className="text-base font-bold text-slate-800">Interactive Graph Preview</p>
              <p className="text-xs text-slate-500 max-w-sm mt-1.5 leading-relaxed">
                Answer the agent&apos;s clarifying questions in chat. Once complete, your validated DAG preview will render here before anything is saved.
              </p>
            </div>
          ) : (
            <>
              <div className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900 truncate">{proposal.name}</h3>
                    {proposal.validationErrors.length === 0 ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full">
                        <CheckCircle2 className="h-3 w-3" /> Valid DAG
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 rounded-full">
                        <AlertTriangle className="h-3 w-3" /> {proposal.validationErrors.length} error(s)
                      </span>
                    )}
                  </div>
                  {proposal.description && (
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{proposal.description}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    disabled={accepting || proposal.validationErrors.length > 0}
                    onClick={() => handleAccept(false)}
                    className="ui-btn-secondary py-1.5 px-3"
                  >
                    <FileEdit className="h-3.5 w-3.5" /> Accept as Draft
                  </button>
                  <button
                    disabled={accepting || proposal.validationErrors.length > 0}
                    onClick={() => handleAccept(true)}
                    className="ui-btn-primary py-1.5 px-3.5"
                  >
                    <Rocket className="h-3.5 w-3.5" /> Accept & Publish
                  </button>
                </div>
              </div>

              {proposal.validationErrors.length > 0 && (
                <div className="px-5 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-800">
                  <p className="font-semibold">This graph failed validation and cannot be saved until fixed:</p>
                  <ul className="list-disc pl-5 mt-1 space-y-0.5">
                    {proposal.validationErrors.map((err, i) => (
                      <li key={i}>{err.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex-1 bg-[#F4F6F9]">
                <ReactFlow
                  nodes={flow.nodes}
                  edges={flow.edges}
                  nodeTypes={workflowNodeTypes}
                  nodesDraggable={false}
                  nodesConnectable={false}
                  fitView
                >
                  <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#CBD5E1" />
                  <Controls />
                </ReactFlow>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
