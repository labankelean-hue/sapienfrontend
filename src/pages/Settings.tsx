import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Plus, Trash2, Building2, Tag, User as UserIcon, Save, Car, WifiOff, MonitorSmartphone, DatabaseBackup, RefreshCw, Link2, Unlink, Smartphone, Printer } from "lucide-react";
import { toast } from "sonner";
import { API_BASE, apiCall, supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/lib/auth";
import { cacheGet, cacheSet, listRecords, replaceTableSnapshot } from "@/lib/offline-db";
import { updateProfileLocal } from "@/lib/offline-actions";
import { desktop, isDesktop, type RemoteState } from "@/lib/desktop";

type Tab = "profile" | "branches" | "categories" | "vehicles" | "payments" | "printers" | "device";

function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine;
}

async function loadCachedRows<T extends Record<string, unknown>>(
  table: string,
  cacheKey: string,
): Promise<T[]> {
  const local = await listRecords<T>(table);
  if (local.length > 0) return local;
  const cached = await cacheGet<T[]>(cacheKey);
  if (cached) return cached;
  return [];
}

export default function Settings() {
  const { hasAnyRole } = useAuth();
  const isAdmin = hasAnyRole(["admin", "super_admin"]);
  const [tab, setTab] = useState<Tab>("profile");

  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader title="Settings" subtitle="Profile, branches and product categories" />

      {!isOnline() && (
        <div className="neu p-3 mb-4 flex items-center gap-2 text-xs text-[color:var(--warning)]">
          <WifiOff className="h-4 w-4" />
          Offline: profile changes are saved locally and synced later. Branch, category and vehicle
          configuration is read-only until you reconnect.
        </div>
      )}

      <div className="flex gap-2 mb-6 flex-wrap">
        {([
          { key: "profile", label: "Profile", icon: UserIcon },
          { key: "branches", label: "Branches", icon: Building2 },
          { key: "categories", label: "Categories", icon: Tag },
          { key: "vehicles", label: "Vehicles", icon: Car },
          ...(isAdmin || hasAnyRole(["manager"]) ? [{ key: "payments", label: "Payments", icon: Smartphone } as { key: Tab; label: string; icon: any }] : []),
          ...(isDesktop() ? [{ key: "printers", label: "Printers", icon: Printer } as { key: Tab; label: string; icon: any }] : []),
          ...(isDesktop() ? [{ key: "device", label: "This device", icon: MonitorSmartphone } as { key: Tab; label: string; icon: any }] : []),
        ] as { key: Tab; label: string; icon: any }[]).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 rounded-xl text-sm flex items-center gap-2 ${
              tab === t.key ? "neu-primary text-primary-foreground" : "neu-btn"
            }`}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {tab === "profile" && <ProfilePanel />}
      {tab === "branches" && <BranchPanel canWrite={isAdmin} />}
      {tab === "categories" && <CategoryPanel canWrite={isAdmin || hasAnyRole(["manager"])} />}
      {tab === "vehicles" && <VehiclePanel canWrite={isAdmin || hasAnyRole(["manager"])} />}
      {tab === "payments" && <PaymentConfigPanel />}
      {tab === "printers" && isDesktop() && <PrinterPanel canWrite={isAdmin || hasAnyRole(["manager"])} />}
      {tab === "device" && isDesktop() && <DevicePanel />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Desktop-only panel: remote server link, sync status, backup/restore  */
/* ------------------------------------------------------------------ */

function DevicePanel() {
  const api = desktop();
  const [state, setState] = useState<RemoteState | null>(null);
  const [url, setUrl] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = async () => {
    const s = await api?.getRemoteState();
    setState(s ?? null);
    if (s?.configured && !s.linked) {
      // keep the last-used URL prefilled via remote-state configured flag
    }
  };

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const call = async (path: string, body?: unknown) => {
    const session = JSON.parse(localStorage.getItem("sapien.api.session") ?? "null");
    const res = await fetch(`${API_BASE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.message ?? `Request failed (${res.status})`);
    return json?.data ?? json;
  };

  const link = async () => {
    if (!url.trim() || !email.trim() || !password) return toast.error("Server URL, email and password are required");
    setBusy("link");
    try {
      await call("/desktop/link", { url: url.trim(), email: email.trim(), password });
      setPassword("");
      toast.success("Server linked — sync will run automatically");
      await refresh();
      void call("/desktop/sync-now", {}).catch(() => undefined);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const unlink = async () => {
    if (!confirm("Unlink the remote server? Local data is kept; queued changes stay on this device.")) return;
    setBusy("unlink");
    try {
      await call("/desktop/unlink", {});
      toast.success("Server unlinked");
      await refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    setBusy("sync");
    try {
      await call("/desktop/sync-now", {});
      toast.success("Sync started — status updates automatically");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const backup = async () => {
    setBusy("backup");
    try {
      const r = await api?.backup();
      if (r?.ok) toast.success(`Backup saved: ${r.path}`);
      else toast.error(r?.error ?? "Backup failed");
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    const pick = await api?.pickRestore();
    if (!pick?.ok || !pick.path) return;
    if (!confirm("Restore replaces the current database and restarts the app. Continue?")) return;
    setBusy("restore");
    const r = await api?.restore(pick.path);
    if (!r?.ok) {
      toast.error(r?.error ?? "Restore failed");
      setBusy(null);
    }
    // On success the app relaunches; this state is gone.
  };

  const warningText =
    state?.warning === "expired"
      ? "Reconnect deadline passed — remote sync is paused. Local POS keeps working; reconnect to resume."
      : state?.warning === "warning"
        ? `Reconnect soon — about ${Math.max(0, Math.round(state.hoursRemaining ?? 0))}h left before remote sync pauses.`
        : state?.warning === "never"
          ? "Linked but never contacted the server yet."
          : null;

  return (
    <div className="space-y-4">
      <div className="neu p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <MonitorSmartphone className="h-4 w-4 text-primary" /> This installation
          </h3>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Desktop app</span>
        </div>
        <p className="text-xs text-muted-foreground">
          All sales, stock and records are stored in the local database on this device and work
          without internet. Optionally link a central server to sync data between devices.
        </p>
        <div className="grid sm:grid-cols-2 gap-3 text-xs">
          <div className="neu p-3">
            <div className="text-muted-foreground">Local database</div>
            <div className="font-medium">SQLite — per-user app data folder</div>
          </div>
          <div className="neu p-3">
            <div className="text-muted-foreground">Unsent remote changes</div>
            <div className="font-medium">{state?.pendingRemoteOps ?? 0} queued</div>
          </div>
        </div>
      </div>

      <div className="neu p-5 space-y-3">
        <h3 className="font-semibold text-sm flex items-center gap-2">
          <Link2 className="h-4 w-4 text-primary" /> Central server sync
        </h3>

        {state?.linked ? (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="neu p-3">
                <div className="text-muted-foreground">Status</div>
                <div className="font-medium">
                  {state.authExpired ? "Credentials expired — re-link required" : state.reachable ? "Connected" : "Unreachable"}
                </div>
              </div>
              <div className="neu p-3">
                <div className="text-muted-foreground">Last contact</div>
                <div className="font-medium">{state.lastContactAt ? new Date(state.lastContactAt.replace(" ", "T") + "Z").toLocaleString() : "never"}</div>
              </div>
              <div className="neu p-3">
                <div className="text-muted-foreground">Reconnect window</div>
                <div className="font-medium">
                  {state.hoursRemaining === null ? "—" : state.hoursRemaining <= 0 ? "expired" : `${Math.round(state.hoursRemaining)}h remaining (72h rule)`}
                </div>
              </div>
              <div className="neu p-3">
                <div className="text-muted-foreground">Pending remote ops</div>
                <div className="font-medium">{state.pendingRemoteOps}</div>
              </div>
            </div>
            {warningText && (
              <div className="neu p-3 text-xs text-[color:var(--warning)] flex items-start gap-2">
                <WifiOff className="h-4 w-4 mt-0.5 shrink-0" /> {warningText}
              </div>
            )}
            <div className="flex gap-2 flex-wrap">
              <button onClick={syncNow} disabled={busy !== null} className="neu-btn px-4 py-2 rounded-xl text-sm flex items-center gap-2">
                <RefreshCw className={`h-4 w-4 ${busy === "sync" ? "animate-spin" : ""}`} /> Sync now
              </button>
              <button onClick={unlink} disabled={busy !== null} className="neu-btn px-4 py-2 rounded-xl text-sm flex items-center gap-2 text-[color:var(--destructive)]">
                <Unlink className="h-4 w-4" /> Unlink server
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Enter the address of your Sapien server (e.g. <span className="font-mono">https://pos.example.com</span>)
              and an account on it. The app will pull catalogue data and push sales automatically.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <input className="neu-input px-3 py-2 text-sm sm:col-span-2" placeholder="Server URL (https://…)" value={url} onChange={(e) => setUrl(e.target.value)} />
              <input className="neu-input px-3 py-2 text-sm" placeholder="Account email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <input className="neu-input px-3 py-2 text-sm" type="password" placeholder="Account password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <button onClick={link} disabled={busy !== null} className="neu-primary text-primary-foreground px-5 py-2.5 rounded-xl text-sm flex items-center gap-2">
              <Link2 className="h-4 w-4" /> {busy === "link" ? "Linking…" : "Link server"}
            </button>
          </div>
        )}
      </div>

      <div className="neu p-5 space-y-3">
        <h3 className="font-semibold text-sm flex items-center gap-2">
          <DatabaseBackup className="h-4 w-4 text-primary" /> Backup &amp; restore
        </h3>
        <p className="text-xs text-muted-foreground">
          Backups are full database snapshots stored in the app's data folder. Restoring replaces the
          current database and restarts the app — your current data is overwritten, so keep a backup first.
          Uninstalling the app never deletes this data automatically.
        </p>
        <div className="flex gap-2 flex-wrap">
          <button onClick={backup} disabled={busy !== null} className="neu-btn px-4 py-2 rounded-xl text-sm flex items-center gap-2">
            <DatabaseBackup className="h-4 w-4" /> {busy === "backup" ? "Backing up…" : "Create backup now"}
          </button>
          <button onClick={restore} disabled={busy !== null} className="neu-btn px-4 py-2 rounded-xl text-sm flex items-center gap-2">
            <RefreshCw className="h-4 w-4" /> {busy === "restore" ? "Restoring…" : "Restore from backup…"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProfilePanel() {
  const { user, profile, refresh } = useAuth();
  const [name, setName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(profile?.full_name ?? "");
    setPhone(profile?.phone ?? "");
  }, [profile]);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    try {
      await updateProfileLocal(user.id, { full_name: name || null, phone: phone || null });
      toast.success(
        isOnline()
          ? "Profile saved and queued for sync"
          : "Profile saved on this device — will sync when online",
      );
      if (isOnline()) await refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="neu p-6 space-y-4">
      <div>
        <label className="text-xs text-muted-foreground">Full name</label>
        <input className="neu-input w-full px-4 py-2.5 mt-1" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label className="text-xs text-muted-foreground">Phone</label>
        <input className="neu-input w-full px-4 py-2.5 mt-1" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div>
        <label className="text-xs text-muted-foreground">Email</label>
        <input disabled className="neu-input w-full px-4 py-2.5 mt-1 opacity-70" value={profile?.email ?? ""} />
      </div>
      <button disabled={saving} onClick={save} className="neu-primary text-primary-foreground px-5 py-2.5 rounded-xl flex items-center gap-2">
        <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save changes"}
      </button>
    </motion.div>
  );
}

function BranchPanel({ canWrite }: { canWrite: boolean }) {
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState({ name: "", address: "", phone: "" });

  const load = async () => {
    try {
      const { data, error } = await supabase.from("branches").select("*").order("name");
      if (error) throw error;
      setRows(data ?? []);
      void cacheSet("settings_branches", data ?? []);
      void replaceTableSnapshot("branches", (data ?? []) as unknown as Record<string, unknown>[]);
    } catch {
      const local = await loadCachedRows<Record<string, unknown>>("branches", "settings_branches");
      setRows(local);
    }
  };
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!isOnline()) return toast.error("Branch configuration requires an online connection.");
    if (!form.name.trim()) return toast.error("Name required");
    const { error } = await supabase.from("branches").insert(form);
    if (error) return toast.error(error.message);
    toast.success("Branch added");
    setForm({ name: "", address: "", phone: "" });
    load();
  };
  const remove = async (id: string) => {
    if (!isOnline()) return toast.error("Branch configuration requires an online connection.");
    if (!confirm("Delete this branch?")) return;
    const { error } = await supabase.from("branches").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    load();
  };

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="neu p-4 grid md:grid-cols-4 gap-3">
          <input className="neu-input px-3 py-2 text-sm" placeholder="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="neu-input px-3 py-2 text-sm" placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <input className="neu-input px-3 py-2 text-sm" placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <button onClick={add} className="neu-primary text-primary-foreground rounded-xl flex items-center justify-center gap-2 text-sm">
            <Plus className="h-4 w-4" /> Add branch
          </button>
        </div>
      )}
      <div className="neu p-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground border-b border-border">
              <th className="py-2 px-3">Name</th>
              <th className="py-2 px-3">Address</th>
              <th className="py-2 px-3">Phone</th>
              {canWrite && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className="border-b border-border/50">
                <td className="py-2 px-3 font-medium">{b.name}</td>
                <td className="py-2 px-3">{b.address ?? "—"}</td>
                <td className="py-2 px-3">{b.phone ?? "—"}</td>
                {canWrite && (
                  <td className="py-2 px-3 text-right">
                    <button onClick={() => remove(b.id)} className="neu-btn p-2 rounded-lg text-[color:var(--destructive)]">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CategoryPanel({ canWrite }: { canWrite: boolean }) {
  const [rows, setRows] = useState<any[]>([]);
  const [name, setName] = useState("");

  const load = async () => {
    try {
      const { data, error } = await supabase.from("product_categories").select("*").order("name");
      if (error) throw error;
      setRows(data ?? []);
      void cacheSet("settings_categories", data ?? []);
      void replaceTableSnapshot("product_categories", (data ?? []) as unknown as Record<string, unknown>[]);
    } catch {
      const local = await loadCachedRows<Record<string, unknown>>("product_categories", "settings_categories");
      setRows(local);
    }
  };
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!isOnline()) return toast.error("Category configuration requires an online connection.");
    if (!name.trim()) return;
    const { error } = await supabase.from("product_categories").insert({ name });
    if (error) return toast.error(error.message);
    toast.success("Category added");
    setName(""); load();
  };
  const remove = async (id: string) => {
    if (!isOnline()) return toast.error("Category configuration requires an online connection.");
    if (!confirm("Delete this category?")) return;
    const { error } = await supabase.from("product_categories").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    load();
  };

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="neu p-4 flex gap-2">
          <input className="neu-input flex-1 px-3 py-2 text-sm" placeholder="Category name" value={name} onChange={(e) => setName(e.target.value)} />
          <button onClick={add} className="neu-primary text-primary-foreground px-4 rounded-xl flex items-center gap-2 text-sm">
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      )}
      <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-3">
        {rows.map((c) => (
          <div key={c.id} className="neu p-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Tag className="h-4 w-4 text-primary" />
              <span className="font-medium text-sm">{c.name}</span>
            </div>
            {canWrite && (
              <button onClick={() => remove(c.id)} className="text-[color:var(--destructive)] p-1">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function VehiclePanel({ canWrite }: { canWrite: boolean }) {
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState({ plate_no: "", model: "", capacity_kg: "", notes: "" });

  const load = async () => {
    try {
      const { data, error } = await (supabase as any).from("vehicles").select("*").order("plate_no");
      if (error) throw error;
      setRows(data ?? []);
      void cacheSet("settings_vehicles", data ?? []);
    } catch {
      const local = await loadCachedRows<Record<string, unknown>>("vehicles", "settings_vehicles");
      setRows(local);
    }
  };
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!isOnline()) return toast.error("Vehicle configuration requires an online connection.");
    if (!form.plate_no.trim()) return toast.error("Plate number required");
    const { error } = await (supabase as any).from("vehicles").insert({
      plate_no: form.plate_no.trim(),
      model: form.model || null,
      capacity_kg: form.capacity_kg ? Number(form.capacity_kg) : null,
      notes: form.notes || null,
    });
    if (error) return toast.error(error.message);
    toast.success("Vehicle added");
    setForm({ plate_no: "", model: "", capacity_kg: "", notes: "" });
    load();
  };

  const toggle = async (id: string, is_active: boolean) => {
    if (!isOnline()) return toast.error("Vehicle configuration requires an online connection.");
    const { error } = await (supabase as any).from("vehicles").update({ is_active: !is_active }).eq("id", id);
    if (error) return toast.error(error.message);
    load();
  };

  const remove = async (id: string) => {
    if (!isOnline()) return toast.error("Vehicle configuration requires an online connection.");
    if (!confirm("Delete this vehicle?")) return;
    const { error } = await (supabase as any).from("vehicles").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted");
    load();
  };

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="neu p-4 grid md:grid-cols-5 gap-3">
          <input className="neu-input px-3 py-2 text-sm" placeholder="Plate no." value={form.plate_no} onChange={(e) => setForm({ ...form, plate_no: e.target.value })} />
          <input className="neu-input px-3 py-2 text-sm" placeholder="Model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          <input className="neu-input px-3 py-2 text-sm" placeholder="Capacity (kg)" type="number" value={form.capacity_kg} onChange={(e) => setForm({ ...form, capacity_kg: e.target.value })} />
          <input className="neu-input px-3 py-2 text-sm" placeholder="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <button onClick={add} className="neu-primary text-primary-foreground rounded-xl flex items-center justify-center gap-2 text-sm">
            <Plus className="h-4 w-4" /> Add vehicle
          </button>
        </div>
      )}
      <div className="neu p-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground border-b border-border">
              <th className="py-2 px-3">Plate</th>
              <th className="py-2 px-3">Model</th>
              <th className="py-2 px-3">Capacity</th>
              <th className="py-2 px-3">Notes</th>
              <th className="py-2 px-3">Status</th>
              {canWrite && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="py-6 text-center text-muted-foreground text-xs">No vehicles yet.</td></tr>
            )}
            {rows.map((v) => (
              <tr key={v.id} className="border-b border-border/50">
                <td className="py-2 px-3 font-mono font-medium">{v.plate_no}</td>
                <td className="py-2 px-3">{v.model ?? "—"}</td>
                <td className="py-2 px-3">{v.capacity_kg ? `${v.capacity_kg} kg` : "—"}</td>
                <td className="py-2 px-3 text-xs text-muted-foreground">{v.notes ?? "—"}</td>
                <td className="py-2 px-3">
                  {canWrite ? (
                    <button
                      onClick={() => toggle(v.id, v.is_active)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${v.is_active ? "bg-[color-mix(in_oklab,var(--success)_20%,transparent)] text-[color:var(--success)]" : "bg-muted text-muted-foreground"}`}
                    >
                      {v.is_active ? "Active" : "Inactive"}
                    </button>
                  ) : (
                    <span className={`text-[10px] font-semibold uppercase ${v.is_active ? "text-[color:var(--success)]" : "text-muted-foreground"}`}>
                      {v.is_active ? "Active" : "Inactive"}
                    </span>
                  )}
                </td>
                {canWrite && (
                  <td className="py-2 px-3 text-right">
                    <button onClick={() => remove(v.id)} className="neu-btn p-2 rounded-lg text-[color:var(--destructive)]">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Payment methods — administrator configuration for the canonical     */
/* tender engine. Writes go through /payments/config (validated); the   */
/* table itself syncs to desktops so checkout enforces the same rules.  */
/* ------------------------------------------------------------------ */

interface PayCfg {
  id?: string;
  scope_key: string;
  method: string;
  enabled: boolean;
  till_number: string;
  till_name: string;
  paybill_number: string;
  paybill_name: string;
  bank_name: string;
  destination_account: string;
  mode: "manual" | "provider";
  account_ref_rule: string;
}

const EMPTY_CFG: PayCfg = {
  scope_key: "default", method: "", enabled: true,
  till_number: "", till_name: "", paybill_number: "", paybill_name: "",
  bank_name: "", destination_account: "", mode: "manual", account_ref_rule: "",
};

const METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  mpesa_till: "M-Pesa Till",
  mpesa_paybill: "M-Pesa Paybill",
  mpesa_stk: "M-Pesa STK Push",
};

function PaymentConfigPanel() {
  const [rows, setRows] = useState<Record<string, PayCfg>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = async () => {
    try {
      const { data, error } = await supabase.from("payment_configs").select("*");
      if (error) throw error;
      const map: Record<string, PayCfg> = {};
      for (const r of (data as Record<string, unknown>[]) ?? []) {
        if (r.scope_key !== "default") continue;
        map[String(r.method)] = {
          id: String(r.id), scope_key: "default", method: String(r.method),
          enabled: Number(r.enabled) === 1,
          till_number: String(r.till_number ?? ""), till_name: String(r.till_name ?? ""),
          paybill_number: String(r.paybill_number ?? ""), paybill_name: String(r.paybill_name ?? ""),
          bank_name: String(r.bank_name ?? ""), destination_account: String(r.destination_account ?? ""),
          mode: r.mode === "provider" ? "provider" : "manual",
          account_ref_rule: String(r.account_ref_rule ?? ""),
        };
      }
      setRows(map);
    } catch {
      const local = await loadCachedRows<Record<string, unknown>>("payment_configs", "settings_payment_configs");
      const map: Record<string, PayCfg> = {};
      for (const r of local) {
        if (r.scope_key !== "default") continue;
        map[String(r.method)] = {
          scope_key: "default", method: String(r.method),
          enabled: Number(r.enabled) === 1,
          till_number: String(r.till_number ?? ""), till_name: String(r.till_name ?? ""),
          paybill_number: String(r.paybill_number ?? ""), paybill_name: String(r.paybill_name ?? ""),
          bank_name: String(r.bank_name ?? ""), destination_account: String(r.destination_account ?? ""),
          mode: r.mode === "provider" ? "provider" : "manual",
          account_ref_rule: String(r.account_ref_rule ?? ""),
        };
      }
      setRows(map);
    }
  };
  useEffect(() => { load(); }, []);

  const cfg = (m: string): PayCfg => rows[m] ?? { ...EMPTY_CFG, method: m };
  const setCfg = (m: string, patch: Partial<PayCfg>) =>
    setRows((prev) => ({ ...prev, [m]: { ...cfg(m), ...patch } }));

  const save = async (m: string) => {
    if (!isOnline()) return toast.error("Payment configuration requires an online connection.");
    setSaving(m);
    try {
      const c = cfg(m);
      const { error } = await apiCall("/payments/config", {
        method: "POST",
        body: {
          method: m, scope_key: "default", enabled: c.enabled, mode: c.mode,
          till_number: c.till_number || null, till_name: c.till_name || null,
          paybill_number: c.paybill_number || null, paybill_name: c.paybill_name || null,
          bank_name: c.bank_name || null, destination_account: c.destination_account || null,
          account_ref_rule: c.account_ref_rule || null,
        },
      });
      if (error) return toast.error(error.message);
      toast.success(`${METHOD_LABELS[m]} configuration saved`);
      load();
    } finally {
      setSaving(null);
    }
  };

  const field = (m: string, key: keyof PayCfg, label: string, placeholder = "") => (
    <div>
      <label className="text-[10px] text-muted-foreground uppercase">{label}</label>
      <input className="neu-input w-full px-3 py-1.5 text-sm mt-0.5" placeholder={placeholder}
        value={String(cfg(m)[key] ?? "")}
        onChange={(e) => setCfg(m, { [key]: e.target.value } as Partial<PayCfg>)} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="neu p-3 text-xs text-muted-foreground flex items-start gap-2">
        <Smartphone className="h-4 w-4 mt-0.5 shrink-0" />
        <span>
          Configuration here controls which tender methods checkout offers and where each
          collection is posted. Enabled M-Pesa channels require a destination account — funds
          are never routed to a default. STK Push credentials are server-side environment
          settings and are never shown here.
        </span>
      </div>
      {Object.keys(METHOD_LABELS).map((m) => {
        const c = cfg(m);
        return (
          <div key={m} className="neu p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">{METHOD_LABELS[m]}</h3>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={c.enabled} onChange={(e) => setCfg(m, { enabled: e.target.checked })} />
                Enabled
              </label>
            </div>
            <div className="grid md:grid-cols-3 gap-3">
              {m === "mpesa_till" && (
                <>
                  {field(m, "till_number", "Till number", "e.g. 123456")}
                  {field(m, "till_name", "Business name", "e.g. Demo Agro")}
                </>
              )}
              {m === "mpesa_paybill" && (
                <>
                  {field(m, "paybill_number", "Paybill number", "e.g. 522522")}
                  {field(m, "paybill_name", "Business/account name")}
                  {field(m, "account_ref_rule", "Account ref rule", "e.g. shop code or invoice no.")}
                </>
              )}
              {(m === "mpesa_till" || m === "mpesa_paybill" || m === "mpesa_stk") && field(m, "bank_name", "Bank / institution (optional)")}
              {field(m, "destination_account", m === "cash" ? "Cash account / register label" : "Destination account (required when enabled)", "e.g. Till 123456 → Bank X 987")}
              {m === "mpesa_stk" && (
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase">Confirmation mode</label>
                  <select className="neu-input w-full px-3 py-1.5 text-sm mt-0.5"
                    value={c.mode} onChange={(e) => setCfg(m, { mode: e.target.value as PayCfg["mode"] })}>
                    <option value="provider">Provider (STK Push / Daraja)</option>
                    <option value="manual">Manual</option>
                  </select>
                </div>
              )}
            </div>
            <div className="mt-3 flex justify-end">
              <button disabled={saving === m} onClick={() => save(m)}
                className="neu-primary text-primary-foreground px-4 py-2 rounded-xl text-sm flex items-center gap-2 disabled:opacity-50">
                <Save className="h-4 w-4" /> {saving === m ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Printer setup — terminal-local. Discovery and silent printing are   */
/* owned by the Electron main process; this panel only configures the  */
/* OS-queue printer names per document role and watches the job queue. */
/* ------------------------------------------------------------------ */

interface OsPrinterInfo {
  name: string;
  displayName?: string;
  status?: number;
  isDefault?: boolean;
}

interface PrinterCfgRow {
  id: string;
  role: string;
  printer_name: string | null;
  paper_size: string | null;
  copies: number;
  silent: number;
  updated_at: string | null;
}

interface PrintJobRow {
  id: string;
  doc_type: string;
  sale_id: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string | null;
  printed_at: string | null;
}

const JOB_TONE: Record<string, string> = {
  queued: "text-[color:var(--warning)]",
  printing: "text-[color:var(--primary)]",
  retrying: "text-[color:var(--warning)]",
  printed: "text-[color:var(--success)]",
  failed: "text-[color:var(--destructive)]",
};

function PrinterPanel({ canWrite }: { canWrite: boolean }) {
  const [printers, setPrinters] = useState<OsPrinterInfo[]>([]);
  const [cfgs, setCfgs] = useState<PrinterCfgRow[]>([]);
  const [jobs, setJobs] = useState<PrintJobRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, { printer_name: string; paper_size: string; copies: number }>>({
    receipt: { printer_name: "", paper_size: "80mm", copies: 1 },
    invoice: { printer_name: "", paper_size: "A4", copies: 1 },
  });

  const load = async () => {
    const [p, c, j] = await Promise.all([
      apiCall<OsPrinterInfo[]>("/desktop/printers"),
      apiCall<PrinterCfgRow[]>("/desktop/print-config"),
      apiCall<PrintJobRow[]>("/desktop/print-jobs"),
    ]);
    if (p.data) setPrinters(p.data);
    if (c.data) {
      setCfgs(c.data);
      setForm((prev) => {
        const next = { ...prev };
        for (const row of c.data!) {
          if (row.role in next) {
            next[row.role] = {
              printer_name: row.printer_name ?? "",
              paper_size: row.paper_size ?? next[row.role].paper_size,
              copies: row.copies ?? 1,
            };
          }
        }
        return next;
      });
    }
    if (j.data) setJobs(j.data.slice(0, 30));
  };
  useEffect(() => { void load(); const t = setInterval(() => void load(), 8000); return () => clearInterval(t); }, []);

  const saveRole = async (role: string) => {
    if (!canWrite) return;
    setBusy(role);
    try {
      const f = form[role];
      const { error } = await apiCall("/desktop/print-config", {
        method: "PUT",
        body: { role, printer_name: f.printer_name || null, paper_size: f.paper_size || null, copies: f.copies, silent: true },
      });
      if (error) return toast.error(error.message);
      toast.success(`${role === "receipt" ? "Receipt" : "Invoice"} printer saved`);
      load();
    } finally {
      setBusy(null);
    }
  };

  const testPrint = async (doc: "test_receipt" | "test_invoice") => {
    setBusy(doc);
    try {
      const { error } = await apiCall("/desktop/print/test", { method: "POST", body: { doc_type: doc } });
      if (error) return toast.error(error.message);
      toast.success("Test print queued — check the configured printer");
      setTimeout(() => void load(), 3000);
    } finally {
      setBusy(null);
    }
  };

  const retryJob = async (id: string) => {
    const { error } = await apiCall(`/desktop/print-jobs/${id}/retry`, { method: "POST" });
    if (error) return toast.error(error.message);
    toast.success("Reprint queued");
    load();
  };

  const roleCard = (role: "receipt" | "invoice", title: string, papers: string[]) => {
    const f = form[role];
    const cfg = cfgs.find((c) => c.role === role);
    return (
      <div key={role} className="neu p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold text-sm flex items-center gap-2"><Printer className="h-4 w-4" /> {title} printer</h3>
          {cfg?.printer_name && (
            <span className="text-[10px] uppercase font-semibold text-[color:var(--success)]">Configured</span>
          )}
        </div>
        <div className="grid md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <label className="text-[10px] text-muted-foreground uppercase">OS printer</label>
            <select className="neu-input w-full px-3 py-1.5 text-sm mt-0.5" disabled={!canWrite}
              value={f.printer_name}
              onChange={(e) => setForm({ ...form, [role]: { ...f, printer_name: e.target.value } })}>
              <option value="">— not configured —</option>
              {printers.map((p) => (
                <option key={p.name} value={p.name}>{p.displayName || p.name}{p.isDefault ? " (default)" : ""}</option>
              ))}
            </select>
            {f.printer_name && !printers.some((p) => p.name === f.printer_name) && (
              <div className="text-[10px] text-[color:var(--warning)] mt-1">
                This printer is not currently in the OS print queue — jobs will wait, not reroute.
              </div>
            )}
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase">Paper</label>
            <select className="neu-input w-full px-3 py-1.5 text-sm mt-0.5" disabled={!canWrite}
              value={f.paper_size}
              onChange={(e) => setForm({ ...form, [role]: { ...f, paper_size: e.target.value } })}>
              {papers.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[10px] text-muted-foreground uppercase">Copies</label>
            <input type="number" min={1} max={5} className="neu-input w-full px-3 py-1.5 text-sm mt-0.5" disabled={!canWrite}
              value={f.copies}
              onChange={(e) => setForm({ ...form, [role]: { ...f, copies: Number(e.target.value) || 1 } })} />
          </div>
        </div>
        <div className="mt-3 flex gap-2 justify-end">
          <button disabled={busy !== null || !canWrite} onClick={() => testPrint(role === "receipt" ? "test_receipt" : "test_invoice")}
            className="neu-pressable px-3 py-1.5 text-xs flex items-center gap-1 disabled:opacity-50">
            <Printer className="h-3 w-3" /> Test {role === "receipt" ? "receipt" : "invoice"}
          </button>
          {canWrite && (
            <button disabled={busy === role} onClick={() => saveRole(role)}
              className="neu-primary text-primary-foreground px-4 py-1.5 rounded-lg text-xs flex items-center gap-1 disabled:opacity-50">
              <Save className="h-3 w-3" /> {busy === role ? "Saving…" : "Save"}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="neu p-3 text-xs text-muted-foreground flex items-start gap-2">
        <Printer className="h-4 w-4 mt-0.5 shrink-0" />
        <span>
          Printing is automatic at checkout and works fully offline. Receipts go to the receipt
          printer, credit invoices to the invoice printer — jobs are never rerouted to a
          different printer. USB, Wi-Fi and Bluetooth printers all work through the Windows
          printer queue/driver; verify each with a test print. "Printed" means the OS accepted
          the job — it cannot confirm paper physically emerged.
        </span>
      </div>

      {printers.length === 0 && (
        <div className="neu p-3 text-xs text-[color:var(--warning)]">
          No OS printers discovered. Install the printer driver in Windows first, then reopen this panel.
        </div>
      )}

      {roleCard("receipt", "Receipt", ["58mm", "80mm"])}
      {roleCard("invoice", "Invoice", ["A4", "A5", "80mm"])}

      <div className="neu p-4">
        <h3 className="font-semibold text-sm mb-3">Print queue</h3>
  
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground border-b border-border">
              <th className="py-2 px-2">Time</th>
              <th className="py-2 px-2">Document</th>
              <th className="py-2 px-2">Status</th>
              <th className="py-2 px-2">Error</th>
              <th className="py-2 px-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className="border-b border-border/50">
                <td className="py-2 px-2 text-xs">{j.created_at ?? "—"}</td>
                <td className="py-2 px-2">{j.doc_type.replace("test_", "test ")}</td>
                <td className={`py-2 px-2 text-xs font-semibold ${JOB_TONE[j.status] ?? ""}`}>{j.status}</td>
                <td className="py-2 px-2 text-xs text-muted-foreground max-w-[220px] truncate" title={j.last_error ?? ""}>{j.last_error ?? "—"}</td>
                <td className="py-2 px-2 text-right">
                  {(j.status === "failed" || j.status === "queued" || j.status === "retrying") && (
                    <button onClick={() => retryJob(j.id)} className="neu-pressable px-2 py-1 text-[10px]">Retry</button>
                  )}
                </td>
              </tr>
            ))}
            {jobs.length === 0 && (
              <tr><td colSpan={5} className="py-4 text-center text-muted-foreground">No print jobs yet</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
