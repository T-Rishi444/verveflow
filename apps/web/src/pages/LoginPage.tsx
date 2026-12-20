import React, { useState } from "react";
import {
  GitBranch,
  Lock,
  Mail,
  Building2,
  ShieldCheck,
  Cpu,
  Sparkles,
  ArrowRight,
  KeyRound,
} from "lucide-react";
import { apiRequest, setToken } from "../lib/api.ts";
import type { SessionUser } from "../types.ts";

interface LoginPageProps {
  onLogin: (user: SessionUser) => void;
}

const DEMO_ACCOUNTS = [
  { label: "Acme Admin", slug: "acme", email: "admin@acme.io", badge: "Tenant Admin", tone: "emerald" },
  { label: "Bob Reviewer", slug: "acme", email: "bob@acme.io", badge: "Member", tone: "sky" },
  { label: "Globex Admin", slug: "globex", email: "admin@globex.io", badge: "Tenant Admin", tone: "amber" },
  { label: "Superadmin", slug: "", email: "superadmin@mint.io", badge: "Control Plane", tone: "indigo" },
] as const;

export default function LoginPage({ onLogin }: LoginPageProps) {
  const [tenantSlug, setTenantSlug] = useState("acme");
  const [email, setEmail] = useState("admin@acme.io");
  const [password, setPassword] = useState("Password123!");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiRequest<{ token: string; user: SessionUser }>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ tenantSlug: tenantSlug.trim(), email, password }),
      });
      setToken(data.token);
      onLogin(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  const applyDemo = (slug: string, demoEmail: string) => {
    setTenantSlug(slug);
    setEmail(demoEmail);
    setPassword("Password123!");
    setError(null);
  };

  return (
    <div className="min-h-screen flex bg-[#F6F8FA]">
      {/* Left Brand Panel (clean neutral dark — no neon orbs) */}
      <div className="hidden lg:flex lg:w-[44%] bg-slate-950 text-white flex-col justify-between p-12 border-r border-slate-800">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-white text-slate-950 flex items-center justify-center">
            <GitBranch className="h-5 w-5" />
          </div>
          <div>
            <p className="text-base font-semibold tracking-tight leading-none">VerveFlow</p>
            <p className="text-[11px] text-slate-400 mt-1">Workflow Automation</p>
          </div>
        </div>

        {/* Hero Copy (customer-facing, no internal stack disclosure) */}
        <div className="space-y-8 my-auto">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight leading-[1.2] text-white">
              Turn complex operations into reliable, automated workflows.
            </h2>
            <p className="text-sm text-slate-400 mt-3 leading-relaxed max-w-md">
              Connect your tools, coordinate team approvals, and run every business process from one secure workspace.
            </p>
          </div>

          <div className="space-y-4 max-w-md pt-2 border-t border-slate-800/80">
            {[
              {
                icon: ShieldCheck,
                title: "Built for Every Organization",
                desc: "Each team operates in its own private workspace with clear roles, permissions, and full visibility.",
              },
              {
                icon: Cpu,
                title: "Always-On Reliability",
                desc: "Designed to run smoothly end-to-end so critical approvals and handoffs never fall through the cracks.",
              },
              {
                icon: Sparkles,
                title: "Faster Workflow Creation",
                desc: "Go from idea to active process in minutes—built visually or with guided assistance.",
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-start gap-3">
                  <div className="h-7 w-7 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="h-3.5 w-3.5 text-slate-300" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-white">{item.title}</p>
                    <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">{item.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          Secure Workspace Access
        </p>
      </div>

      {/* Right Sign-in Form */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[420px] space-y-6 fx-enter">
          {/* Mobile Brand */}
          <div className="flex items-center gap-3 lg:hidden">
            <div className="h-10 w-10 rounded-xl bg-emerald-600 flex items-center justify-center text-white">
              <GitBranch className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">VerveFlow</h1>
              <p className="text-xs text-slate-500">Multi-tenant workflow engine</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-2xl shadow-card-hover p-7 space-y-6">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Sign in to your account</h1>
              <p className="text-xs text-slate-500 mt-1">
                Enter your tenant slug, or leave it blank for Platform Superadmin access.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-semibold text-slate-600">Tenant Slug</label>
                  <span className="text-[10px] font-medium text-slate-400">Optional for superadmin</span>
                </div>
                <div className="relative">
                  <Building2 className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={tenantSlug}
                    onChange={(e) => setTenantSlug(e.target.value)}
                    placeholder="acme (leave blank for superadmin)"
                    className="w-full pl-9 pr-3 py-2.5 text-xs bg-slate-50/70 border border-slate-200 rounded-xl font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">Email</label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    placeholder="admin@acme.io"
                    className="w-full pl-9 pr-3 py-2.5 text-xs bg-slate-50/70 border border-slate-200 rounded-xl text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">Password</label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full pl-9 pr-3 py-2.5 text-xs bg-slate-50/70 border border-slate-200 rounded-xl text-slate-900"
                  />
                </div>
              </div>

              {error && (
                <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full ui-btn-primary py-2.5 text-[13px]"
              >
                {loading ? "Signing in…" : "Sign In"}
                {!loading && <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />}
              </button>
            </form>
          </div>

          {/* Clickable Quick-Fill Demo Accounts */}
          <div className="space-y-2.5">
            <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5 px-1">
              <KeyRound className="h-3.5 w-3.5" />
              Quick-fill demo account{" "}
              <span className="font-mono text-[10px] font-normal text-slate-400">
                (Password123!)
              </span>
            </p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acct) => {
                const isSelected = email === acct.email && tenantSlug === acct.slug;
                const badgeTone =
                  acct.tone === "indigo"
                    ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                    : acct.tone === "emerald"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : acct.tone === "amber"
                    ? "bg-amber-50 text-amber-700 border-amber-200"
                    : "bg-sky-50 text-sky-700 border-sky-200";
                return (
                  <button
                    key={acct.email}
                    type="button"
                    onClick={() => applyDemo(acct.slug, acct.email)}
                    className={`text-left p-2.5 rounded-xl border bg-white/95 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-card-hover active:scale-[0.98] ${
                      isSelected
                        ? "border-teal-400 ring-2 ring-teal-500/20 shadow-card"
                        : "border-slate-200 hover:border-teal-300/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-slate-800 truncate">
                        {acct.label}
                      </span>
                      <span
                        className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full border shrink-0 ${badgeTone}`}
                      >
                        {acct.badge}
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-slate-400 mt-1 truncate">
                      {acct.slug ? `${acct.slug} · ` : ""}
                      {acct.email}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
