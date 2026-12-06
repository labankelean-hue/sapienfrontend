import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Clock, Play, Square, DollarSign, CreditCard, Smartphone, TrendingUp, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money, dateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useOpenShift } from "@/hooks/useOpenShift";
import { cacheGet, cacheSet, listRecords, replaceTableSnapshot } from "@/lib/offline-db";
import { closeShiftLocal, openShiftLocal } from "@/lib/offline-actions";

interface ShiftRow {
  id: string;
  cashier_id: string;
  branch_id: string;
  status: "open" | "closed";
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  closing_cash: number | null;
  expected_cash: number;
  total_sales: number;
  total_cash: number;
  total_mpesa: number;
  total_card: number;
  total_credit: number;
  notes: string | null;
  branches: { name: string } | null;
  profiles: { full_name: string | null; email: string | null } | null;
}

export default function Shifts() {
  const { user, hasAnyRole } = useAuth();
  const isAdminView = hasAnyRole(["admin", "super_admin", "manager"]);
  const qc = useQueryClient();
  const openShift = useOpenShift();
  const [openStart, setOpenStart] = useState(false);
  const [openClose, setOpenClose] = useState(false);
  const [openingCash, setOpeningCash] = useState("0");
  const [closingCash, setClosingCash] = useState("0");
  const [notes, setNotes] = useState("");
  const [branchId, setBranchId] = useState("");
  const [cashierFilter, setCashierFilter] = useState("");

  const { data: branches = [] } = useQuery({
    queryKey: ["branches_min"],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("branches").select("id,name").order("name");
        if (error) throw error;
        const rows = data ?? [];
        void cacheSet("branches_min", rows);
        return rows;
      } catch (e) {
        const cached = await cacheGet<{ id: string; name: string }[]>("branches_min");
        if (cached) return cached;
        const local = await listRecords<{ id: string; name: string; is_active?: boolean }>("branches");
        if (local.length) return local.map((b) => ({ id: b.id, name: b.name }));
        throw e;
      }
    },
  });

  const { data: shifts = [] } = useQuery<ShiftRow[]>({
    queryKey: ["shifts_recent", isAdminView, user?.id],
    queryFn: async () => {
      const runQuery = async (withProfile: boolean) => {
        let q = supabase
          .from("shifts")
          .select(
            withProfile
              ? "*, branches(name), profiles!shifts_cashier_id_fkey(full_name,email)"
              : "*, branches(name)",
          )
          .order("opened_at", { ascending: false })
          .limit(isAdminView ? 200 : 30);
        if (!isAdminView && user?.id) q = q.eq("cashier_id", user.id);
        return q;
      };
      try {
        const { data, error } = await runQuery(true);
        if (error) {
          const { data: d2, error: e2 } = await runQuery(false);
          if (e2) throw e2;
          const rows = (d2 as unknown as ShiftRow[]) ?? [];
          void replaceTableSnapshot("shifts", rows as unknown as Record<string, unknown>[]);
          return rows;
        }
        const rows = (data as unknown as ShiftRow[]) ?? [];
        void replaceTableSnapshot("shifts", rows as unknown as Record<string, unknown>[]);
        return rows;
      } catch (e) {
        const local = await listRecords<ShiftRow>("shifts");
        const own = isAdminView ? local : local.filter((s) => s.cashier_id === user?.id);
        if (own.length > 0) {
          return own.sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)));
        }
        throw e;
      }
    },
  });

  const filteredShifts = cashierFilter
    ? shifts.filter((s) => {
        const name = (s.profiles?.full_name || s.profiles?.email || "").toLowerCase();
        return name.includes(cashierFilter.toLowerCase());
      })
    : shifts;

  const start = useMutation({
    mutationFn: async () => {
      if (!branchId) throw new Error("Select branch");
      if (!user) throw new Error("Not signed in");
      await openShiftLocal(user.id, { branchId, openingCash: Number(openingCash) || 0 });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Shift opened on this device — will sync when online"
          : "Shift opened",
      );
      qc.invalidateQueries({ queryKey: ["open_shift"] });
      qc.invalidateQueries({ queryKey: ["shifts_recent"] });
      setOpenStart(false); setOpeningCash("0"); setBranchId("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const close = useMutation({
    mutationFn: async () => {
      if (!openShift.data) throw new Error("No open shift");
      if (!user) throw new Error("Not signed in");
      await closeShiftLocal(user.id, openShift.data.id, {
        closingCash: Number(closingCash) || 0,
        notes: notes || null,
      });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Shift close saved locally — will sync when online"
          : "Shift closed",
      );
      qc.invalidateQueries({ queryKey: ["open_shift"] });
      qc.invalidateQueries({ queryKey: ["shifts_recent"] });
      setOpenClose(false); setClosingCash("0"); setNotes("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const current = openShift.data;

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Shifts"
        subtitle="Open and close cashier shifts, reconcile cash"
        actions={
          current ? (
            <button className="neu-success px-4 py-2 flex items-center gap-2 text-sm font-semibold text-white"
              onClick={() => setOpenClose(true)}>
              <Square className="h-4 w-4" /> Close shift
            </button>
          ) : (
            <button className="neu-success px-4 py-2 flex items-center gap-2 text-sm font-semibold text-white"
              onClick={() => setOpenStart(true)}>
              <Play className="h-4 w-4" /> Open shift
            </button>
          )
        }
      />

      {current && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="neu p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="neu-primary w-11 h-11 rounded-xl flex items-center justify-center">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs uppercase tracking-wider text-[color:var(--success)] font-semibold">Live shift</div>
                <div className="font-bold text-lg">Opened {dateTime(current.opened_at)}</div>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <MiniStat label="Opening cash" value={money(current.opening_cash)} icon={DollarSign} />
            <MiniStat label="Total sales" value={money(current.total_sales)} icon={TrendingUp} />
            <MiniStat label="Expected cash" value={money(current.expected_cash ?? current.opening_cash)} icon={DollarSign} />
            <MiniStat label="M-Pesa" value={money((current as unknown as { total_mpesa: number }).total_mpesa)} icon={Smartphone} />
          </div>
        </motion.div>
      )}

      <div className="flex items-center justify-between mt-6 mb-3 gap-3 flex-wrap">
        <h3 className="font-semibold">
          {isAdminView ? "All shifts (admin view)" : "My recent shifts"}
        </h3>
        {isAdminView && (
          <input
            type="search"
            placeholder="Filter by cashier name…"
            value={cashierFilter}
            onChange={(e) => setCashierFilter(e.target.value)}
            className="neu-input max-w-[240px] text-sm"
          />
        )}
      </div>
      <div className="neu p-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="p-3">Opened</th>
              <th className="p-3">Closed</th>
              <th className="p-3">Cashier</th>
              <th className="p-3">Branch</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Cash</th>
              <th className="p-3 text-right">M-Pesa</th>
              <th className="p-3 text-right">Credit</th>
              <th className="p-3 text-right">Sales</th>
            </tr>
          </thead>
          <tbody>
            {filteredShifts.map((s) => {
              const cashier =
                s.profiles?.full_name ||
                s.profiles?.email ||
                (s.cashier_id === user?.id ? "You" : "—");
              return (
                <tr key={s.id} className="border-t border-border/50">
                  <td className="p-3 text-xs">{dateTime(s.opened_at)}</td>
                  <td className="p-3 text-xs">{dateTime(s.closed_at)}</td>
                  <td className="p-3 font-medium">{cashier}</td>
                  <td className="p-3">{s.branches?.name ?? "—"}</td>
                  <td className="p-3">
                    <span className={`text-xs font-semibold uppercase ${s.status === "open" ? "text-[color:var(--success)]" : "text-muted-foreground"}`}>
                      {s.status}
                    </span>
                  </td>
                  <td className="p-3 text-right">{money(s.total_cash)}</td>
                  <td className="p-3 text-right">{money(s.total_mpesa)}</td>
                  <td className="p-3 text-right">{money(s.total_credit)}</td>
                  <td className="p-3 text-right font-semibold">{money(s.total_sales)}</td>
                </tr>
              );
            })}
            {filteredShifts.length === 0 && (
              <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">No shifts recorded.</td></tr>
            )}
          </tbody>
        </table>
      </div>


      {openStart && (
        <Modal title="Open shift" onClose={() => setOpenStart(false)}>
          <form onSubmit={(e) => { e.preventDefault(); start.mutate(); }} className="space-y-4">
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Branch *</label>
              <select required className="neu-input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">— Select —</option>
                {branches.map((b: { id: string; name: string }) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Opening cash (float)</label>
              <input required type="number" step="0.01" className="neu-input" value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpenStart(false)} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
              <button type="submit" disabled={start.isPending}
                className="neu-success px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {start.isPending ? "Opening…" : "Open shift"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {openClose && current && (
        <Modal title="Close shift" onClose={() => setOpenClose(false)}>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <MiniStat label="Opening cash" value={money(current.opening_cash)} icon={DollarSign} />
            <MiniStat label="Cash sales" value={money((current as unknown as { total_cash: number }).total_cash)} icon={DollarSign} />
            <MiniStat label="M-Pesa" value={money((current as unknown as { total_mpesa: number }).total_mpesa)} icon={Smartphone} />
            <MiniStat label="Card" value={money((current as unknown as { total_card: number }).total_card)} icon={CreditCard} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); close.mutate(); }} className="space-y-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Counted cash</label>
              <input required type="number" step="0.01" className="neu-input" value={closingCash}
                onChange={(e) => setClosingCash(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
              <textarea className="neu-input min-h-[70px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpenClose(false)} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
              <button type="submit" disabled={close.isPending}
                className="neu-success px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {close.isPending ? "Closing…" : "Close shift"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function MiniStat({ label, value, icon: Icon }: { label: string; value: string; icon: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="neu-inset-sm p-3">
      <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1">
        <Icon className="h-3.5 w-3.5" /> {label}
      </div>
      <div className="font-bold">{value}</div>
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
        className="neu bg-background w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </motion.div>
    </div>
  );
}
