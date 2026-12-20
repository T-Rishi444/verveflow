import { useCallback, useEffect, useState } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import {
  ArrowLeft,
  Save,
  Rocket,
  Play,
  GitFork,
  Globe,
  ClipboardCheck,
  Trash2,
  Activity,
  Plus,
  X,
  CheckCircle2,
  AlertTriangle,
  History,
  Copy,
  Check,
  Sparkles,
  Undo2,
} from "lucide-react";
import type {
  ConditionOperator,
  EdgeBranch,
  HttpMethod,
  WorkflowGraph,
  WorkflowNode,
} from "@mint/shared";
import { apiRequest, ApiError } from "../lib/api.ts";
import type { TaskTypeRow, TenantUser, WorkflowSummary, WorkflowVersion } from "../types.ts";
import { workflowNodeTypes } from "../components/WorkflowNodes.tsx";
import BuilderAiDrawer from "../components/BuilderAiDrawer.tsx";

interface WorkflowBuilderPageProps {
  workflowId: string;
  onBack: () => void;
  onViewRuns: (workflowId: string) => void;
}

const OPERATORS: ConditionOperator[] = [
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
  "starts_with",
  "is_empty",
];

const HTTP_METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

function graphToFlow(graph: WorkflowGraph): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = graph.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    position: n.position ?? { x: 200, y: 100 },
    data: { workflowNode: n },
  }));

  const edges: Edge[] = graph.edges.map((e) => {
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
      data: { branch: e.branch },
    };
  });

  return { nodes, edges };
}

function flowToGraph(nodes: Node[], edges: Edge[]): WorkflowGraph {
  const wfNodes: WorkflowNode[] = nodes.map((n) => {
    const wn = (n.data as { workflowNode: WorkflowNode }).workflowNode;
    return {
      ...wn,
      id: n.id,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    };
  });

  const wfEdges = edges.map((e) => {
    const branch = ((e.sourceHandle || (e.data as { branch?: string })?.branch || "default") as EdgeBranch);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      branch,
    };
  });

  return { nodes: wfNodes, edges: wfEdges };
}

