import { useState } from "react";
import { Building2, ArrowLeft, Plus, Pause, Play, Trash2, KeyRound } from "lucide-react";
import { apiRequest } from "../lib/api.ts";

interface PlatformAdminPageProps {
  onBack: () => void;
}

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended";
  timezone: string;
  rate_limit_ceiling: number;
  created_at: string;
}

export default function PlatformAdminPage({ onBack }: PlatformAdminPageProps) {
  const [adminKey, setAdminKey] = useState("");
  const [tenants, setTenants] = useState<TenantRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [rateLimitCeiling, setRateLimitCeiling] = useState(60);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("Password123!");

  const headers = { "x-platform-admin-key": adminKey.trim() };

  const loadTenants = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ tenants: TenantRow[] }>("/api/v1/admin/tenants", { headers });
      setTenants(res.tenants);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tenants");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOkMsg(null);
    try {
      await apiRequest("/api/v1/admin/tenants", {
        method: "POST",
        headers,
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
      setOkMsg(`Tenant '${slug}' provisioned!`);
      setName("");
      setSlug("");
      setAdminName("");
      setAdminEmail("");
      await loadTenants();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create tenant");
    }
  };

  const toggleStatus = async (t: TenantRow) => {
    const action = t.status === "active" ? "suspend" : "activate";
    await apiRequest(`/api/v1/admin/tenants/${t.id}/${action}`, { method: "POST", headers });
    await loadTenants();
  };

  const handleDelete = async (t: TenantRow) => {
    if (!confirm(`Permanently delete tenant '${t.slug}' and ALL of its data?`)) return;
    await apiRequest(`/api/v1/admin/tenants/${t.id}`, { method: "DELETE", headers });
    await loadTenants();
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={onBack} className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <Building2 className="h-5 w-5 text-emerald-600" /> Platform Admin — Tenant Provisioning
              </h1>
              <p className="text-xs text-slate-500">Create, suspend, reactivate, and delete tenants.</p>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[260px]">
            <label className="block text-xs font-medium text-slate-600 mb-1 flex items-center gap-1">
              <KeyRound className="h-3.5 w-3.5" /> PLATFORM_ADMIN_KEY (from .env)
            </label>
            <input
              type="password"
              value={adminKey}
              onChange={(e) => setAdminKey(e.target.value)}
              placeholder="Paste PLATFORM_ADMIN_KEY from .env"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <button
            onClick={loadTenants}
            disabled={!adminKey.trim()}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
          >
            Load Tenants
          </button>
        </div>

        {error && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {error}
          </div>
        )}
        {okMsg && (
          <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            {okMsg}
          </div>
        )}

        {tenants && (
          <>
            <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Plus className="h-4 w-4 text-emerald-600" /> Provision New Tenant
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input required placeholder="Organization Name" value={name} onChange={(e) => setName(e.target.value)} className="px-3 py-1.5 text-xs border rounded-lg" />
                <input required placeholder="slug (lowercase)" value={slug} onChange={(e) => setSlug(e.target.value)} className="px-3 py-1.5 text-xs font-mono border rounded-lg" />
                <input required placeholder="Timezone (UTC)" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="px-3 py-1.5 text-xs border rounded-lg" />
                <input required type="number" min={1} placeholder="Rate limit/min" value={rateLimitCeiling} onChange={(e) => setRateLimitCeiling(Number(e.target.value))} className="px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input required placeholder="Initial Admin Name" value={adminName} onChange={(e) => setAdminName(e.target.value)} className="px-3 py-1.5 text-xs border rounded-lg" />
                <input required type="email" placeholder="Initial Admin Email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} className="px-3 py-1.5 text-xs border rounded-lg" />
                <input required type="password" placeholder="Admin Password (8+ chars)" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} className="px-3 py-1.5 text-xs border rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-lg">
                Create Tenant
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 text-left">
                  <tr>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Slug</th>
                    <th className="px-4 py-2.5">Timezone</th>
                    <th className="px-4 py-2.5">Rate Limit</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{t.name}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{t.slug}</td>
                      <td className="px-4 py-2.5 text-slate-600">{t.timezone}</td>
                      <td className="px-4 py-2.5 text-slate-600">{t.rate_limit_ceiling}/min</td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${t.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                          {t.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-2">
                        <button onClick={() => toggleStatus(t)} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 underline">
                          {t.status === "active" ? <><Pause className="h-3 w-3" /> Suspend</> : <><Play className="h-3 w-3" /> Activate</>}
                        </button>
                        <button onClick={() => handleDelete(t)} className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800 underline">
                          <Trash2 className="h-3 w-3" /> Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
