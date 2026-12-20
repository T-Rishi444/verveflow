import React, { useEffect, useMemo, useState } from "react";
import {
  Plus,
  GitBranch,
  Copy,
  Archive,
  Trash2,
  Edit3,
  ArrowUpRight,
  Check,
  Sparkles,
  Search,
  Radio,
  FileEdit,
  Layers,
  X,
} from "lucide-react";
import { apiRequest } from "../lib/api.ts";
import type { WorkflowSummary } from "../types.ts";

interface WorkflowsPageProps {
  onOpenBuilder: (workflowId: string) => void;
  onOpenAiCopilot?: () => void;
}

export default function WorkflowsPage({ onOpenBuilder, onOpenAiCopilot }: WorkflowsPageProps) {
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "live" | "draft" | "archived">("all");

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ workflows: WorkflowSummary[] }>("/api/v1/workflows");
      setWorkflows(res.workflows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflows");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const stats = useMemo(() => {
    const live = workflows.filter((w) => w.published_version_number && w.status === "active").length;
    const draft = workflows.filter((w) => !w.published_version_number && w.status === "active").length;
    const archived = workflows.filter((w) => w.status === "archived").length;
    return { total: workflows.length, live, draft, archived };
  }, [workflows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (filter === "live" && !(wf.published_version_number && wf.status === "active")) return false;
      if (filter === "draft" && !(!wf.published_version_number && wf.status === "active")) return false;
      if (filter === "archived" && wf.status !== "archived") return false;
      if (!q) return true;
      return (
        wf.name.toLowerCase().includes(q) ||
        (wf.description ?? "").toLowerCase().includes(q) ||
        wf.id.toLowerCase().includes(q)
      );
    });
  }, [workflows, search, filter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiRequest<{ workflow: WorkflowSummary }>("/api/v1/workflows", {
        method: "POST",
        body: JSON.stringify({ name: newName.trim(), description: newDesc.trim() || undefined }),
      });
      setNewName("");
      setNewDesc("");
      setShowCreate(false);
      await load();
      onOpenBuilder(res.workflow.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow");
    } finally {
      setCreating(false);
    }
  };

  const handleDuplicate = async (id: string) => {
    await apiRequest(`/api/v1/workflows/${id}/duplicate`, { method: "POST" });
    await load();
  };

  const handleArchive = async (id: string) => {
    await apiRequest(`/api/v1/workflows/${id}/archive`, { method: "POST" });
    await load();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this workflow and all its versions and runs?")) return;
    await apiRequest(`/api/v1/workflows/${id}`, { method: "DELETE" });
    await load();
  };

  const handleRename = async (id: string) => {
    if (!editingName.trim()) return;
    await apiRequest(`/api/v1/workflows/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: editingName.trim() }),
    });
    setEditingId(null);
    await load();
  };

  const copyWebhook = (wf: WorkflowSummary) => {
    const url = `${window.location.origin}${wf.webhookUrl}`;
    navigator.clipboard.writeText(url);
    setCopiedId(wf.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-6 fx-enter">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Workflows</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Design, version, publish, and trigger automated directed graphs.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {onOpenAiCopilot && (
            <button onClick={onOpenAiCopilot} className="ui-btn-ai">
              <Sparkles className="h-3.5 w-3.5" />
              Build with AI
            </button>
          )}
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="ui-btn-primary"
          >
            <Plus className="h-3.5 w-3.5" />
            New Workflow
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {[
          { label: "Total Workflows", value: stats.total, icon: Layers, tone: "bg-slate-100 text-slate-600" },
          { label: "Published Live", value: stats.live, icon: Radio, tone: "bg-emerald-50 text-emerald-600" },
          { label: "Draft Only", value: stats.draft, icon: FileEdit, tone: "bg-amber-50 text-amber-600" },
          { label: "Archived", value: stats.archived, icon: Archive, tone: "bg-slate-100 text-slate-500" },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className="ui-card px-4 py-3.5 flex items-center gap-3">
              <div className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${s.tone}`}>
                <Icon className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xl font-bold text-slate-900 leading-none">{s.value}</p>
                <p className="text-[11px] text-slate-500 mt-1">{s.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Collapsible Create Form */}
      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="ui-card fx-modal p-5 border-teal-200 ring-1 ring-teal-500/15 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Create New Workflow</h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="ui-btn-ghost p-1"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label className="ui-label">Workflow Name</label>
              <input
                type="text"
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. High-Value Order Approval"
                className="ui-input"
              />
            </div>
            <div>
              <label className="ui-label">Description (optional)</label>
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Checks order amount, notifies webhook, assigns review task"
                className="ui-input"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="ui-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating || !newName.trim()}
              className="ui-btn-primary"
            >
              <Plus className="h-3.5 w-3.5" />
              {creating ? "Creating…" : "Create & Open Builder"}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search workflows by name or ID…"
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl shadow-sm"
          />
        </div>
        <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
          {(["all", "live", "draft", "archived"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setFilter(tab)}
              className={`px-3 py-1 text-[11px] font-semibold rounded-lg capitalize transition-colors ${
                filter === tab
                  ? "bg-slate-900 text-white"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="ui-skeleton h-44 border border-slate-200/60" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="ui-card border-dashed p-14 text-center">
          <div className="h-12 w-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
            <GitBranch className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-slate-700">
            {workflows.length === 0 ? "No workflows yet" : "No matching workflows"}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {workflows.length === 0
              ? "Click New Workflow or Build with AI to create your first automation."
              : "Try clearing your search or switching the status filter."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((wf) => (
            <div
              key={wf.id}
              className="group ui-card-interactive p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  {editingId === wf.id ? (
                    <div className="flex items-center gap-2 flex-1">
                      <input
                        value={editingName}
                        autoFocus
                        onChange={(e) => setEditingName(e.target.value)}
                        className="flex-1 px-2.5 py-1 text-xs border border-slate-300 rounded-lg"
                      />
                      <button
                        onClick={() => handleRename(wf.id)}
                        className="text-xs font-semibold px-2.5 py-1 bg-emerald-600 text-white rounded-lg"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="text-xs px-2 py-1 border border-slate-200 rounded-lg text-slate-600"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <button
                        onClick={() => onOpenBuilder(wf.id)}
                        className="text-left text-[15px] font-bold text-slate-900 group-hover:text-emerald-700 transition-colors truncate block"
                      >
                        {wf.name}
                      </button>
                      {wf.description && (
                        <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                          {wf.description}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 shrink-0">
                    {wf.published_version_number ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        Live v{wf.published_version_number}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 rounded-full">
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                        Draft
                      </span>
                    )}
                    {wf.status === "archived" && (
                      <span className="px-2 py-1 text-[10px] font-semibold bg-slate-100 text-slate-600 rounded-full">
                        Archived
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px] bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100/70 text-emerald-800 text-[9px] font-bold tracking-wider uppercase shrink-0">
                    POST
                  </span>
                  <span className="font-mono text-slate-600 truncate flex-1">{wf.webhookUrl}</span>
                  <button
                    onClick={() => copyWebhook(wf)}
                    className="text-slate-400 hover:text-emerald-600 inline-flex items-center gap-1 shrink-0 transition-colors"
                    title="Copy webhook URL"
                  >
                    {copiedId === wf.id ? (
                      <span className="text-[10px] font-semibold text-emerald-600 inline-flex items-center gap-0.5">
                        <Check className="h-3 w-3" /> Copied
                      </span>
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <button
                  onClick={() => onOpenBuilder(wf.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 transition-colors"
                >
                  Open Builder
                  <ArrowUpRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => {
                      setEditingId(wf.id);
                      setEditingName(wf.name);
                    }}
                    className="ui-btn-ghost p-1.5"
                    title="Rename"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => handleDuplicate(wf.id)}
                    className="ui-btn-ghost p-1.5"
                    title="Duplicate"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  {wf.status === "active" && (
                    <button
                      onClick={() => handleArchive(wf.id)}
                      className="p-1.5 text-slate-400 hover:text-amber-600 rounded-lg hover:bg-amber-50 transition-colors"
                      title="Archive"
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(wf.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                    title="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
