import { useEffect, useState } from "react";
import {
  GitBranch,
  Activity,
  ClipboardCheck,
  Bell,
  Settings,
  LogOut,
  Building2,
  Sparkles,
  CheckCheck,
  ArrowUpRight,
} from "lucide-react";
import { apiRequest, getToken, setToken } from "./lib/api.ts";
import type { NotificationRow, SessionUser } from "./types.ts";
import LoginPage from "./pages/LoginPage.tsx";
import WorkflowsPage from "./pages/WorkflowsPage.tsx";
import WorkflowBuilderPage from "./pages/WorkflowBuilderPage.tsx";
import RunsPage from "./pages/RunsPage.tsx";
import TasksPage from "./pages/TasksPage.tsx";
import SettingsPage from "./pages/SettingsPage.tsx";
import AiCopilotPage from "./pages/AiCopilotPage.tsx";
import SuperAdminDashboard from "./pages/SuperAdminDashboard.tsx";

type View = "workflows" | "builder" | "ai" | "runs" | "tasks" | "notifications" | "settings";

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [view, setView] = useState<View>("workflows");
  const [activeWorkflowId, setActiveWorkflowId] = useState<string | null>(null);
  const [runsFilterWorkflowId, setRunsFilterWorkflowId] = useState<string | undefined>(undefined);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiRequest<{ user: SessionUser }>("/api/v1/auth/me")
      .then((res) => setUser(res.user))
      .catch(() => setToken(null))
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (!user || user.role === "superadmin") return;
    apiRequest<{ notifications: NotificationRow[] }>("/api/v1/notifications")
      .then((res) => setNotifications(res.notifications))
      .catch(() => {});
  }, [user, view]);

  if (booting) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F6F8FA] gap-3">
        <div className="h-10 w-10 rounded-xl bg-emerald-600 flex items-center justify-center text-white shadow-lg shadow-emerald-600/20 animate-pulse">
          <GitBranch className="h-5 w-5" />
        </div>
        <p className="text-xs font-medium text-slate-500 tracking-wide">Loading workspace…</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLogin={(u) => setUser(u)} />;
  }

  const logout = () => {
    setToken(null);
    setUser(null);
    setView("workflows");
  };

  if (user.role === "superadmin" || user.isPlatformAdmin) {
    return <SuperAdminDashboard user={user} onLogout={logout} />;
  }

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const markAllRead = async () => {
    const unread = notifications.filter((n) => !n.is_read);
    await Promise.all(
      unread.map((n) => apiRequest(`/api/v1/notifications/${n.id}/read`, { method: "POST" }))
    );
    setNotifications((prev) => prev.map((x) => ({ ...x, is_read: true })));
  };

  const mainNav = [
    { id: "workflows", label: "Workflows", icon: GitBranch },
    { id: "ai", label: "AI Copilot", icon: Sparkles, accent: true },
    { id: "runs", label: "Run History", icon: Activity },
    { id: "tasks", label: "Tasks", icon: ClipboardCheck },
    { id: "notifications", label: "Notifications", icon: Bell, badge: unreadCount },
  ];

  const isFullBleed = view === "builder" || view === "ai";

  return (
    <div className="min-h-screen flex bg-[#F6F8FA]">
      {/* Sidebar (sticky viewport height so Sign Out is always visible) */}
      <aside className="sticky top-0 h-screen w-[240px] bg-white text-slate-700 flex flex-col justify-between shrink-0 border-r border-slate-200 select-none">
        <div>
          {/* Brand Header */}
          <div className="px-4 py-4 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-slate-900 flex items-center justify-center text-white shrink-0">
                <GitBranch className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 tracking-tight leading-none">
                  VerveFlow
                </p>
                <p className="text-[11px] text-slate-500 inline-flex items-center gap-1 mt-1 truncate">
                  <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
                  <span className="font-mono text-slate-600">{user.tenantSlug}</span>
                </p>
              </div>
            </div>
          </div>

          {/* Primary Navigation */}
          <div className="px-3 pt-4">
            <p className="px-2.5 mb-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Workspace
            </p>
            <nav className="space-y-0.5">
              {mainNav.map((item) => {
                const Icon = item.icon;
                const active = view === item.id || (view === "builder" && item.id === "workflows");
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setRunsFilterWorkflowId(undefined);
                      setView(item.id as View);
                    }}
                    className={`nav-item w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium ${
                      active
                        ? "bg-slate-100 text-slate-900"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 ${
                          active ? "text-slate-900" : "text-slate-400"
                        }`}
                      />
                      {item.label}
                    </span>
                    {item.badge ? (
                      <span className="min-w-[18px] h-[18px] px-1.5 inline-flex items-center justify-center text-[10px] font-semibold bg-slate-900 text-white rounded-full">
                        {item.badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Admin Section */}
          {user.role === "admin" && (
            <div className="px-3 pt-5">
              <p className="px-2.5 mb-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                Organization
              </p>
              <button
                onClick={() => {
                  setRunsFilterWorkflowId(undefined);
                  setView("settings");
                }}
                className={`nav-item w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium ${
                  view === "settings"
                    ? "bg-slate-100 text-slate-900"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                }`}
              >
                <Settings
                  className={`h-4 w-4 ${
                    view === "settings" ? "text-slate-900" : "text-slate-400"
                  }`}
                />
                Tenant Admin
              </button>
            </div>
          )}
        </div>

        {/* Footer: User Card */}
        <div className="p-3 border-t border-slate-100">
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg">
            <div className="h-7 w-7 rounded-full bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center justify-center shrink-0">
              {getInitials(user.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-900 truncate">{user.name}</p>
              <p className="text-[10px] text-slate-500 truncate capitalize">{user.role} · {user.email}</p>
            </div>
            <button
              onClick={logout}
              title="Sign Out"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className={`flex-1 min-w-0 ${isFullBleed ? "h-screen overflow-hidden" : "overflow-auto"}`}>
        {view === "workflows" && (
          <WorkflowsPage
            onOpenBuilder={(id) => {
              setActiveWorkflowId(id);
              setView("builder");
            }}
            onOpenAiCopilot={() => setView("ai")}
          />
        )}

        {view === "ai" && (
          <AiCopilotPage
            onBack={() => setView("workflows")}
            onAcceptedWorkflow={(id) => {
              setActiveWorkflowId(id);
              setView("builder");
            }}
          />
        )}

        {view === "builder" && activeWorkflowId && (
          <WorkflowBuilderPage
            workflowId={activeWorkflowId}
            onBack={() => setView("workflows")}
            onViewRuns={(wfId) => {
              setRunsFilterWorkflowId(wfId);
              setView("runs");
            }}
          />
        )}

        {view === "runs" && <RunsPage initialWorkflowId={runsFilterWorkflowId} />}

        {view === "tasks" && <TasksPage user={user} initialTaskId={activeTaskId} />}

        {view === "notifications" && (
          <div className="p-8 max-w-3xl mx-auto space-y-5 fx-enter">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-slate-900">Notifications</h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  Direct alerts for assigned and reassigned workflow tasks.
                </p>
              </div>
              {unreadCount > 0 && (
                <button onClick={markAllRead} className="ui-btn-secondary">
                  <CheckCheck className="h-3.5 w-3.5" />
                  Mark all read ({unreadCount})
                </button>
              )}
            </div>

            {notifications.length === 0 ? (
              <div className="ui-card border-dashed p-12 text-center">
                <div className="h-12 w-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                  <Bell className="h-5 w-5" />
                </div>
                <p className="text-sm font-semibold text-slate-700">All caught up</p>
                <p className="text-xs text-slate-400 mt-1">
                  New task assignments will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`ui-card-interactive p-4 flex items-start justify-between gap-4 ${
                      n.is_read
                        ? "opacity-75"
                        : "border-violet-200 ring-1 ring-violet-100 bg-gradient-to-r from-violet-50/50 to-white"
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                          n.is_read ? "bg-slate-300" : "bg-violet-500"
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{n.body}</p>
                        <p className="text-[10px] text-slate-400 mt-1.5 font-medium">
                          {new Date(n.created_at).toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {n.link?.startsWith("/tasks/") && (
                        <button
                          onClick={() => {
                            const tid = n.link!.slice("/tasks/".length);
                            setActiveTaskId(tid);
                            setView("tasks");
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-xl shadow-sm transition-colors"
                        >
                          Open Task
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {!n.is_read && (
                        <button
                          onClick={async () => {
                            await apiRequest(`/api/v1/notifications/${n.id}/read`, { method: "POST" });
                            setNotifications((prev) =>
                              prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x))
                            );
                          }}
                          className="text-xs font-medium text-slate-500 hover:text-slate-800 px-2 py-1 rounded-lg hover:bg-slate-100 transition-colors"
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {view === "settings" && user.role === "admin" && <SettingsPage />}
      </main>
    </div>
  );
}
