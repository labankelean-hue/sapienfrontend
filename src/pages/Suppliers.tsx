import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Truck, Plus, Search, Edit2, Trash2, Phone, Mail, MapPin, X, Clock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listOutbox, listRecords, replaceTableSnapshot } from "@/lib/offline-db";
import { createSupplierLocal, updateSupplierLocal } from "@/lib/offline-actions";

interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  contact_person: string | null;
  notes: string | null;
  is_active: boolean;
}

interface FormState {
  id?: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  contact_person: string;
  notes: string;
  is_active: boolean;
}

const empty: FormState = {
  name: "", phone: "", email: "", address: "", contact_person: "", notes: "", is_active: true,
};

const CACHE_KEY = "suppliers_all";

export default function Suppliers() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "super_admin", "manager"]);
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [openForm, setOpenForm] = useState(false);
  const [form, setForm] = useState<FormState>(empty);

  const { data: suppliers = [], isLoading } = useQuery<Supplier[]>({
    queryKey: ["suppliers", user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("suppliers").select("*").order("name");
        if (error) throw error;
        const rows = (data as Supplier[]) ?? [];
        void replaceTableSnapshot("suppliers", rows as unknown as Record<string, unknown>[]);
        void cacheSet(CACHE_KEY, rows);
        return rows;
      } catch (e) {
        const local = await listRecords<Supplier>("suppliers");
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        const cached = await cacheGet<Supplier[]>(CACHE_KEY);
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: pendingIds = new Set<string>() } = useQuery<Set<string>>({
    queryKey: ["supplier_pending_ids", user?.id, live.pending, live.failed],
    enabled: !!user?.id,
    queryFn: async () => {
      const ops = await listOutbox(user!.id);
      return new Set(
        ops
          .filter((op) => op.target?.startsWith("suppliers:"))
          .map((op) => String(op.target).slice("suppliers:".length)),
      );
    },
  });

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return suppliers;
    return suppliers.filter(
      (x) =>
        x.name.toLowerCase().includes(s) ||
        (x.phone ?? "").includes(s) ||
        (x.contact_person ?? "").toLowerCase().includes(s),
    );
  }, [suppliers, search]);

  const save = useMutation({
    mutationFn: async (f: FormState) => {
      if (!user) throw new Error("Not signed in");
      const payload = {
        name: f.name,
        phone: f.phone || null,
        email: f.email || null,
        address: f.address || null,
        contact_person: f.contact_person || null,
        notes: f.notes || null,
        is_active: f.is_active,
      };
      if (f.id) await updateSupplierLocal(user.id, f.id, payload);
      else await createSupplierLocal(user.id, payload);
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? form.id
            ? "Supplier change saved on this device — pending sync"
            : "Supplier saved on this device — pending sync"
          : form.id
            ? "Supplier change queued for the server"
            : "Supplier queued for the server",
      );
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      qc.invalidateQueries({ queryKey: ["supplier_pending_ids"] });
      setOpenForm(false);
      setForm(empty);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("suppliers").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Supplier deleted");
      qc.invalidateQueries({ queryKey: ["suppliers"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openEdit = (s: Supplier) => {
    setForm({
      id: s.id,
      name: s.name,
      phone: s.phone ?? "",
      email: s.email ?? "",
      address: s.address ?? "",
      contact_person: s.contact_person ?? "",
      notes: s.notes ?? "",
      is_active: s.is_active,
    });
    setOpenForm(true);
  };

  const offline = typeof navigator !== "undefined" && !navigator.onLine;

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Suppliers"
        subtitle="Vendors, contacts and payables"
        actions={
          canManage && (
            <button
              className="neu-pressable neu-primary px-4 py-2 flex items-center gap-2 text-sm font-medium"
              onClick={() => { setForm(empty); setOpenForm(true); }}
            >
              <Plus className="h-4 w-4" /> New supplier
            </button>
          )
        }
      />

      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing the last synced supplier list. Creating and editing suppliers works
          offline; deleting a supplier requires a connection.
        </div>
      )}

      <div className="neu p-4 mb-4">
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search suppliers…"
            className="flex-1 bg-transparent outline-none text-sm"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="neu p-8 text-center text-muted-foreground">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="neu p-8 text-center text-muted-foreground">No suppliers.</div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((s) => (
            <motion.div
              key={s.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="neu p-5"
            >
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="neu-primary w-10 h-10 rounded-xl flex items-center justify-center">
                    <Truck className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="font-semibold">{s.name}</div>
                    {s.contact_person && (
                      <div className="text-xs text-muted-foreground">{s.contact_person}</div>
                    )}
                    {pendingIds.has(s.id) && (
                      <div className="text-[10px] text-[color:var(--warning)] flex items-center gap-1 mt-0.5">
                        <Clock className="h-3 w-3" /> pending sync
                      </div>
                    )}
                  </div>
                </div>
                {canManage && (
                  <div className="flex gap-1">
                    <button className="neu-pressable p-1.5" onClick={() => openEdit(s)}>
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      className="neu-pressable p-1.5 text-destructive disabled:opacity-40"
                      disabled={offline || remove.isPending}
                      title={offline ? "Deleting a supplier requires a connection" : "Delete supplier"}
                      onClick={() => confirm(`Delete ${s.name}?`) && remove.mutate(s.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div className="space-y-1.5 text-sm">
                {s.phone && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="h-3.5 w-3.5" /> {s.phone}
                  </div>
                )}
                {s.email && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Mail className="h-3.5 w-3.5" /> {s.email}
                  </div>
                )}
                {s.address && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" /> {s.address}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {openForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-xl p-6 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">{form.id ? "Edit supplier" : "New supplier"}</h2>
              <button onClick={() => setOpenForm(false)} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
            >
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Name *</label>
                <input required className="neu-input" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Contact person</label>
                <input className="neu-input" value={form.contact_person}
                  onChange={(e) => setForm({ ...form, contact_person: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Phone</label>
                <input className="neu-input" value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Email</label>
                <input type="email" className="neu-input" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Address</label>
                <input className="neu-input" value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
                <textarea className="neu-input min-h-[80px]" value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="md:col-span-2 flex justify-end gap-2">
                <button type="button" onClick={() => setOpenForm(false)}
                  className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={save.isPending}
                  className="neu-pressable neu-primary px-4 py-2 text-sm font-medium">
                  {save.isPending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
}
