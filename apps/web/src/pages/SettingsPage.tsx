import { useEffect, useMemo, useState } from "react";
import {
  Shield,
  Users,
  ClipboardList,
  History,
  Copy,
  Check,
  RefreshCw,
  UserPlus,
  Search,
  Eye,
  EyeOff,
  Lock,
  CheckCircle2,
  X,
} from "lucide-react";
import { apiRequest, ApiError } from "../lib/api.ts";
import type { AuditLogRow, TaskTypeRow, TenantUser } from "../types.ts";
import TaskTypesPanel from "../components/TaskTypesPanel.tsx";

function userInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export default function SettingsPage() {
  const [tab, setTab] = useState<"tenant" | "users" | "taskTypes" | "audit">("tenant");
  const [tenant, setTenant] = useState<{
    name: string;
    slug: string;
    timezone: string;
    rate_limit_ceiling: number;
    webhook_signing_secret: string | null;
  } | null>(null);
  const [users, setUsers] = useState<TenantUser[]>([]);
  const [taskTypes, setTaskTypes] = useState<TaskTypeRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  // Users tab state
  const [showAddUser, setShowAddUser] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const [userError, setUserError] = useState<string | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [showNewUserPw, setShowNewUserPw] = useState(false);
  const [newUserRole, setNewUserRole] = useState<"member" | "admin">("member");

  // Audit tab state
  const [auditSearch, setAuditSearch] = useState("");
  const [auditPrefix, setAuditPrefix] = useState("");

  const load = async () => {
    const [tRes, uRes, ttRes, aRes] = await Promise.all([
      apiRequest<{ tenant: typeof tenant }>("/api/v1/tenant"),
      apiRequest<{ users: TenantUser[] }>("/api/v1/users"),
      apiRequest<{ taskTypes: TaskTypeRow[] }>("/api/v1/task-types"),
      apiRequest<{ auditLogs: AuditLogRow[] }>("/api/v1/audit-logs?limit=100"),
    ]);
    setTenant(tRes.tenant);
    setUsers(uRes.users);
    setTaskTypes(ttRes.taskTypes);
    setAuditLogs(aRes.auditLogs);
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  const saveTenantSettings = async (rotate = false) => {
    if (!tenant) return;
    if (rotate && !confirm("Rotate webhook signing secret? Existing callers must update to the new secret.")) return;
    const res = await apiRequest<{ tenant: typeof tenant }>("/api/v1/tenant/settings", {
      method: "PATCH",
      body: JSON.stringify({
        name: tenant.name,
        timezone: tenant.timezone,
        rateLimitCeiling: Number(tenant.rate_limit_ceiling),
        rotateWebhookSecret: rotate,
      }),
    });
    setTenant(res.tenant);
    setMsg(rotate ? "Webhook signing secret rotated successfully." : "Organization settings saved.");
    setTimeout(() => setMsg(null), 3500);
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError(null);
    setCreatingUser(true);
    try {
      await apiRequest("/api/v1/users", {
        method: "POST",
        body: JSON.stringify({
          email: newUserEmail.trim(),
          name: newUserName.trim(),
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      setNewUserEmail("");
      setNewUserName("");
      setNewUserPassword("");
      setShowAddUser(false);
      setMsg("New team member added.");
      setTimeout(() => setMsg(null), 3000);
      await load();
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.details) && err.details.length > 0) {
        const formatted = (err.details as Array<{ path?: string; message?: string }>)
          .map((d) => `${d.path || "field"}: ${d.message}`)
          .join(" · ");
        setUserError(formatted);
      } else {
        setUserError(err instanceof Error ? err.message : "Failed to add team member");
      }
    } finally {
      setCreatingUser(false);
    }
  };

  const toggleUserActive = async (u: TenantUser) => {
    await apiRequest(`/api/v1/users/${u.id}/${u.is_active ? "deactivate" : "activate"}`, {
      method: "POST",
    });
    await load();
  };

  const activeUsersCount = useMemo(() => users.filter((u) => u.is_active).length, [users]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.role.includes(q)
    );
  }, [users, userSearch]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((a) => {
      if (auditPrefix && !a.action.startsWith(auditPrefix)) return false;
      if (!q) return true;
      return (
        a.action.toLowerCase().includes(q) ||
        a.resource_type.toLowerCase().includes(q) ||
        (a.user_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditPrefix]);

  const tabs = [
    { id: "tenant", label: "Settings", icon: Shield },
    { id: "users", label: "Team Members", icon: Users, count: users.length },
    { id: "taskTypes", label: "Task Types", icon: ClipboardList, count: taskTypes.length },
    { id: "audit", label: "Audit Log", icon: History, count: auditLogs.length },
  ] as const;

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-6 fx-enter">
      {/* Header + Org Quick Summary */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium text-slate-400 tracking-wide">
            Organization <span className="mx-1">/</span>
            <span className="text-slate-700 font-semibold font-mono">{tenant?.slug ?? "…"}</span>
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 mt-0.5">Tenant Admin</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Configure workspace settings, team access, task schemas, and audit history.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 shadow-sm text-center hover:-translate-y-0.5 hover:shadow-card transition-all duration-200">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Active Users</p>
            <p className="text-sm font-bold text-slate-900">{activeUsersCount} / {users.length}</p>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 shadow-sm text-center hover:-translate-y-0.5 hover:shadow-card transition-all duration-200">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Rate Limit</p>
            <p className="text-sm font-bold text-slate-900 font-mono">{tenant?.rate_limit_ceiling ?? "—"}/m</p>
          </div>
        </div>
      </div>

      {/* Segmented Tabs */}
      <div className="inline-flex flex-wrap gap-1 bg-white border border-slate-200 rounded-2xl p-1.5 shadow-sm">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-xs font-semibold rounded-xl inline-flex items-center gap-2 transition-all ${
                active
                  ? "bg-slate-900 text-white shadow-sm"
                  : "text-slate-500 hover:text-slate-800 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
              {"count" in t && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {msg && (
        <div className="flex items-center justify-between text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl px-4 py-3">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> {msg}
          </span>
          <button onClick={() => setMsg(null)}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* ── SETTINGS TAB ───────────────────────────────────────────────────── */}
      {tab === "tenant" && tenant && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 ui-card p-6 space-y-5">
            <div className="border-b border-slate-100 pb-4">
              <h3 className="text-sm font-bold text-slate-900">Workspace Profile</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Core settings governing display timezone and inbound API rate limits.
              </p>
            </div>
            <div>
              <label className="ui-label">Organization Name</label>
              <input
                value={tenant.name}
                onChange={(e) => setTenant({ ...tenant, name: e.target.value })}
                className="ui-input py-2.5"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="ui-label">Timezone</label>
                <input
                  value={tenant.timezone}
                  onChange={(e) => setTenant({ ...tenant, timezone: e.target.value })}
                  className="ui-input py-2.5 font-mono"
                />
              </div>
              <div>
                <label className="ui-label">Rate Limit Ceiling (req/min)</label>
                <input
                  type="number"
                  min={1}
                  value={tenant.rate_limit_ceiling}
                  onChange={(e) => setTenant({ ...tenant, rate_limit_ceiling: Number(e.target.value) })}
                  className="ui-input py-2.5"
                />
              </div>
            </div>
            <div className="pt-2 flex items-center gap-2.5">
              <button onClick={() => saveTenantSettings(false)} className="ui-btn-primary">
                Save Changes
              </button>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-4">
            <div className="ui-card p-5 space-y-3.5">
              <div className="flex items-center gap-2.5">
                <span className="h-8 w-8 rounded-xl bg-slate-900 text-white flex items-center justify-center">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Webhook Signing Secret</h4>
                  <p className="text-[11px] text-slate-500">Used for HMAC-SHA256 & status polling</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type={showSecret ? "text" : "password"}
                  disabled
                  value={tenant.webhook_signing_secret ?? "Hidden (admin only)"}
                  className="flex-1 min-w-0 px-3 py-2 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-700"
                />
                {tenant.webhook_signing_secret && (
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    className="ui-btn-secondary p-2 shrink-0"
                    title={showSecret ? "Hide secret" : "Reveal secret"}
                  >
                    {showSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                )}
              </div>

              {tenant.webhook_signing_secret && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(tenant.webhook_signing_secret!);
                      setCopiedSecret(true);
                      setTimeout(() => setCopiedSecret(false), 1500);
                    }}
                    className="flex-1 ui-btn-secondary py-2"
                  >
                    {copiedSecret ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedSecret ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    onClick={() => saveTenantSettings(true)}
                    className="flex-1 ui-btn-secondary py-2 text-rose-600 border-rose-200 hover:bg-rose-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Rotate
                  </button>
                </div>
              )}
            </div>

            <div className="ui-card p-5 bg-emerald-50/40 border-emerald-200/70 space-y-1.5">
              <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-emerald-600" /> Workspace Isolation Active
              </p>
              <p className="text-[11px] text-emerald-800/80 leading-relaxed">
                All workflows, runs, tasks, users, and audit logs for{" "}
                <span className="font-mono font-semibold">{tenant.slug}</span> are isolated from every other organization.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── USERS TAB ──────────────────────────────────────────────────────── */}
      {tab === "users" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search members by name, email, or role…"
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl shadow-sm"
              />
            </div>
            <button onClick={() => setShowAddUser((v) => !v)} className="ui-btn-primary">
              <UserPlus className="h-3.5 w-3.5" /> Add Member
            </button>
          </div>

          {showAddUser && (
            <form onSubmit={createUser} className="ui-card fx-modal p-5 border-teal-200 ring-1 ring-teal-500/15 space-y-3.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">New Team Member</h3>
                <button type="button" onClick={() => { setShowAddUser(false); setUserError(null); }} className="ui-btn-ghost p-1">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {userError && (
                <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
                  {userError}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input required minLength={2} placeholder="Full Name (min 2 chars)" value={newUserName} onChange={(e) => setNewUserName(e.target.value)} className="ui-input" />
                <input required type="email" placeholder="Email Address" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} className="ui-input" />
                <div className="relative">
                  <input
                    required
                    minLength={8}
                    type={showNewUserPw ? "text" : "password"}
                    placeholder="Set password (min 8 chars)"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    className="ui-input pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewUserPw((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                    title={showNewUserPw ? "Hide password" : "Show password"}
                  >
                    {showNewUserPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value as "member" | "admin")} className="ui-input">
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => { setShowAddUser(false); setUserError(null); }} className="ui-btn-secondary">Cancel</button>
                <button type="submit" disabled={creatingUser} className="ui-btn-primary">
                  {creatingUser ? "Creating…" : "Create Account"}
                </button>
              </div>
            </form>
          )}

          <div className="ui-card overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/80 text-slate-500 text-left uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-5 py-3 font-semibold">Member</th>
                  <th className="px-5 py-3 font-semibold">Role</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="h-8 w-8 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold flex items-center justify-center shrink-0">
                          {userInitials(u.name)}
                        </span>
                        <div>
                          <p className="font-semibold text-slate-900">{u.name}</p>
                          <p className="text-[11px] font-mono text-slate-400">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase border ${
                          u.role === "admin"
                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                            : "bg-slate-100 text-slate-600 border-slate-200"
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                          u.is_active
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-rose-50 text-rose-700 border-rose-200"
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${u.is_active ? "bg-emerald-500" : "bg-rose-500"}`} />
                        {u.is_active ? "active" : "deactivated"}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        onClick={() => toggleUserActive(u)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
                      >
                        {u.is_active ? "Deactivate" : "Reactivate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TASK TYPES TAB ─────────────────────────────────────────────────── */}
      {tab === "taskTypes" && <TaskTypesPanel taskTypes={taskTypes} onChanged={load} />}

      {/* ── AUDIT LOG TAB ──────────────────────────────────────────────────── */}
      {tab === "audit" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search actions, resources, or actors…"
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl shadow-sm"
              />
            </div>
            <select
              value={auditPrefix}
              onChange={(e) => setAuditPrefix(e.target.value)}
              className="px-3 py-2 text-xs font-medium border border-slate-200 rounded-xl bg-white shadow-sm"
            >
              <option value="">All event types</option>
              <option value="workflow.">Workflow events</option>
              <option value="task.">Task events</option>
              <option value="task_type.">Task type events</option>
              <option value="user.">User events</option>
              <option value="tenant.">Tenant events</option>
            </select>
          </div>

          <div className="ui-card overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/80 text-slate-500 text-left uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-5 py-3 font-semibold">Timestamp</th>
                  <th className="px-5 py-3 font-semibold">Action</th>
                  <th className="px-5 py-3 font-semibold">Resource</th>
                  <th className="px-5 py-3 font-semibold">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAudits.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-5 py-3 text-slate-500 whitespace-nowrap font-mono text-[11px]">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                    <td className="px-5 py-3">
                      <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                        {a.action}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-700">
                      <span className="font-medium capitalize">{a.resource_type.replace("_", " ")}</span>
                      {a.resource_id && (
                        <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                          {a.resource_id.slice(0, 8)}…
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-slate-600 font-medium">{a.user_name ?? "system"}</td>
                  </tr>
                ))}
                {filteredAudits.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-10 text-center text-slate-400">
                      No audit events match your filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
