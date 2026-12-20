import { useEffect, useMemo, useState } from "react";
import {
  ShieldCheck,
  LayoutDashboard,
  Building2,
  Activity,
  LogOut,
  Plus,
  Pause,
  Play,
  Trash2,
  RefreshCw,
  Users,
  GitBranch,
  ClipboardCheck,
  Search,
  X,
  CheckCircle2,
  AlertCircle,
  PauseCircle,
  Globe,
  Gauge,
} from "lucide-react";
import { apiRequest } from "../lib/api.ts";
import type { SessionUser } from "../types.ts";

interface SuperAdminDashboardProps {
  user: SessionUser;
  onLogout: () => void;
}

interface TenantStat {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended";
  timezone: string;
  rate_limit_ceiling: number;
  created_at: string;
  usersCount: number;
  activeUsersCount: number;
  workflowsCount: number;
  publishedWorkflowsCount: number;
  runsTotal: number;
  runsCompleted: number;
  runsPaused: number;
  runsFailed: number;
  runsRunning: number;
  pendingTasksCount: number;
}

interface OverviewResponse {
  totals: {
    tenantsTotal: number;
    tenantsActive: number;
    tenantsSuspended: number;
    usersTotal: number;
    workflowsTotal: number;
    publishedWorkflowsTotal: number;
    runsTotal: number;
    runsCompleted: number;
    runsPaused: number;
    runsFailed: number;
    pendingTasksTotal: number;
  };
  tenants: TenantStat[];
  recentRuns: Array<{
    id: string;
    tenantSlug: string;
    tenantName: string;
    workflowName: string;
    status: string;
    triggerMode: string;
    createdAt: string;
  }>;
  recentAudits: Array<{
    id: string;
    tenantSlug: string;
    action: string;
    resourceType: string;
    userName: string | null;
    createdAt: string;
  }>;
}

const STATUS_STYLE: Record<string, string> = {
  completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
  failed: "bg-rose-50 text-rose-700 border-rose-200",
  paused: "bg-violet-50 text-violet-700 border-violet-200",
  running: "bg-sky-50 text-sky-700 border-sky-200",
  pending: "bg-slate-100 text-slate-600 border-slate-200",
};

const AVATAR_PALETTES = [
  "bg-indigo-100 text-indigo-700 border-indigo-200",
  "bg-emerald-100 text-emerald-700 border-emerald-200",
  "bg-amber-100 text-amber-700 border-amber-200",
  "bg-sky-100 text-sky-700 border-sky-200",
  "bg-violet-100 text-violet-700 border-violet-200",
  "bg-rose-100 text-rose-700 border-rose-200",
];

function tenantInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

function avatarColor(slug: string): string {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) hash = (hash * 31 + slug.charCodeAt(i)) | 0;
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length]!;
}

type AdminTab = "overview" | "tenants" | "activity";