export default function WorkflowBuilderPage({ workflowId, onBack, onViewRuns }: WorkflowBuilderPageProps) {
  const [workflow, setWorkflow] = useState<WorkflowSummary | null>(null);
  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [taskTypes, setTaskTypes] = useState<TaskTypeRow[]>([]);
  const [users, setUsers] = useState<TenantUser[]>([]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string; details?: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // In-builder AI Assistant state + 1-click undo snapshot
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [previousGraph, setPreviousGraph] = useState<WorkflowGraph | null>(null);

  // Trigger test modal
  const [showTriggerModal, setShowTriggerModal] = useState(false);
  const [triggerPayload, setTriggerPayload] = useState('{\n  "email": "alice@acme.io",\n  "amount": 1500\n}');
  const [triggerMode, setTriggerMode] = useState<"async" | "sync">("sync");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [triggerResult, setTriggerResult] = useState<string | null>(null);
  const [triggering, setTriggering] = useState(false);

  const loadAll = useCallback(async () => {
    const [wfRes, ttRes, uRes] = await Promise.all([
      apiRequest<{ workflow: WorkflowSummary; versions: WorkflowVersion[] }>(`/api/v1/workflows/${workflowId}`),
      apiRequest<{ taskTypes: TaskTypeRow[] }>("/api/v1/task-types"),
      apiRequest<{ users: TenantUser[] }>("/api/v1/users"),
    ]);
    setWorkflow(wfRes.workflow);
    setVersions(wfRes.versions);
    setTaskTypes(ttRes.taskTypes);
    setUsers(uRes.users);

    const activeVersion =
      wfRes.versions.find((v) => v.id === wfRes.workflow.current_version_id) ?? wfRes.versions[0];
    if (activeVersion) {
      const f = graphToFlow(activeVersion.graph);
      setNodes(f.nodes);
      setEdges(f.edges);
    }
  }, [workflowId, setNodes, setEdges]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const onConnect = useCallback(
    (connection: Connection) => {
      const branch = (connection.sourceHandle || "default") as EdgeBranch;
      const color =
        branch === "true" || branch === "success"
          ? "#10b981"
          : branch === "false" || branch === "failure"
          ? "#f43f5e"
          : "#64748b";
      const newEdge: Edge = {
        ...connection,
        id: `e_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: branch === "default" ? undefined : branch,
        labelStyle: { fill: color, fontWeight: 700, fontSize: 10 },
        labelBgPadding: [6, 3],
        labelBgStyle: { fill: "#ffffff", stroke: color, strokeWidth: 0.75, fillOpacity: 0.95 },
        style: { stroke: color, strokeWidth: 2 },
        animated: true,
        data: { branch },
      };
      setEdges((eds) => addEdge(newEdge, eds));
    },
    [setEdges]
  );

  const addNode = (type: "condition" | "webhook" | "task") => {
    const id = `${type}_${Date.now().toString(36)}`;
    const position = { x: 240 + Math.round(Math.random() * 140), y: 180 + Math.round(Math.random() * 120) };

    let workflowNode: WorkflowNode;
    if (type === "condition") {
      workflowNode = {
        id,
        type: "condition",
        label: "New Condition",
        position,
        config: {
          combinator: "AND",
          rules: [{ left: "{{trigger.payload.amount}}", operator: ">=", right: 100 }],
        },
      };
    } else if (type === "webhook") {
      workflowNode = {
        id,
        type: "webhook",
        label: "Outbound Webhook",
        position,
        config: {
          method: "POST",
          url: "https://httpbin.org/post",
          headers: {},
          body: { email: "{{trigger.payload.email}}" },
          retryAttempts: 2,
          retryBackoffMs: 1000,
          timeoutMs: 10000,
          onFailure: "halt",
        },
      };
    } else {
      const defaultTaskType = taskTypes[0]?.id ?? "00000000-0000-0000-0000-000000000000";
      const defaultAssignee = users.find((u) => u.is_active)?.id ?? "00000000-0000-0000-0000-000000000000";
      workflowNode = {
        id,
        type: "task",
        label: "Review Task",
        position,
        config: {
          taskTypeId: defaultTaskType,
          title: "Review request for {{trigger.payload.email}}",
          description: "Please review and approve or reject.",
          assigneeMode: "static",
          assigneeId: defaultAssignee,
        },
      };
    }

    setNodes((nds) => [
      ...nds,
      {
        id,
        type,
        position,
        data: { workflowNode },
      },
    ]);
    setSelectedNodeId(id);
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const selectedWfNode = selectedNode
    ? (selectedNode.data as { workflowNode: WorkflowNode }).workflowNode
    : null;

  const updateSelectedWfNode = (updated: WorkflowNode) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === updated.id ? { ...n, data: { workflowNode: updated } } : n))
    );
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId || selectedWfNode?.type === "trigger") return;
    setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds) => eds.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const graph = flowToGraph(nodes, edges);
      await apiRequest(`/api/v1/workflows/${workflowId}/draft`, {
        method: "PUT",
        body: JSON.stringify({ graph }),
      });
      await loadAll();
      setStatusMsg({ type: "ok", text: "Draft saved successfully." });
    } catch (err) {
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to save draft" });
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    setStatusMsg(null);
    try {
      const graph = flowToGraph(nodes, edges);
      await apiRequest(`/api/v1/workflows/${workflowId}/draft`, {
        method: "PUT",
        body: JSON.stringify({ graph }),
      });
      const res = await apiRequest<{ version: WorkflowVersion }>(
        `/api/v1/workflows/${workflowId}/publish`,
        { method: "POST" }
      );
      await loadAll();
      setStatusMsg({ type: "ok", text: `Published immutable live version v${res.version.version_number}!` });
    } catch (err) {
      if (err instanceof ApiError && err.details && typeof err.details === "object") {
        const list = (err.details as { errors?: Array<{ message: string }> }).errors ?? [];
        setStatusMsg({
          type: "err",
          text: err.message,
          details: list.map((e) => e.message),
        });
      } else {
        setStatusMsg({ type: "err", text: err instanceof Error ? err.message : "Publish failed" });
      }
    } finally {
      setPublishing(false);
    }
  };

  const handleRollback = async (versionId: string) => {
    try {
      const res = await apiRequest<{ rolledBackTo: { version_number: number } }>(
        `/api/v1/workflows/${workflowId}/rollback/${versionId}`,
        { method: "POST" }
      );
      await loadAll();
      setStatusMsg({ type: "ok", text: `Rolled back live version to v${res.rolledBackTo.version_number}.` });
    } catch (err) {
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : "Rollback failed" });
    }
  };

  const handleRunTrigger = async () => {
    if (!workflow) return;
    setTriggerResult(null);
    setTriggering(true);
    try {
      const parsedPayload = JSON.parse(triggerPayload);
      const headers: Record<string, string> = {};
      if (idempotencyKey.trim()) headers["Idempotency-Key"] = idempotencyKey.trim();
      const res = await apiRequest(`${workflow.webhookUrl}?mode=${triggerMode}`, {
        method: "POST",
        headers,
        body: JSON.stringify(parsedPayload),
      });
      setTriggerResult(JSON.stringify(res, null, 2));
    } catch (err) {
      setTriggerResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTriggering(false);
    }
  };

  const publishedVer = versions.find((v) => v.id === workflow?.published_version_id);

  return (
    <div className="h-screen flex flex-col bg-[#F6F8FA]">
      {/* Top Toolbar */}
      <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 shadow-sm z-10">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 transition-colors"
            title="Back to workflows"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="h-6 w-px bg-slate-200" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 truncate">{workflow?.name ?? "Loading…"}</h2>
              {publishedVer ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Live v{publishedVer.version_number}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                  Draft
                </span>
              )}
            </div>
            {workflow?.webhookUrl && (
              <button
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}${workflow.webhookUrl}`);
                  setCopiedUrl(true);
                  setTimeout(() => setCopiedUrl(false), 1500);
                }}
                className="text-[11px] font-mono text-slate-400 hover:text-emerald-700 inline-flex items-center gap-1 truncate max-w-[340px]"
                title="Click to copy webhook URL"
              >
                <span className="truncate">{workflow.webhookUrl}</span>
                {copiedUrl ? <Check className="h-3 w-3 text-emerald-600 shrink-0" /> : <Copy className="h-3 w-3 shrink-0" />}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="relative flex items-center">
            <History className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <select
              className="text-xs font-medium border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              value=""
              onChange={(e) => {
                if (e.target.value) handleRollback(e.target.value);
              }}
            >
              <option value="">Versions ({versions.length})</option>
              {versions
                .filter((v) => v.is_published)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    Rollback to v{v.version_number}
                    {v.id === workflow?.published_version_id ? " (live)" : ""}
                  </option>
                ))}
            </select>
          </div>

          <button
            onClick={() => {
              setSelectedNodeId(null);
              setShowAiDrawer((v) => !v);
            }}
            className="ui-btn-ai py-1.5 px-3"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI Assist
          </button>

          <button onClick={() => onViewRuns(workflowId)} className="ui-btn-secondary py-1.5 px-3">
            <Activity className="h-3.5 w-3.5" />
            Runs
          </button>

          <button
            onClick={() => setShowTriggerModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-emerald-200 bg-emerald-50 text-emerald-700 rounded-xl hover:bg-emerald-100 transition-colors"
          >
            <Play className="h-3.5 w-3.5" />
            Test Trigger
          </button>

          <div className="h-6 w-px bg-slate-200 mx-0.5" />

          <button
            onClick={handleSaveDraft}
            disabled={saving}
            className="ui-btn-secondary py-1.5 px-3"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving…" : "Save Draft"}
          </button>

          <button
            onClick={handlePublish}
            disabled={publishing}
            className="ui-btn-primary py-1.5 px-3.5"
          >
            <Rocket className="h-3.5 w-3.5" />
            {publishing ? "Publishing…" : "Publish"}
          </button>
        </div>
      </div>

      {/* Status Banner */}
      {statusMsg && (
        <div
          className={`px-4 py-2.5 text-xs border-b flex items-start justify-between gap-4 ${
            statusMsg.type === "ok"
              ? "bg-emerald-50 text-emerald-900 border-emerald-200"
              : "bg-rose-50 text-rose-900 border-rose-200"
          }`}
        >
          <div className="flex items-start gap-2">
            {statusMsg.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="font-semibold">{statusMsg.text}</p>
              {statusMsg.details && statusMsg.details.length > 0 && (
                <ul className="list-disc pl-5 mt-1 space-y-0.5 text-rose-800">
                  {statusMsg.details.map((d, idx) => (
                    <li key={idx}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {previousGraph && statusMsg.type === "ok" && (
              <button
                onClick={() => {
                  const f = graphToFlow(previousGraph);
                  setNodes(f.nodes);
                  setEdges(f.edges);
                  setPreviousGraph(null);
                  setStatusMsg({ type: "ok", text: "Reverted AI edit back to your previous canvas state." });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Undo2 className="h-3 w-3" /> Revert AI Edit
              </button>
            )}
            <button onClick={() => setStatusMsg(null)} className="p-0.5 hover:bg-black/5 rounded">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Builder Area */}
      <div className="flex-1 flex min-h-0">
        {/* Left Node Palette */}
        <div className="w-56 bg-white border-r border-slate-200 p-4 flex flex-col justify-between shrink-0">
          <div className="space-y-2.5">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400 px-1">
              Add Nodes
            </p>
            <button
              onClick={() => addNode("condition")}
              className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 hover:border-amber-300 hover:bg-amber-50/60 hover:-translate-y-0.5 hover:shadow-card active:scale-[0.98] transition-all duration-200 group"
            >
              <span className="h-8 w-8 rounded-lg bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                <GitFork className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-800 group-hover:text-amber-800">Condition</p>
                <p className="text-[10px] text-slate-400">True / false branching</p>
              </div>
            </button>

            <button
              onClick={() => addNode("webhook")}
              className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/60 hover:-translate-y-0.5 hover:shadow-card active:scale-[0.98] transition-all duration-200 group"
            >
              <span className="h-8 w-8 rounded-lg bg-sky-50 border border-sky-200 text-sky-600 flex items-center justify-center shrink-0">
                <Globe className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-800 group-hover:text-sky-800">Webhook</p>
                <p className="text-[10px] text-slate-400">HTTP request & retries</p>
              </div>
            </button>

            <button
              onClick={() => addNode("task")}
              className="w-full text-left flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 hover:border-violet-300 hover:bg-violet-50/60 hover:-translate-y-0.5 hover:shadow-card active:scale-[0.98] transition-all duration-200 group"
            >
              <span className="h-8 w-8 rounded-lg bg-violet-50 border border-violet-200 text-violet-600 flex items-center justify-center shrink-0">
                <ClipboardCheck className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-800 group-hover:text-violet-800">Task</p>
                <p className="text-[10px] text-slate-400">Human approval pause</p>
              </div>
            </button>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-[10px] text-slate-500 space-y-1.5 leading-relaxed">
            <p className="font-bold text-slate-700 uppercase tracking-wider text-[9px]">Shortcuts & Syntax</p>
            <p>• Drag from bottom handles to connect branches.</p>
            <p>• Select edge/node + <kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono text-[9px]">Del</kbd> to remove.</p>
            <p>
              • Templates:{" "}
              <code className="bg-white border border-slate-200 px-1 py-0.5 rounded text-emerald-700 font-mono text-[9px]">
                {"{{trigger.payload.x}}"}
              </code>
            </p>
          </div>
        </div>

        {/* React Flow Canvas */}
        <div className="flex-1 bg-[#F4F6F9]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => {
              setShowAiDrawer(false);
              setSelectedNodeId(node.id);
            }}
            onPaneClick={() => setSelectedNodeId(null)}
            nodeTypes={workflowNodeTypes}
            fitView
            deleteKeyCode={["Backspace", "Delete"]}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#CBD5E1" />
            <Controls />
            <MiniMap
              pannable
              zoomable
              nodeColor={(n) => {
                if (n.type === "trigger") return "#10b981";
                if (n.type === "condition") return "#f59e0b";
                if (n.type === "webhook") return "#0ea5e9";
                if (n.type === "task") return "#8b5cf6";
                return "#94a3b8";
              }}
            />
          </ReactFlow>
        </div>

        {/* Right In-Builder AI Assistant Drawer */}
        {showAiDrawer && !selectedWfNode && (
          <BuilderAiDrawer
            currentGraph={flowToGraph(nodes, edges)}
            onClose={() => setShowAiDrawer(false)}
            onApplyGraph={(newGraph, summary) => {
              setPreviousGraph(flowToGraph(nodes, edges));
              const f = graphToFlow(newGraph);
              setNodes(f.nodes);
              setEdges(f.edges);
              setStatusMsg({
                type: "ok",
                text: `AI edit applied to canvas: ${summary} Click Save Draft or Publish when ready.`,
              });
            }}
          />
        )}

        {/* Right Node Configuration Panel */}
        {selectedWfNode && (
          <div className="fx-panel-right w-[340px] bg-white border-l border-slate-200 flex flex-col shrink-0 shadow-xl shadow-slate-900/5">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-slate-700">
                  {selectedWfNode.type} settings
                </span>
              </div>
              <div className="flex items-center gap-1">
                {selectedWfNode.type !== "trigger" && (
                  <button
                    onClick={deleteSelectedNode}
                    className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                    title="Delete node"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  onClick={() => setSelectedNodeId(null)}
                  className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="ui-label">Node ID</label>
                <input
                  disabled
                  value={selectedWfNode.id}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-500"
                />
              </div>

              <div>
                <label className="ui-label">Label</label>
                <input
                  value={selectedWfNode.label}
                  onChange={(e) => updateSelectedWfNode({ ...selectedWfNode, label: e.target.value })}
                  className="ui-input"
                />
              </div>

              {/* CONDITION CONFIG */}
              {selectedWfNode.type === "condition" && (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="ui-label">Logic Combinator</label>
                    <select
                      value={selectedWfNode.config.combinator}
                      onChange={(e) =>
                        updateSelectedWfNode({
                          ...selectedWfNode,
                          config: { ...selectedWfNode.config, combinator: e.target.value as "AND" | "OR" },
                        })
                      }
                      className="ui-input"
                    >
                      <option value="AND">AND — all rules must match</option>
                      <option value="OR">OR — any rule may match</option>
                    </select>
                  </div>

                  <div className="space-y-2.5">
                    <label className="ui-label mb-0">Rules</label>
                    {selectedWfNode.config.rules.map((rule, idx) => (
                      <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                        <input
                          value={rule.left}
                          spellCheck={false}
                          placeholder="{{trigger.payload.amount}}"
                          onChange={(e) => {
                            const rules = [...selectedWfNode.config.rules];
                            rules[idx] = { ...rule, left: e.target.value };
                            updateSelectedWfNode({ ...selectedWfNode, config: { ...selectedWfNode.config, rules } });
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                        />
                        <div className="flex gap-1.5">
                          <select
                            value={rule.operator}
                            onChange={(e) => {
                              const rules = [...selectedWfNode.config.rules];
                              rules[idx] = { ...rule, operator: e.target.value as ConditionOperator };
                              updateSelectedWfNode({ ...selectedWfNode, config: { ...selectedWfNode.config, rules } });
                            }}
                            className="px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                          >
                            {OPERATORS.map((op) => (
                              <option key={op} value={op}>{op}</option>
                            ))}
                          </select>
                          {rule.operator !== "is_empty" && (
                            <input
                              value={rule.right === undefined || rule.right === null ? "" : String(rule.right)}
                              placeholder="value"
                              onChange={(e) => {
                                const rules = [...selectedWfNode.config.rules];
                                rules[idx] = { ...rule, right: e.target.value };
                                updateSelectedWfNode({ ...selectedWfNode, config: { ...selectedWfNode.config, rules } });
                              }}
                              className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white min-w-0"
                            />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    onClick={() =>
                      updateSelectedWfNode({
                        ...selectedWfNode,
                        config: {
                          ...selectedWfNode.config,
                          rules: [
                            ...selectedWfNode.config.rules,
                            { left: "{{trigger.payload.field}}", operator: "==", right: "" },
                          ],
                        },
                      })
                    }
                    className="text-xs text-emerald-700 hover:text-emerald-800 font-semibold inline-flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add rule
                  </button>
                </div>
              )}

              {/* WEBHOOK CONFIG */}
              {selectedWfNode.type === "webhook" && (
                <div className="space-y-3.5 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="ui-label">Method</label>
                      <select
                        value={selectedWfNode.config.method}
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, method: e.target.value as HttpMethod },
                          })
                        }
                        className="ui-input font-mono font-semibold"
                      >
                        {HTTP_METHODS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="ui-label">On Failure</label>
                      <select
                        value={selectedWfNode.config.onFailure}
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, onFailure: e.target.value as "halt" | "branch" },
                          })
                        }
                        className="ui-input"
                      >
                        <option value="halt">Halt run</option>
                        <option value="branch">Route to failure branch</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="ui-label">URL</label>
                    <input
                      spellCheck={false}
                      value={selectedWfNode.config.url}
                      onChange={(e) =>
                        updateSelectedWfNode({
                          ...selectedWfNode,
                          config: { ...selectedWfNode.config, url: e.target.value },
                        })
                      }
                      className="ui-input font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="ui-label">Retries</label>
                      <input
                        type="number"
                        min={0}
                        max={5}
                        value={selectedWfNode.config.retryAttempts}
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, retryAttempts: Number(e.target.value) },
                          })
                        }
                        className="ui-input"
                      />
                    </div>
                    <div>
                      <label className="ui-label">Backoff (ms)</label>
                      <input
                        type="number"
                        min={100}
                        max={30000}
                        value={selectedWfNode.config.retryBackoffMs}
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, retryBackoffMs: Number(e.target.value) },
                          })
                        }
                        className="ui-input"
                      />
                    </div>
                    <div>
                      <label className="ui-label">Timeout</label>
                      <input
                        type="number"
                        min={500}
                        max={60000}
                        value={selectedWfNode.config.timeoutMs}
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, timeoutMs: Number(e.target.value) },
                          })
                        }
                        className="ui-input"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="ui-label">
                      Headers (JSON, supports {"{{...}}"})
                    </label>
                    <textarea
                      key={`${selectedWfNode.id}-headers`}
                      rows={3}
                      spellCheck={false}
                      placeholder='{"X-Source": "verveflow"}'
                      defaultValue={JSON.stringify(selectedWfNode.config.headers ?? {}, null, 2)}
                      onBlur={(e) => {
                        try {
                          const parsed = e.target.value.trim() ? JSON.parse(e.target.value) : {};
                          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                            updateSelectedWfNode({
                              ...selectedWfNode,
                              config: { ...selectedWfNode.config, headers: parsed as Record<string, string> },
                            });
                          }
                        } catch {
                          // ignore invalid JSON until fixed
                        }
                      }}
                      className="ui-input font-mono text-[11px] bg-slate-50/70"
                    />
                  </div>
                  <div>
                    <label className="ui-label">JSON Body</label>
                    <textarea
                      key={`${selectedWfNode.id}-body`}
                      rows={5}
                      spellCheck={false}
                      defaultValue={
                        selectedWfNode.config.body !== undefined
                          ? JSON.stringify(selectedWfNode.config.body, null, 2)
                          : ""
                      }
                      onBlur={(e) => {
                        try {
                          const parsed = e.target.value.trim() ? JSON.parse(e.target.value) : undefined;
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, body: parsed },
                          });
                        } catch {
                          // ignore invalid JSON until fixed
                        }
                      }}
                      className="ui-input font-mono text-[11px] bg-slate-50/70"
                    />
                  </div>
                </div>
              )}

              {/* TASK CONFIG */}
              {selectedWfNode.type === "task" && (
                <div className="space-y-3.5 pt-2 border-t border-slate-100">
                  <div>
                    <label className="ui-label">Task Type</label>
                    <select
                      value={selectedWfNode.config.taskTypeId}
                      onChange={(e) =>
                        updateSelectedWfNode({
                          ...selectedWfNode,
                          config: { ...selectedWfNode.config, taskTypeId: e.target.value },
                        })
                      }
                      className="ui-input"
                    >
                      {taskTypes.map((tt) => (
                        <option key={tt.id} value={tt.id}>{tt.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="ui-label">Task Title</label>
                    <input
                      spellCheck={false}
                      value={selectedWfNode.config.title}
                      onChange={(e) =>
                        updateSelectedWfNode({
                          ...selectedWfNode,
                          config: { ...selectedWfNode.config, title: e.target.value },
                        })
                      }
                      className="ui-input"
                    />
                  </div>
                  <div>
                    <label className="ui-label">Assignee Mode</label>
                    <select
                      value={selectedWfNode.config.assigneeMode}
                      onChange={(e) =>
                        updateSelectedWfNode({
                          ...selectedWfNode,
                          config: {
                            ...selectedWfNode.config,
                            assigneeMode: e.target.value as "static" | "template",
                          },
                        })
                      }
                      className="ui-input"
                    >
                      <option value="static">Select Tenant User</option>
                      <option value="template">Dynamic Template Variable</option>
                    </select>
                  </div>
                  {selectedWfNode.config.assigneeMode === "static" ? (
                    <div>
                      <label className="ui-label">Assignee</label>
                      <select
                        value={selectedWfNode.config.assigneeId ?? ""}
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, assigneeId: e.target.value },
                          })
                        }
                        className="ui-input"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({u.email}){!u.is_active ? " [deactivated]" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="ui-label">Assignee Template</label>
                      <input
                        spellCheck={false}
                        value={selectedWfNode.config.assigneeTemplate ?? ""}
                        placeholder="{{trigger.payload.reviewerId}}"
                        onChange={(e) =>
                          updateSelectedWfNode({
                            ...selectedWfNode,
                            config: { ...selectedWfNode.config, assigneeTemplate: e.target.value },
                          })
                        }
                        className="ui-input font-mono"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Test Trigger Modal */}
      {showTriggerModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[3px] flex items-center justify-center p-4 z-50">
          <div className="fx-modal bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="h-8 w-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Play className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Trigger Workflow via API</h3>
                  <p className="text-[11px] font-mono text-slate-400 truncate max-w-[340px]">
                    POST {workflow?.webhookUrl}
                  </p>
                </div>
              </div>
              <button onClick={() => setShowTriggerModal(false)} className="ui-btn-ghost p-1.5">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="ui-label">Execution Mode</label>
                  <select
                    value={triggerMode}
                    onChange={(e) => setTriggerMode(e.target.value as "async" | "sync")}
                    className="ui-input"
                  >
                    <option value="sync">Synchronous (wait)</option>
                    <option value="async">Asynchronous (runId)</option>
                  </select>
                </div>
                <div>
                  <label className="ui-label">Idempotency-Key</label>
                  <input
                    value={idempotencyKey}
                    spellCheck={false}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    placeholder="order-123 (optional)"
                    className="ui-input font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="ui-label">JSON Payload</label>
                <textarea
                  rows={5}
                  spellCheck={false}
                  value={triggerPayload}
                  onChange={(e) => setTriggerPayload(e.target.value)}
                  className="ui-input font-mono text-[11px] bg-slate-50/70"
                />
              </div>
              <button
                onClick={handleRunTrigger}
                disabled={triggering}
                className="w-full ui-btn-primary py-2.5"
              >
                <Play className="h-3.5 w-3.5" />
                {triggering ? "Executing…" : "Send Webhook Request"}
              </button>
              {triggerResult && (
                <pre className="text-[11px] font-mono bg-[#0B1120] text-emerald-300 p-4 rounded-xl overflow-auto max-h-56 border border-slate-800">
                  {triggerResult}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
