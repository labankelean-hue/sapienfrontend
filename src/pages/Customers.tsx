import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Users, Plus, Search, Edit2, Trash2, X, Phone, Mail } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { cacheGet, cacheSet, listRecords, mergePendingRecords, replaceTableSnapshot } from "@/lib/offline-db";
import { createCustomerLocal, deleteCustomerLocal, updateCustomerLocal } from "@/lib/offline-actions";

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  credit_limit: number;
  current_balance: number;
  notes: string | null;
  is_active: boolean;
  is_wholesale_account?: boolean | number | null;
  wholesale_credit_limit?: number | null;
}

interface FormState {
  id?: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  credit_limit: string;
  notes: string;
  is_active: boolean;
  is_wholesale_account: boolean;
  wholesale_credit_limit: string;
}

const empty: FormState = { name: "", phone: "", email: "", address: "", credit_limit: "0", notes: "", is_active: true, is_wholesale_account: false, wholesale_credit_limit: "" };

export default function Customers() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "super_admin", "manager"]);
  const canCreate = hasAnyRole(["admin", "super_admin", "manager", "cashier"]);
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [openForm, setOpenForm] = useState(false);
  const [form, setForm] = useState<FormState>(empty);

  const { data: customers = [], isLoading } = useQuery<Customer[]>({
    queryKey: ["customers"],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("customers").select("*").order("name");
        if (error) throw error;
        const serverRows = (data as Customer[]) ?? [];
        const rows = (await mergePendingRecords(
          "customers",
          serverRows as unknown as Record<string, unknown>[],
        )) as unknown as Customer[];
        void replaceTableSnapshot("customers", rows as unknown as Record<string, unknown>[]);
        void cacheSet("customers_all", rows);
        return rows.sort((a, b) => a.name.localeCompare(b.name));
      } catch (e) {
        const local = await listRecords<Customer>("customers");
        if (local.length > 0) {
          return local.sort((a, b) => a.name.localeCompare(b.name));
        }
        const cached = await cacheGet<Customer[]>("customers_all");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return customers;
    return customers.filter(
      (c) => c.name.toLowerCase().includes(s) || (c.phone ?? "").includes(s),
    );
  }, [customers, search]);

  const save = useMutation({
    mutationFn: async (f: FormState) => {
      if (!user) throw new Error("Not signed in");
      const payload = {
        name: f.name,
        phone: f.phone || null,
        email: f.email || null,
        address: f.address || null,
        credit_limit: Number(f.credit_limit) || 0,
        notes: f.notes || null,
        is_active: f.is_active,
        is_wholesale_account: f.is_wholesale_account,
        wholesale_credit_limit: f.wholesale_credit_limit.trim() === "" ? null : Number(f.wholesale_credit_limit) || 0,
      };
      if (f.id) await updateCustomerLocal(user.id, f.id, payload);
      else await createCustomerLocal(user.id, payload);
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Saved on this device — will sync when online"
          : (form.id ? "Customer updated" : "Customer created"),
      );
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.invalidateQueries({ queryKey: ["customers_min"] });
      setOpenForm(false); setForm(empty);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error("Not signed in");
      await deleteCustomerLocal(user.id, id);
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Delete saved locally — will sync when online"
          : "Customer deleted",
      );
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.invalidateQueries({ queryKey: ["customers_min"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openEdit = (c: Customer) => {
    setForm({
      id: c.id, name: c.name,
      phone: c.phone ?? "", email: c.email ?? "", address: c.address ?? "",
      credit_limit: String(c.credit_limit), notes: c.notes ?? "", is_active: c.is_active,
      is_wholesale_account: c.is_wholesale_account === true || Number(c.is_wholesale_account) === 1,
      wholesale_credit_limit: c.wholesale_credit_limit == null ? "" : String(c.wholesale_credit_limit),
    });
    setOpenForm(true);
  };

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Customers"
        subtitle="Customer directory, credit terms and balances"
        actions={
          canCreate && (
            <button className="neu-success px-5 py-2.5 flex items-center gap-2 text-sm font-semibold text-white"
              onClick={() => { setForm(empty); setOpenForm(true); }}>
              <Plus className="h-4 w-4" /> Add Customer
            </button>
          )
        }
      />

      <div className="neu p-4 mb-4">
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or phone…"
            className="flex-1 bg-transparent outline-none text-sm" />
        </div>
      </div>

      {isLoading ? (
        <div className="neu p-8 text-center text-muted-foreground">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="neu p-8 text-center text-muted-foreground">No customers.</div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((c) => {
            const overLimit = c.credit_limit > 0 && c.current_balance > c.credit_limit;
            return (
              <motion.div key={c.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="neu p-5">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <div className="neu-primary w-10 h-10 rounded-xl flex items-center justify-center">
                      <Users className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="font-semibold flex items-center gap-2">
                        {c.name}
                        {c.is_wholesale_account === true || Number(c.is_wholesale_account) === 1 ? (
                          <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[color:var(--warning)]/15 text-[color:var(--warning)]">Wholesale</span>
                        ) : null}
                      </div>
                      {c.phone && <div className="text-xs text-muted-foreground flex items-center gap-1"><Phone className="h-3 w-3" />{c.phone}</div>}
                      {c.email && <div className="text-xs text-muted-foreground flex items-center gap-1"><Mail className="h-3 w-3" />{c.email}</div>}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {canManage && (
                      <>
                        <button className="neu-pressable p-1.5" onClick={() => openEdit(c)}><Edit2 className="h-3.5 w-3.5" /></button>
                        <button className="neu-pressable p-1.5 text-destructive"
                          onClick={() => confirm(`Delete ${c.name}?`) && remove.mutate(c.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <div className="neu-inset-sm p-3">
                    <div className="text-xs text-muted-foreground">Credit limit</div>
                    <div className="font-semibold">{money(c.credit_limit)}</div>
                  </div>
                  <div className="neu-inset-sm p-3">
                    <div className="text-xs text-muted-foreground">Owed</div>
                    <div className={`font-semibold ${overLimit ? "text-destructive" : c.current_balance > 0 ? "text-[color:var(--warning)]" : ""}`}>
                      {money(c.current_balance)}
                    </div>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {openForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">{form.id ? "Edit customer" : "New customer"}</h2>
              <button onClick={() => setOpenForm(false)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}
              className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Name *</label>
                <input required className="neu-input" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Phone</label>
                <input className="neu-input" value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Email</label>
                <input type="email" className="neu-input" value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Address</label>
                <input className="neu-input" value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Credit limit (KSh)</label>
                <input type="number" step="0.01" className="neu-input" value={form.credit_limit}
                  onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} />
              </div>
              {form.is_wholesale_account && (
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Wholesale credit limit (KSh)</label>
                  <input type="number" step="0.01" min="0" className="neu-input" value={form.wholesale_credit_limit}
                    placeholder="Blank = use shared credit limit"
                    onChange={(e) => setForm({ ...form, wholesale_credit_limit: e.target.value })} />
                  <div className="text-[10px] text-muted-foreground mt-1">Dedicated ceiling for wholesale credit sales; blank falls back to the shared credit limit.</div>
                </div>
              )}
              <div className="md:col-span-2 flex items-center gap-2">
                <input type="checkbox" id="is_wholesale_account" checked={form.is_wholesale_account}
                  onChange={(e) => setForm({ ...form, is_wholesale_account: e.target.checked })} />
                <label htmlFor="is_wholesale_account" className="text-xs font-medium text-muted-foreground">
                  Wholesale account — eligible for Distributor POS sales
                </label>
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
                <textarea className="neu-input min-h-[70px]" value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
              <div className="md:col-span-2 flex justify-end gap-2">
                <button type="button" onClick={() => setOpenForm(false)} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={save.isPending}
                  className="neu-success px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">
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
