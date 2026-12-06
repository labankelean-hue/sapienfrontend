import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Shield, User as UserIcon, Check, UserPlus, X, Loader2, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { supabase, API_BASE } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { useAuth, type AppRole } from "@/lib/auth";
import { dateShort } from "@/lib/format";
import { cacheGet, cacheSet, listRecords } from "@/lib/offline-db";
import { useRemoteReady } from "@/hooks/useRemoteReady";

const ALL_ROLES: AppRole[] = ["super_admin", "admin", "manager", "cashier", "distributor", "driver"];
const ASSIGNABLE_ROLES: AppRole[] = ["admin", "manager", "cashier", "distributor", "driver"];

interface Row {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  branch_id: string | null;
  created_at?: string;
  roles: AppRole[];
  branch_name?: string | null;
}

export default function Staff() {
  const { hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "super_admin"]);
  const [rows, setRows] = useState<Row[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    phone: "",
    password: "",
    role: "cashier" as AppRole,
    branch_id: "",
  });
  const remoteReady = useRemoteReady();

  const submitNewStaff = async () => {
    if (submitting) return;
    if (!remoteReady) {
      toast.error("Creating staff accounts requires a linked server connection.");
      return;
    }
    setSubmitting(true);
    try {
      const session = JSON.parse(localStorage.getItem("sapien.api.session") ?? "null");
      const res = await fetch(`${API_BASE}/staff`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          full_name: form.full_name,
          email: form.email,
          phone: form.phone,
          password: form.password,
          role: form.role,
          branch_id: form.branch_id || null,
        }),
      });
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(body?.message || `Request failed (${res.status})`);
      toast.success("Staff account created");
      setShowAdd(false);
      setForm({ full_name: "", email: "", phone: "", password: "", role: "cashier", branch_id: "" });
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const [{ data: profs, error: pErr }, { data: rls, error: rErr }, { data: brs, error: bErr }] =
        await Promise.all([
          supabase.from("profiles").select("id,full_name,email,phone,is_active,branch_id,created_at,branch:branches(name)"),
          supabase.from("user_roles").select("user_id,role"),
          supabase.from("branches").select("id,name").order("name"),
        ]);
      if (pErr || rErr || bErr) throw pErr ?? rErr ?? bErr;

      const byUser = new Map<string, AppRole[]>();
      ((rls ?? []) as { user_id: string; role: AppRole }[]).forEach((r) => {
        const list = byUser.get(r.user_id) ?? [];
        list.push(r.role);
        byUser.set(r.user_id, list);
      });
      const rows = ((profs ?? []) as any[]).map((p) => ({
        ...p,
        roles: byUser.get(p.id) ?? [],
        branch_name: p.branch?.name ?? null,
      }));
      setRows(rows);
      setBranches(brs ?? []);
      void cacheSet("staff_rows", rows);
      void cacheSet("staff_branches", brs ?? []);
    } catch {
      const [localProfiles, localRoles, localBranches] = await Promise.all([
        listRecords<Record<string, unknown>>("profiles"),
        listRecords<{ user_id: string; role: AppRole }>("user_roles"),
        listRecords<{ id: string; name: string }>("branches"),
      ]);
      const byUser = new Map<string, AppRole[]>();
      localRoles.forEach((r) => {
        const list = byUser.get(r.user_id) ?? [];
        list.push(r.role);
        byUser.set(r.user_id, list);
      });
      const branchMap = new Map(localBranches.map((b) => [b.id, b.name]));
      const localRows: Row[] = localProfiles.map((p) => ({
        id: String(p.id),
        full_name: (p.full_name as string | null) ?? null,
        email: (p.email as string | null) ?? null,
        phone: (p.phone as string | null) ?? null,
        is_active: Boolean(p.is_active ?? true),
        branch_id: (p.branch_id as string | null) ?? null,
        created_at: p.created_at as string | undefined,
        roles: byUser.get(String(p.id)) ?? [],
        branch_name: p.branch_id ? branchMap.get(String(p.branch_id)) ?? null : null,
      }));

      if (localRows.length > 0) {
        setRows(localRows);
        setBranches(localBranches);
      } else {
        setRows((await cacheGet<Row[]>("staff_rows")) ?? []);
        setBranches((await cacheGet<{ id: string; name: string }[]>("staff_branches")) ?? []);
      }
      toast("Loaded cached staff data. Changes to roles require an online connection.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const requireOnline = () => {
    if (remoteReady) return true;
    toast.error("Staff, role and branch changes require an online connection. Nothing was changed.");
    return false;
  };

  const toggleRole = async (userId: string, role: AppRole, present: boolean) => {
    if (!canManage || !requireOnline()) return;
    if (present) {
      const { error } = await supabase.from("user_roles").delete().eq("user_id", userId).eq("role", role);
      if (error) return toast.error(error.message);
    } else {
      const { error } = await supabase.from("user_roles").insert({ user_id: userId, role });
      if (error) return toast.error(error.message);
    }
    toast.success("Role updated");
    load();
  };

  const toggleActive = async (userId: string, active: boolean) => {
    if (!canManage || !requireOnline()) return;
    const { error } = await supabase.from("profiles").update({ is_active: !active }).eq("id", userId);
    if (error) return toast.error(error.message);
    toast.success(active ? "Deactivated" : "Activated");
    load();
  };

  const setBranch = async (userId: string, branchId: string) => {
    if (!canManage || !requireOnline()) return;
    const { error } = await supabase.from("profiles").update({ branch_id: branchId || null }).eq("id", userId);
    if (error) return toast.error(error.message);
    toast.success("Branch updated");
    load();
  };

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader
          title="Staff & Roles"
          subtitle={canManage ? "Manage staff access, roles and branch assignments" : "View-only"}
        />
        {canManage && (
          <button
            onClick={() => setShowAdd(true)}
            disabled={!remoteReady}
            title={!remoteReady ? "Staff accounts can only be created with a linked server" : undefined}
            className="neu-success px-4 py-2.5 text-sm font-semibold flex items-center gap-2 text-white disabled:opacity-50"
          >
            <UserPlus className="h-4 w-4" /> Add Staff
          </button>
        )}
      </div>

      {!remoteReady && (
        <div className="neu p-3 mb-4 flex items-center gap-2 text-xs text-[color:var(--warning)]">
          <WifiOff className="h-4 w-4" />
          Offline: showing cached staff and roles. Role, branch and account changes are disabled until you reconnect.
        </div>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-md p-6 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">Create staff account</h2>
              <button onClick={() => setShowAdd(false)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <NewField label="Full name" value={form.full_name} onChange={(v) => setForm({ ...form, full_name: v })} />
              <NewField label="Email" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
              <NewField label="Phone number" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />
              <NewField label="Password" type="password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} />
              <label className="block">
                <span className="text-xs font-medium text-muted-foreground mb-1.5 block">Role</span>
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value as AppRole })}
                  className="neu-input w-full text-sm"
                >
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r} value={r}>{r.replace("_", " ")}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-muted-foreground mb-1.5 block">Branch (optional)</span>
                <select
                  value={form.branch_id}
                  onChange={(e) => setForm({ ...form, branch_id: e.target.value })}
                  className="neu-input w-full text-sm"
                >
                  <option value="">No branch</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setShowAdd(false)} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
              <button
                disabled={submitting || !remoteReady}
                onClick={submitNewStaff}
                className="neu-success px-4 py-2 text-sm font-semibold flex items-center gap-2 text-white disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Create account
              </button>
            </div>
          </motion.div>
        </div>
      )}


      {loading ? (
        <div className="neu p-8 text-center text-muted-foreground">Loading staff…</div>
      ) : (
        <div className="grid gap-4">
          {rows.map((r, i) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.03 }}
              className="neu p-5"
            >
              <div className="flex flex-wrap items-start gap-4 justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl neu-inset-sm flex items-center justify-center">
                    <UserIcon className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <div className="font-semibold">{r.full_name ?? "Unnamed"}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.email ?? "—"} {r.phone ? `· ${r.phone}` : ""}
                    </div>
                    {r.created_at && <div className="text-[11px] text-muted-foreground mt-0.5">Joined {dateShort(r.created_at)}</div>}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <select
                    disabled={!canManage}
                    value={r.branch_id ?? ""}
                    onChange={(e) => setBranch(r.id, e.target.value)}
                    className="neu-input px-3 py-2 text-sm"
                  >
                    <option value="">No branch</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <button
                    disabled={!canManage}
                    onClick={() => toggleActive(r.id, r.is_active)}
                    className={`px-3 py-2 rounded-xl text-xs font-medium ${
                      r.is_active ? "bg-[color-mix(in_oklab,var(--success)_20%,transparent)] text-[color:var(--success)]"
                                  : "neu-inset-sm text-muted-foreground"
                    }`}
                  >
                    {r.is_active ? "Active" : "Inactive"}
                  </button>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {ALL_ROLES.map((role) => {
                  const active = r.roles.includes(role);
                  return (
                    <button
                      key={role}
                      disabled={!canManage}
                      onClick={() => toggleRole(r.id, role, active)}
                      className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition ${
                        active ? "neu-primary text-primary-foreground" : "neu-btn"
                      }`}
                    >
                      {active && <Check className="h-3 w-3" />}
                      <Shield className="h-3 w-3" /> {role.replace("_", " ")}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}


function NewField({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted-foreground mb-1.5 block">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="neu-inset-sm w-full px-3 py-2 bg-transparent outline-none text-sm"
      />
    </label>
  );
}
