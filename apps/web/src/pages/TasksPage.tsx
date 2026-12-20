import { useEffect, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  UserCheck,
  AlertTriangle,
  ClipboardCheck,
  User,
} from "lucide-react";
import type { TaskField } from "@mint/shared";
import { apiRequest } from "../lib/api.ts";
import type { SessionUser, TaskRow, TenantUser } from "../types.ts";

interface TasksPageProps {
  user: SessionUser;
  initialTaskId?: string | null;
}

export default function TasksPage({ user, initialTaskId }: TasksPageProps) {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [users, setUsers] = useState<TenantUser[]>([]);
  const [scope, setScope] = useState<"mine" | "all">(user.role === "admin" ? "all" : "mine");
  const [selectedTask, setSelectedTask] = useState<TaskRow | null>(null);
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [reassignUserId, setReassignUserId] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const load = async () => {
    const [tRes, uRes] = await Promise.all([
      apiRequest<{ tasks: TaskRow[] }>(`/api/v1/tasks?scope=${scope}`),
      apiRequest<{ users: TenantUser[] }>("/api/v1/users"),
    ]);
    setTasks(tRes.tasks);
    setUsers(uRes.users);
  };

  useEffect(() => {
    load();
  }, [scope]);

  useEffect(() => {
    if (!initialTaskId || tasks.length === 0) return;
    const match = tasks.find((t) => t.id === initialTaskId);
    if (match) {
      openTask(match);
    }
  }, [initialTaskId, tasks]);

  const openTask = (task: TaskRow) => {
    setSelectedTask(task);
    setMsg(null);
    const defaults: Record<string, unknown> = { ...(task.form_data ?? {}) };
    for (const f of task.task_type_fields ?? []) {
      if (defaults[f.key] === undefined && f.defaultValue !== undefined) {
        defaults[f.key] = f.defaultValue;
      }
    }
    setFormData(defaults);
    setReassignUserId(users.find((u) => u.is_active && u.id !== task.assignee_id)?.id ?? "");
  };

  const handleAction = async (outcome: "completed" | "rejected") => {
    if (!selectedTask) return;
    setMsg(null);
    try {
      await apiRequest(`/api/v1/tasks/${selectedTask.id}/complete`, {
        method: "POST",
        body: JSON.stringify({ outcome, formData }),
      });
      setMsg({ type: "ok", text: `Task marked ${outcome}! Workflow queued to resume.` });
      await load();
      setSelectedTask((prev) => (prev ? { ...prev, status: outcome, form_data: formData } : null));
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Failed to submit task" });
    }
  };

  const handleReassign = async () => {
    if (!selectedTask || !reassignUserId) return;
    setMsg(null);
    try {
      await apiRequest(`/api/v1/tasks/${selectedTask.id}/reassign`, {
        method: "POST",
        body: JSON.stringify({ newAssigneeId: reassignUserId }),
      });
      setMsg({ type: "ok", text: "Task reassigned successfully!" });
      await load();
      setSelectedTask(null);
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Reassign failed" });
    }
  };

  const renderField = (field: TaskField) => {
    const val = formData[field.key];
    const disabled = selectedTask?.status !== "pending";

    switch (field.type) {
      case "number":
        return (
          <input
            type="number"
            disabled={disabled}
            value={val === undefined || val === null ? "" : String(val)}
            onChange={(e) =>
              setFormData({
                ...formData,
                [field.key]: e.target.value === "" ? "" : Number(e.target.value),
              })
            }
            className="ui-input py-2.5 disabled:bg-slate-50 disabled:text-slate-500"
          />
        );
      case "date":
        return (
          <input
            type="date"
            disabled={disabled}
            value={String(val ?? "")}
            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
            className="ui-input py-2.5 disabled:bg-slate-50 disabled:text-slate-500"
          />
        );
      case "single_select":
        return (
          <select
            disabled={disabled}
            value={String(val ?? "")}
            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
            className="ui-input py-2.5 disabled:bg-slate-50 disabled:text-slate-500"
          >
            <option value="">Select an option…</option>
            {(field.options ?? []).map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        );
      case "multi_select": {
        const arr = Array.isArray(val) ? (val as string[]) : [];
        return (
          <div className="flex flex-wrap gap-2">
            {(field.options ?? []).map((opt) => {
              const checked = arr.includes(opt);
              return (
                <label
                  key={opt}
                  className={`inline-flex items-center gap-2 text-xs font-medium border px-3 py-1.5 rounded-xl cursor-pointer transition-colors ${
                    checked
                      ? "bg-violet-50 border-violet-300 text-violet-800"
                      : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={checked}
                    className="accent-violet-600"
                    onChange={(e) => {
                      const next = e.target.checked ? [...arr, opt] : arr.filter((x) => x !== opt);
                      setFormData({ ...formData, [field.key]: next });
                    }}
                  />
                  {opt}
                </label>
              );
            })}
          </div>
        );
      }
      case "user_picker":
        return (
          <select
            disabled={disabled}
            value={String(val ?? "")}
            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
            className="ui-input py-2.5 disabled:bg-slate-50 disabled:text-slate-500"
          >
            <option value="">Pick a user…</option>
            {users
              .filter((u) => u.is_active)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
          </select>
        );
      case "file_upload":
        return (
          <input
            type="text"
            disabled={disabled}
            placeholder="Attachment reference or URL"
            value={String(val ?? "")}
            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
            className="ui-input py-2.5 font-mono disabled:bg-slate-50 disabled:text-slate-500"
          />
        );
      default:
        return (
          <input
            type="text"
            disabled={disabled}
            value={String(val ?? "")}
            onChange={(e) => setFormData({ ...formData, [field.key]: e.target.value })}
            className="ui-input py-2.5 disabled:bg-slate-50 disabled:text-slate-500"
          />
        );
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-6 fx-enter">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Tasks</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Complete or reject human-in-the-loop approvals to resume paused workflows.
          </p>
        </div>
        {user.role === "admin" && (
          <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
            <button
              onClick={() => setScope("mine")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                scope === "mine" ? "bg-slate-900 text-white" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              My Tasks
            </button>
            <button
              onClick={() => setScope("all")}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                scope === "all" ? "bg-slate-900 text-white" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              All Tenant Tasks
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Task List */}
        <div className="lg:col-span-5 space-y-2.5">
          {tasks.length === 0 ? (
            <div className="ui-card border-dashed p-12 text-center">
              <ClipboardCheck className="h-7 w-7 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">No tasks assigned</p>
              <p className="text-xs text-slate-400 mt-1">
                Paused workflow Task nodes will appear in this inbox.
              </p>
            </div>
          ) : (
            tasks.map((task) => {
              const selected = selectedTask?.id === task.id;
              return (
                <button
                  key={task.id}
                  onClick={() => openTask(task)}
                  className={`w-full text-left ui-card-interactive p-4 ${
                    selected
                      ? "border-violet-500 ring-2 ring-violet-500/20 shadow-card-hover"
                      : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-bold text-slate-900 leading-snug">
                      {task.title}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-semibold rounded-full capitalize border shrink-0 ${
                        task.status === "pending"
                          ? "bg-violet-50 text-violet-700 border-violet-200"
                          : task.status === "completed"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                      }`}
                    >
                      {task.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 mt-2">
                    <span className="font-medium text-slate-600">{task.workflow_name}</span>
                    <span>·</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium">
                      {task.task_type_name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2">
                    <span className="inline-flex items-center gap-1">
                      <User className="h-3 w-3" /> {task.assignee_name}
                    </span>
                    <span>{new Date(task.created_at).toLocaleDateString()}</span>
                  </div>
                  {!task.assignee_is_active && task.status === "pending" && (
                    <div className="mt-2.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 inline-flex items-center gap-1.5 w-full">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Assignee deactivated — admin reassignment required
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Dynamic Task Form */}
        <div className="lg:col-span-7">
          {!selectedTask ? (
            <div className="ui-card border-dashed p-16 text-center">
              <div className="h-12 w-12 rounded-2xl bg-violet-50 text-violet-400 flex items-center justify-center mx-auto mb-3">
                <ClipboardCheck className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-slate-700">Select a task</p>
              <p className="text-xs text-slate-400 mt-1">
                Its configurable Task Type form will render here automatically.
              </p>
            </div>
          ) : (
            <div className="ui-card fx-modal overflow-hidden">
              <div className="p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-violet-50 text-violet-700 border border-violet-200 mb-2">
                      {selectedTask.task_type_name}
                    </span>
                    <h3 className="text-lg font-bold text-slate-900">{selectedTask.title}</h3>
                    {selectedTask.description && (
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        {selectedTask.description}
                      </p>
                    )}
                  </div>
                  <span
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-full capitalize border shrink-0 ${
                      selectedTask.status === "pending"
                        ? "bg-violet-50 text-violet-700 border-violet-200"
                        : selectedTask.status === "completed"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-rose-50 text-rose-700 border-rose-200"
                    }`}
                  >
                    {selectedTask.status}
                  </span>
                </div>

                {msg && (
                  <div
                    className={`text-xs font-medium px-3.5 py-2.5 rounded-xl border ${
                      msg.type === "ok"
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                        : "bg-rose-50 text-rose-800 border-rose-200"
                    }`}
                  >
                    {msg.text}
                  </div>
                )}

                <div className="space-y-4 border-t border-slate-100 pt-4">
                  {(selectedTask.task_type_fields ?? []).map((field) => (
                    <div key={field.key}>
                      <label className="ui-label">
                        {field.label} {field.required && <span className="text-rose-500">*</span>}
                        <span className="ml-1.5 font-mono font-normal text-[10px] text-slate-400">
                          {field.type}
                        </span>
                      </label>
                      {renderField(field)}
                    </div>
                  ))}
                </div>

                {selectedTask.status === "pending" && (
                  <div className="flex flex-col sm:flex-row items-stretch gap-3 pt-2">
                    <button
                      onClick={() => handleAction("completed")}
                      className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl shadow-sm shadow-emerald-600/20 inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Complete (Success Branch)
                    </button>
                    <button
                      onClick={() => handleAction("rejected")}
                      className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl shadow-sm shadow-rose-600/20 inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <XCircle className="h-4 w-4" /> Reject (Failure Branch)
                    </button>
                  </div>
                )}

                {user.role === "admin" && selectedTask.status === "pending" && (
                  <div className="pt-4 border-t border-slate-100 space-y-2.5">
                    <p className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                      <UserCheck className="h-3.5 w-3.5 text-slate-500" /> Admin Reassignment
                    </p>
                    <div className="flex gap-2">
                      <select
                        value={reassignUserId}
                        onChange={(e) => setReassignUserId(e.target.value)}
                        className="ui-input flex-1"
                      >
                        {users
                          .filter((u) => u.is_active)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </option>
                          ))}
                      </select>
                      <button
                        onClick={handleReassign}
                        className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-colors shrink-0"
                      >
                        Reassign
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