export default function SuperAdminDashboard({ user, onLogout }: SuperAdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // Filters
  const [tenantSearch, setTenantSearch] = useState("");
  const [tenantStatusFilter, setTenantStatusFilter] = useState<"all" | "active" | "suspended">("all");
  const [activityTenantFilter, setActivityTenantFilter] = useState("");
  const [activitySearch, setActivitySearch] = useState("");

  // Provision Tenant Modal
  const [showProvisionModal, setShowProvisionModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [rateLimitCeiling, setRateLimitCeiling] = useState(60);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("Password123!");

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<OverviewResponse>("/api/v1/admin/overview");
      setOverview(data);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load platform overview");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOkMsg(null);
    setCreating(true);
    try {
      await apiRequest("/api/v1/admin/tenants", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim().toLowerCase(),
          timezone: timezone.trim(),
          rateLimitCeiling: Number(rateLimitCeiling),
          adminName: adminName.trim(),
          adminEmail: adminEmail.trim(),
          adminPassword,
        }),
      });
      setOkMsg(`Tenant '${slug.trim().toLowerCase()}' provisioned successfully.`);
      setName("");
      setSlug("");
      setTimezone("UTC");
      setRateLimitCeiling(60);
      setAdminName("");
      setAdminEmail("");
      setAdminPassword("Password123!");
      setShowProvisionModal(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to provision tenant");
    } finally {
      setCreating(false);
    }
  };

  const toggleStatus = async (t: TenantStat) => {
    const action = t.status === "active" ? "suspend" : "activate";
    await apiRequest(`/api/v1/admin/tenants/${t.id}/${action}`, { method: "POST" });
    setOkMsg(`Tenant '${t.slug}' ${action === "suspend" ? "suspended" : "activated"}.`);
    await load();
  };

  const handleDelete = async (t: TenantStat) => {
    if (!confirm(`Permanently delete tenant '${t.slug}' and ALL of its data? This cannot be undone.`)) return;
    await apiRequest(`/api/v1/admin/tenants/${t.id}`, { method: "DELETE" });
    setOkMsg(`Tenant '${t.slug}' deleted permanently.`);
    await load();
  };

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    return (overview?.tenants ?? []).filter((t) => {
      if (tenantStatusFilter !== "all" && t.status !== tenantStatusFilter) return false;
      if (!q) return true;
      return t.name.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q);
    });
  }, [overview, tenantSearch, tenantStatusFilter]);

  const filteredRuns = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return (overview?.recentRuns ?? []).filter((r) => {
      if (activityTenantFilter && r.tenantSlug !== activityTenantFilter) return false;
      if (!q) return true;
      return (
        r.workflowName.toLowerCase().includes(q) ||
        r.tenantSlug.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
      );
    });
  }, [overview, activityTenantFilter, activitySearch]);

  const filteredAudits = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return (overview?.recentAudits ?? []).filter((a) => {
      if (activityTenantFilter && a.tenantSlug !== activityTenantFilter) return false;
      if (!q) return true;
      return (
        a.action.toLowerCase().includes(q) ||
        a.tenantSlug.toLowerCase().includes(q) ||
        (a.userName ?? "").toLowerCase().includes(q)
      );
    });
  }, [overview, activityTenantFilter, activitySearch]);

  const runDist = useMemo(() => {
    const totals = overview?.totals;
    if (!totals || totals.runsTotal === 0) {
      return { completedPct: 0, pausedPct: 0, failedPct: 0, otherPct: 0, successRate: 0 };
    }
    const total = totals.runsTotal;
    const other = Math.max(0, total - totals.runsCompleted - totals.runsPaused - totals.runsFailed);
    const terminal = totals.runsCompleted + totals.runsFailed;
    return {
      completedPct: (totals.runsCompleted / total) * 100,
      pausedPct: (totals.runsPaused / total) * 100,
      failedPct: (totals.runsFailed / total) * 100,
      otherPct: (other / total) * 100,
      successRate: terminal > 0 ? Math.round((totals.runsCompleted / terminal) * 100) : 100,
    };
  }, [overview]);

  const maxTenantRuns = useMemo(() => {
    return Math.max(1, ...(overview?.tenants.map((t) => t.runsTotal) ?? [1]));
  }, [overview]);

  const tabTitle =
    tab === "overview"
      ? "Platform Overview"
      : tab === "tenants"
      ? "Tenants Directory"
      : "Cross-Tenant Activity";

  return (
    <div className="min-h-screen flex bg-[#F5F7FB]">
      {/* Control Plane Sidebar (sticky viewport height so Sign Out is always visible) */}
      <aside className="sticky top-0 h-screen w-[240px] bg-white text-slate-700 flex flex-col justify-between shrink-0 border-r border-slate-200 select-none">
        <div>
          <div className="px-4 py-4 border-b border-slate-100 flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-slate-900 flex items-center justify-center text-white shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 leading-none tracking-tight">
                VerveFlow
              </p>
              <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400 mt-1">
                Admin Console
              </p>
            </div>
          </div>

          <div className="px-3 pt-4 space-y-0.5">
            <p className="px-2.5 mb-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Administration
            </p>
            {[
              { id: "overview", label: "Overview", icon: LayoutDashboard },
              {
                id: "tenants",
                label: "Tenants",
                icon: Building2,
                count: overview?.totals.tenantsTotal,
              },
              {
                id: "activity",
                label: "Activity & Audit",
                icon: Activity,
                alert: (overview?.totals.runsFailed ?? 0) > 0 ? overview?.totals.runsFailed : undefined,
              },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id as AdminTab)}
                  className={`nav-item w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium ${
                    active
                      ? "bg-slate-100 text-slate-900"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? "text-slate-900" : "text-slate-400"}`} />
                    {item.label}
                  </span>
                  {item.count !== undefined && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                      {item.count}
                    </span>
                  )}
                  {item.alert !== undefined && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                      {item.alert} fail
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-slate-100 space-y-2">
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg">
            <div className="h-7 w-7 rounded-full bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center justify-center shrink-0">
              SA
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-900 truncate">{user.name}</p>
              <p className="text-[10px] text-slate-500 truncate">{user.email}</p>
            </div>
            <button
              onClick={onLogout}
              title="Sign Out"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Header Bar */}
        <header className="sticky top-0 z-10 bg-white/90 backdrop-blur border-b border-slate-200/80 px-8 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium text-slate-400 tracking-wide">
              Control Plane <span className="mx-1">/</span>
              <span className="text-slate-700 font-semibold">{tabTitle}</span>
            </p>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5">{tabTitle}</h1>
          </div>

          <div className="flex items-center gap-2.5">
            {lastUpdated && (
              <span className="hidden sm:inline text-[11px] text-slate-400 font-mono">
                Synced {lastUpdated.toLocaleTimeString()}
              </span>
            )}
            <button onClick={load} className="ui-btn-secondary">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button onClick={() => setShowProvisionModal(true)} className="ui-btn-primary">
              <Plus className="h-3.5 w-3.5" />
              New Tenant
            </button>
          </div>
        </header>

        <main className="flex-1 p-8 overflow-auto">
          <div className="max-w-7xl mx-auto space-y-6 fx-enter">
            {error && (
              <div className="flex items-center justify-between text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
                <span className="inline-flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" /> {error}
                </span>
                <button onClick={() => setError(null)}><X className="h-3.5 w-3.5" /></button>
              </div>
            )}
            {okMsg && (
              <div className="flex items-center justify-between text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" /> {okMsg}
                </span>
                <button onClick={() => setOkMsg(null)}><X className="h-3.5 w-3.5" /></button>
              </div>
            )}

            {loading && !overview ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="ui-skeleton h-28 border border-slate-200/60" />
                ))}
              </div>
            ) : (
              overview && (
                <>
                  {/* ── OVERVIEW TAB ───────────────────────────────────────── */}
                  {tab === "overview" && (
                    <div className="space-y-6">
                      {/* KPI Cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                        {[
                          {
                            label: "Organizations",
                            value: overview.totals.tenantsTotal,
                            meta: `${overview.totals.tenantsActive} active · ${overview.totals.tenantsSuspended} suspended`,
                            icon: Building2,
                            iconCls: "bg-indigo-50 text-indigo-600 border-indigo-100",
                            accent: "from-indigo-500 to-violet-500",
                          },
                          {
                            label: "Platform Users",
                            value: overview.totals.usersTotal,
                            meta: "Across isolated workspaces",
                            icon: Users,
                            iconCls: "bg-sky-50 text-sky-600 border-sky-100",
                            accent: "from-sky-500 to-cyan-500",
                          },
                          {
                            label: "Published Workflows",
                            value: overview.totals.publishedWorkflowsTotal,
                            meta: `${overview.totals.workflowsTotal} total created`,
                            icon: GitBranch,
                            iconCls: "bg-emerald-50 text-emerald-600 border-emerald-100",
                            accent: "from-emerald-500 to-teal-500",
                          },
                          {
                            label: "Pending Approvals",
                            value: overview.totals.pendingTasksTotal,
                            meta: `${overview.totals.runsTotal} total runs executed`,
                            icon: ClipboardCheck,
                            iconCls: "bg-amber-50 text-amber-600 border-amber-100",
                            accent: "from-amber-400 to-orange-500",
                          },
                        ].map((k) => {
                          const Icon = k.icon;
                          return (
                            <div key={k.label} className="ui-card p-5 flex items-start justify-between gap-3">
                              <div>
                                <p className="text-xs font-medium text-slate-500">{k.label}</p>
                                <p className="text-2xl font-semibold tracking-tight text-slate-900 mt-1.5 leading-none tabular-nums">
                                  {k.value}
                                </p>
                                <p className="text-[11px] text-slate-400 mt-2">{k.meta}</p>
                              </div>
                              <span className="h-9 w-9 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 flex items-center justify-center shrink-0">
                                <Icon className="h-4 w-4" />
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {/* Analytics Row: Execution Health + Per-Tenant Volume */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                        <div className="lg:col-span-5 ui-card p-5 space-y-4">
                          <div className="flex items-start justify-between">
                            <div>
                              <h2 className="text-sm font-bold text-slate-900">Execution Health</h2>
                              <p className="text-xs text-slate-500 mt-0.5">Outcome breakdown across all runs</p>
                            </div>
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {runDist.successRate}% ok
                            </span>
                          </div>

                          {/* Stacked Horizontal Distribution Bar */}
                          <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            {runDist.completedPct > 0 && (
                              <div
                                style={{ width: `${runDist.completedPct}%` }}
                                className="bg-emerald-500 transition-all duration-300"
                                title={`Completed: ${overview.totals.runsCompleted}`}
                              />
                            )}
                            {runDist.pausedPct > 0 && (
                              <div
                                style={{ width: `${runDist.pausedPct}%` }}
                                className="bg-violet-500 transition-all duration-300"
                                title={`Paused: ${overview.totals.runsPaused}`}
                              />
                            )}
                            {runDist.failedPct > 0 && (
                              <div
                                style={{ width: `${runDist.failedPct}%` }}
                                className="bg-rose-500 transition-all duration-300"
                                title={`Failed: ${overview.totals.runsFailed}`}
                              />
                            )}
                            {runDist.otherPct > 0 && (
                              <div
                                style={{ width: `${runDist.otherPct}%` }}
                                className="bg-sky-400 transition-all duration-300"
                              />
                            )}
                          </div>

                          <div className="grid grid-cols-3 gap-3 pt-1">
                            <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-100">
                              <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider flex items-center gap-1">
                                <CheckCircle2 className="h-3 w-3" /> Completed
                              </p>
                              <p className="text-lg font-bold text-slate-900 mt-1">{overview.totals.runsCompleted}</p>
                            </div>
                            <div className="p-3 rounded-xl bg-violet-50/60 border border-violet-100">
                              <p className="text-[10px] font-semibold text-violet-700 uppercase tracking-wider flex items-center gap-1">
                                <PauseCircle className="h-3 w-3" /> Paused
                              </p>
                              <p className="text-lg font-bold text-slate-900 mt-1">{overview.totals.runsPaused}</p>
                            </div>
                            <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-100">
                              <p className="text-[10px] font-semibold text-rose-700 uppercase tracking-wider flex items-center gap-1">
                                <AlertCircle className="h-3 w-3" /> Failed
                              </p>
                              <p className="text-lg font-bold text-slate-900 mt-1">{overview.totals.runsFailed}</p>
                            </div>
                          </div>
                        </div>

                        <div className="lg:col-span-7 ui-card p-5 space-y-4">
                          <div>
                            <h2 className="text-sm font-bold text-slate-900">Run Volume by Tenant</h2>
                            <p className="text-xs text-slate-500 mt-0.5">Comparing execution activity across organizations</p>
                          </div>
                          <div className="space-y-3">
                            {overview.tenants.map((t) => {
                              const pct = Math.max(2, (t.runsTotal / maxTenantRuns) * 100);
                              return (
                                <div key={t.id} className="space-y-1.5">
                                  <div className="flex items-center justify-between text-xs">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-semibold text-slate-800 truncate">{t.name}</span>
                                      <span className="font-mono text-[10px] text-slate-400">{t.slug}</span>
                                    </div>
                                    <span className="font-mono font-semibold text-slate-700 shrink-0">
                                      {t.runsTotal} runs
                                    </span>
                                  </div>
                                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                    <div
                                      style={{ width: `${t.runsTotal === 0 ? 0 : pct}%` }}
                                      className="h-full rounded-full bg-slate-900 transition-all duration-300"
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Tenant Summary Table */}
                      <div className="ui-card overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
                          <div>
                            <h2 className="text-sm font-bold text-slate-900">Organizations Snapshot</h2>
                            <p className="text-xs text-slate-500 mt-0.5">Live per-tenant capacity and status</p>
                          </div>
                          <button
                            onClick={() => setTab("tenants")}
                            className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                          >
                            Manage all tenants →
                          </button>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50/80 text-slate-500 text-left uppercase tracking-wider text-[10px]">
                              <tr>
                                <th className="px-5 py-3 font-semibold">Organization</th>
                                <th className="px-5 py-3 font-semibold">Status</th>
                                <th className="px-5 py-3 font-semibold">Users</th>
                                <th className="px-5 py-3 font-semibold">Workflows</th>
                                <th className="px-5 py-3 font-semibold">Runs Breakdown</th>
                                <th className="px-5 py-3 font-semibold">Rate Limit</th>
                                <th className="px-5 py-3 font-semibold text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {overview.tenants.map((t) => (
                                <tr key={t.id} className="hover:bg-slate-50/60 transition-colors">
                                  <td className="px-5 py-3.5">
                                    <div className="flex items-center gap-3">
                                      <span
                                        className={`h-8 w-8 rounded-lg border text-[11px] font-bold flex items-center justify-center shrink-0 ${avatarColor(
                                          t.slug
                                        )}`}
                                      >
                                        {tenantInitials(t.name)}
                                      </span>
                                      <div>
                                        <p className="font-semibold text-slate-900">{t.name}</p>
                                        <p className="text-[11px] font-mono text-slate-400">
                                          {t.slug} · {t.timezone}
                                        </p>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3.5">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                                        t.status === "active"
                                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                          : "bg-amber-50 text-amber-700 border-amber-200"
                                      }`}
                                    >
                                      <span className={`h-1.5 w-1.5 rounded-full ${t.status === "active" ? "bg-emerald-500" : "bg-amber-500"}`} />
                                      {t.status}
                                    </span>
                                  </td>
                                  <td className="px-5 py-3.5 font-medium text-slate-700">
                                    {t.activeUsersCount}
                                    <span className="text-slate-400 font-normal"> / {t.usersCount}</span>
                                  </td>
                                  <td className="px-5 py-3.5 font-medium text-slate-700">
                                    {t.publishedWorkflowsCount}
                                    <span className="text-slate-400 font-normal"> live / {t.workflowsCount}</span>
                                  </td>
                                  <td className="px-5 py-3.5">
                                    <div className="flex items-center gap-2">
                                      <span className="font-mono text-[11px] font-semibold text-emerald-700">{t.runsCompleted}</span>
                                      <span className="text-slate-300">/</span>
                                      <span className="font-mono text-[11px] font-semibold text-violet-700">{t.runsPaused}</span>
                                      <span className="text-slate-300">/</span>
                                      <span className="font-mono text-[11px] font-semibold text-rose-700">{t.runsFailed}</span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">
                                    {t.rate_limit_ceiling}/min
                                  </td>
                                  <td className="px-5 py-3.5 text-right space-x-2 whitespace-nowrap">
                                    <button
                                      onClick={() => toggleStatus(t)}
                                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 inline-flex items-center gap-1 transition-colors"
                                    >
                                      {t.status === "active" ? (
                                        <><Pause className="h-3 w-3" /> Suspend</>
                                      ) : (
                                        <><Play className="h-3 w-3" /> Activate</>
                                      )}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Recent Activity Row */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        <div className="ui-card overflow-hidden">
                          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                            <h3 className="text-sm font-bold text-slate-900">Recent Runs</h3>
                            <button onClick={() => setTab("activity")} className="text-[11px] font-semibold text-indigo-600 hover:underline">
                              View all
                            </button>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {overview.recentRuns.slice(0, 5).map((r) => (
                              <div key={r.id} className="px-5 py-3 flex items-center justify-between text-xs gap-3 hover:bg-slate-50/50">
                                <div className="min-w-0 flex items-center gap-2.5">
                                  <span className="font-mono text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1.5 py-0.5 rounded shrink-0">
                                    {r.tenantSlug}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-800 truncate">{r.workflowName}</p>
                                    <p className="text-[10px] text-slate-400">{new Date(r.createdAt).toLocaleString()}</p>
                                  </div>
                                </div>
                                <span className={`px-2 py-0.5 text-[10px] font-semibold border rounded-full capitalize shrink-0 ${STATUS_STYLE[r.status] ?? ""}`}>
                                  {r.status}
                                </span>
                              </div>
                            ))}
                            {overview.recentRuns.length === 0 && (
                              <p className="p-8 text-xs text-slate-400 text-center">No workflow runs recorded yet.</p>
                            )}
                          </div>
                        </div>

                        <div className="ui-card overflow-hidden">
                          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                            <h3 className="text-sm font-bold text-slate-900">Recent Audit Events</h3>
                            <button onClick={() => setTab("activity")} className="text-[11px] font-semibold text-indigo-600 hover:underline">
                              View all
                            </button>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {overview.recentAudits.slice(0, 5).map((a) => (
                              <div key={a.id} className="px-5 py-3 flex items-center justify-between text-xs gap-3 hover:bg-slate-50/50">
                                <div className="min-w-0 flex items-center gap-2.5">
                                  <span className="font-mono text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1.5 py-0.5 rounded shrink-0">
                                    {a.tenantSlug}
                                  </span>
                                  <div className="min-w-0">
                                    <p className="font-mono text-[11px] font-medium text-emerald-700 truncate">{a.action}</p>
                                    <p className="text-[10px] text-slate-400">{new Date(a.createdAt).toLocaleString()}</p>
                                  </div>
                                </div>
                                <span className="text-[11px] text-slate-500 shrink-0">{a.userName ?? "system"}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ── TENANTS DIRECTORY TAB ──────────────────────────────── */}
                  {tab === "tenants" && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="relative w-full sm:w-80">
                          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                          <input
                            type="text"
                            value={tenantSearch}
                            onChange={(e) => setTenantSearch(e.target.value)}
                            placeholder="Search tenants by name or slug…"
                            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl shadow-sm"
                          />
                        </div>
                        <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
                          {(["all", "active", "suspended"] as const).map((s) => (
                            <button
                              key={s}
                              onClick={() => setTenantStatusFilter(s)}
                              className={`px-3 py-1 text-[11px] font-semibold rounded-lg capitalize transition-colors ${
                                tenantStatusFilter === s
                                  ? "bg-slate-900 text-white"
                                  : "text-slate-500 hover:text-slate-800"
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="ui-card overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50/80 text-slate-500 text-left uppercase tracking-wider text-[10px]">
                              <tr>
                                <th className="px-5 py-3 font-semibold">Organization</th>
                                <th className="px-5 py-3 font-semibold">Status</th>
                                <th className="px-5 py-3 font-semibold">Region / Timezone</th>
                                <th className="px-5 py-3 font-semibold">Rate Ceiling</th>
                                <th className="px-5 py-3 font-semibold">Users</th>
                                <th className="px-5 py-3 font-semibold">Workflows</th>
                                <th className="px-5 py-3 font-semibold">Created</th>
                                <th className="px-5 py-3 font-semibold text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {filteredTenants.map((t) => (
                                <tr key={t.id} className="hover:bg-slate-50/60 transition-colors">
                                  <td className="px-5 py-3.5">
                                    <div className="flex items-center gap-3">
                                      <span
                                        className={`h-9 w-9 rounded-xl border text-[11px] font-bold flex items-center justify-center shrink-0 ${avatarColor(
                                          t.slug
                                        )}`}
                                      >
                                        {tenantInitials(t.name)}
                                      </span>
                                      <div>
                                        <p className="font-bold text-slate-900">{t.name}</p>
                                        <p className="text-[11px] font-mono text-slate-400">{t.slug}</p>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3.5">
                                    <span
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                                        t.status === "active"
                                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                          : "bg-amber-50 text-amber-700 border-amber-200"
                                      }`}
                                    >
                                      <span className={`h-1.5 w-1.5 rounded-full ${t.status === "active" ? "bg-emerald-500" : "bg-amber-500"}`} />
                                      {t.status}
                                    </span>
                                  </td>
                                  <td className="px-5 py-3.5 text-slate-600 font-mono text-[11px]">
                                    <span className="inline-flex items-center gap-1">
                                      <Globe className="h-3 w-3 text-slate-400" /> {t.timezone}
                                    </span>
                                  </td>
                                  <td className="px-5 py-3.5 text-slate-600 font-mono text-[11px]">
                                    <span className="inline-flex items-center gap-1">
                                      <Gauge className="h-3 w-3 text-slate-400" /> {t.rate_limit_ceiling}/min
                                    </span>
                                  </td>
                                  <td className="px-5 py-3.5 font-medium text-slate-700">{t.usersCount}</td>
                                  <td className="px-5 py-3.5 font-medium text-slate-700">
                                    {t.publishedWorkflowsCount} / {t.workflowsCount}
                                  </td>
                                  <td className="px-5 py-3.5 text-slate-400 font-mono text-[11px]">
                                    {new Date(t.created_at).toLocaleDateString()}
                                  </td>
                                  <td className="px-5 py-3.5 text-right whitespace-nowrap space-x-2">
                                    <button
                                      onClick={() => toggleStatus(t)}
                                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 inline-flex items-center gap-1 transition-colors"
                                    >
                                      {t.status === "active" ? (
                                        <><Pause className="h-3 w-3" /> Suspend</>
                                      ) : (
                                        <><Play className="h-3 w-3" /> Activate</>
                                      )}
                                    </button>
                                    <button
                                      onClick={() => handleDelete(t)}
                                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center gap-1 transition-colors"
                                    >
                                      <Trash2 className="h-3 w-3" /> Delete
                                    </button>
                                  </td>
                                </tr>
                              ))}
                              {filteredTenants.length === 0 && (
                                <tr>
                                  <td colSpan={8} className="px-5 py-12 text-center text-slate-400">
                                    No matching tenants found.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ── ACTIVITY & AUDIT TAB ───────────────────────────────── */}
                  {tab === "activity" && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="relative flex-1 min-w-[220px] max-w-sm">
                          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
                          <input
                            type="text"
                            value={activitySearch}
                            onChange={(e) => setActivitySearch(e.target.value)}
                            placeholder="Filter by workflow, action, or user…"
                            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl shadow-sm"
                          />
                        </div>
                        <select
                          value={activityTenantFilter}
                          onChange={(e) => setActivityTenantFilter(e.target.value)}
                          className="px-3 py-2 text-xs font-medium border border-slate-200 rounded-xl bg-white shadow-sm"
                        >
                          <option value="">All organizations</option>
                          {overview.tenants.map((t) => (
                            <option key={t.id} value={t.slug}>
                              {t.name} ({t.slug})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        <div className="ui-card overflow-hidden">
                          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                            <h3 className="text-sm font-bold text-slate-900">Workflow Runs</h3>
                            <span className="text-[11px] font-semibold text-slate-400">{filteredRuns.length}</span>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {filteredRuns.map((r) => (
                              <div key={r.id} className="px-5 py-3 flex items-center justify-between text-xs gap-3">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1.5 py-0.5 rounded">
                                      {r.tenantSlug}
                                    </span>
                                    <span className="font-semibold text-slate-800 truncate">{r.workflowName}</span>
                                  </div>
                                  <p className="text-[10px] text-slate-400 mt-1 font-mono">
                                    {new Date(r.createdAt).toLocaleString()} · {r.triggerMode}
                                  </p>
                                </div>
                                <span className={`px-2 py-0.5 text-[10px] font-semibold border rounded-full capitalize shrink-0 ${STATUS_STYLE[r.status] ?? ""}`}>
                                  {r.status}
                                </span>
                              </div>
                            ))}
                            {filteredRuns.length === 0 && (
                              <p className="p-8 text-xs text-slate-400 text-center">No matching runs.</p>
                            )}
                          </div>
                        </div>

                        <div className="ui-card overflow-hidden">
                          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                            <h3 className="text-sm font-bold text-slate-900">Audit Trail</h3>
                            <span className="text-[11px] font-semibold text-slate-400">{filteredAudits.length}</span>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {filteredAudits.map((a) => (
                              <div key={a.id} className="px-5 py-3 flex items-center justify-between text-xs gap-3">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1.5 py-0.5 rounded">
                                      {a.tenantSlug}
                                    </span>
                                    <span className="font-mono text-[11px] font-medium text-emerald-700 truncate">{a.action}</span>
                                  </div>
                                  <p className="text-[10px] text-slate-400 mt-1 font-mono">
                                    {new Date(a.createdAt).toLocaleString()} · {a.resourceType}
                                  </p>
                                </div>
                                <span className="text-[11px] text-slate-500 shrink-0">{a.userName ?? "system"}</span>
                              </div>
                            ))}
                            {filteredAudits.length === 0 && (
                              <p className="p-8 text-xs text-slate-400 text-center">No matching audit events.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )
            )}
          </div>
        </main>
      </div>

      {/* Provision Tenant Modal */}
      {showProvisionModal && (
        <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-[3px] flex items-center justify-center p-4 z-50">
          <div className="fx-modal bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Building2 className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Provision New Tenant</h3>
                  <p className="text-[11px] text-slate-500">Creates an isolated organization and its initial admin user.</p>
                </div>
              </div>
              <button onClick={() => setShowProvisionModal(false)} className="ui-btn-ghost p-1.5">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="ui-label">Organization Name</label>
                  <input required placeholder="Acme Corp" value={name} onChange={(e) => setName(e.target.value)} className="ui-input" />
                </div>
                <div>
                  <label className="ui-label">Tenant Slug</label>
                  <input required placeholder="acme-corp" value={slug} onChange={(e) => setSlug(e.target.value)} className="ui-input font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="ui-label">Timezone</label>
                  <input required placeholder="UTC" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="ui-input font-mono" />
                </div>
                <div>
                  <label className="ui-label">Rate Limit (req/min)</label>
                  <input required type="number" min={1} value={rateLimitCeiling} onChange={(e) => setRateLimitCeiling(Number(e.target.value))} className="ui-input" />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  Initial Tenant Admin Account
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="ui-label">Admin Name</label>
                    <input required placeholder="Jane Doe" value={adminName} onChange={(e) => setAdminName(e.target.value)} className="ui-input" />
                  </div>
                  <div>
                    <label className="ui-label">Admin Email</label>
                    <input required type="email" placeholder="admin@company.io" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} className="ui-input" />
                  </div>
                </div>
                <div>
                  <label className="ui-label">Temporary Password (8+ chars)</label>
                  <input required type="password" minLength={8} value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} className="ui-input" />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowProvisionModal(false)} className="ui-btn-secondary">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creating ? "Provisioning…" : "Create Tenant"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
