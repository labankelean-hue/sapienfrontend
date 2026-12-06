import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Car, Play, Square, Truck, X, CheckCircle2, MapPin, Clock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { useOnlineStatus } from "@/components/OfflineNotice";
import { useRemoteReady } from "@/hooks/useRemoteReady";
import { money, dateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listOutbox, listRecords } from "@/lib/offline-db";
import { closeTripLocal, openTripLocal, updateDeliveryStatusLocal } from "@/lib/offline-actions";

type Status = "pending" | "assigned" | "in_transit" | "delivered" | "failed" | "cancelled";

interface Delivery {
  id: string;
  status: Status;
  delivery_address: string | null;
  contact_phone: string | null;
  amount_due: number;
  amount_collected: number;
  sale_id: string | null;
  customer_id: string | null;
  driver_id: string | null;
  vehicle_id: string | null;
  created_at?: string;
  customers: { name: string; phone: string | null } | null;
  vehicles: { plate_no: string } | null;
  sales: { receipt_no: string } | null;
}

interface Trip {
  id: string;
  driver_id?: string | null;
  started_at: string;
  ended_at: string | null;
  notes: string | null;
  start_odometer: number | null;
  end_odometer: number | null;
  vehicle_id: string | null;
  vehicles: { plate_no: string } | null;
}

export default function Driver() {
  const { user } = useAuth();
  const online = useOnlineStatus();
  const remoteReady = useRemoteReady();
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [openPOD, setOpenPOD] = useState<Delivery | null>(null);
  const [openTrip, setOpenTrip] = useState<"start" | "end" | null>(null);
  const [odometer, setOdometer] = useState("");
  const [tripVehicle, setTripVehicle] = useState("");
  const [tripNotes, setTripNotes] = useState("");

  const { data: myDeliveries = [] } = useQuery<Delivery[]>({
    queryKey: ["my_deliveries", user?.id, live.lastSyncedAt],
    enabled: !!user?.id,
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("deliveries")
          .select("*, customers(name,phone), vehicles(plate_no), sales(receipt_no)")
          .eq("driver_id", user!.id)
          .order("created_at", { ascending: false })
          .limit(50);
        if (error) throw error;
        const rows = (data as Delivery[]) ?? [];
        void cacheSet("my_deliveries", rows);
        return rows;
      } catch (e) {
        const [local, localCustomers, localVehicles, localSales] = await Promise.all([
          listRecords<Delivery>("deliveries"),
          listRecords<{ id: string; name: string; phone: string | null }>("customers"),
          listRecords<{ id: string; plate_no: string }>("vehicles"),
          listRecords<{ id: string; receipt_no: string }>("sales"),
        ]);
        const mine = local.filter((d) => d.driver_id === user!.id);
        if (mine.length > 0) {
          const customerMap = new Map(localCustomers.map((c) => [c.id, c]));
          const plateMap = new Map(localVehicles.map((v) => [v.id, v.plate_no]));
          const saleMap = new Map(localSales.map((s) => [s.id, s]));
          return mine
            .map((d) => ({
              ...d,
              customers:
                d.customer_id && customerMap.has(d.customer_id)
                  ? customerMap.get(d.customer_id)!
                  : d.customers ?? null,
              vehicles:
                d.vehicle_id && plateMap.has(d.vehicle_id)
                  ? { plate_no: plateMap.get(d.vehicle_id)! }
                  : d.vehicles ?? null,
              sales:
                d.sale_id && saleMap.has(d.sale_id)
                  ? { receipt_no: saleMap.get(d.sale_id)!.receipt_no }
                  : d.sales ?? null,
            }))
            .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
        }
        const cached = await cacheGet<Delivery[]>("my_deliveries");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: openTripRow } = useQuery<Trip | null>({
    queryKey: ["open_trip", user?.id, live.lastSyncedAt],
    enabled: !!user?.id,
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("trips")
          .select("*, vehicles(plate_no)")
          .eq("driver_id", user!.id)
          .is("ended_at", null)
          .order("started_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        const row = (data as Trip | null) ?? null;
        void cacheSet("open_trip", row);
        return row;
      } catch {
        const [local, localVehicles] = await Promise.all([
          listRecords<Trip>("trips"),
          listRecords<{ id: string; plate_no: string }>("vehicles"),
        ]);
        const plateMap = new Map(localVehicles.map((v) => [v.id, v.plate_no]));
        const open = local
          .filter((t) => t.driver_id === user!.id && !t.ended_at)
          .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
          .map((t) => ({
            ...t,
            vehicles:
              t.vehicle_id && plateMap.has(t.vehicle_id)
                ? { plate_no: plateMap.get(t.vehicle_id)! }
                : t.vehicles ?? null,
          }));
        if (open.length > 0) return open[0];
        return (await cacheGet<Trip | null>("open_trip")) ?? null;
      }
    },
  });

  const { data: recentTrips = [] } = useQuery<Trip[]>({
    queryKey: ["my_trips", user?.id, live.lastSyncedAt],
    enabled: !!user?.id,
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("trips")
          .select("*, vehicles(plate_no)")
          .eq("driver_id", user!.id)
          .order("started_at", { ascending: false })
          .limit(10);
        if (error) throw error;
        const rows = (data as Trip[]) ?? [];
        void cacheSet("my_trips", rows);
        return rows;
      } catch {
        const [local, localVehicles] = await Promise.all([
          listRecords<Trip>("trips"),
          listRecords<{ id: string; plate_no: string }>("vehicles"),
        ]);
        const plateMap = new Map(localVehicles.map((v) => [v.id, v.plate_no]));
        const mine = local
          .filter((t) => t.driver_id === user!.id)
          .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
          .slice(0, 10)
          .map((t) => ({
            ...t,
            vehicles:
              t.vehicle_id && plateMap.has(t.vehicle_id)
                ? { plate_no: plateMap.get(t.vehicle_id)! }
                : t.vehicles ?? null,
          }));
        if (mine.length > 0) return mine;
        return (await cacheGet<Trip[]>("my_trips")) ?? [];
      }
    },
  });

  const { data: vehicles = [] } = useQuery({
    queryKey: ["vehicles_active"],
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("vehicles")
          .select("id,plate_no,model")
          .eq("is_active", true)
          .order("plate_no");
        if (error) throw error;
        return data ?? [];
      } catch {
        const local = await listRecords<{ id: string; plate_no: string; model: string | null; is_active?: boolean }>("vehicles");
        return local
          .filter((v) => v.is_active !== false)
          .sort((a, b) => a.plate_no.localeCompare(b.plate_no));
      }
    },
  });

  const { data: pending = { deliveries: new Set<string>(), trips: new Set<string>() } } = useQuery<{
    deliveries: Set<string>;
    trips: Set<string>;
  }>({
    queryKey: ["driver_pending_ids", user?.id, live.pending, live.failed],
    enabled: !!user?.id,
    queryFn: async () => {
      const ops = await listOutbox(user!.id);
      const deliveries = new Set<string>();
      const trips = new Set<string>();
      for (const op of ops) {
        const target = String(op.target ?? "");
        if (target.startsWith("deliveries:")) deliveries.add(target.slice("deliveries:".length));
        if (target.startsWith("trips:")) trips.add(target.slice("trips:".length));
      }
      return { deliveries, trips };
    },
  });

  const active = useMemo(() => myDeliveries.filter((d) => d.status === "assigned" || d.status === "in_transit"), [myDeliveries]);
  const done = useMemo(() => myDeliveries.filter((d) => d.status === "delivered"), [myDeliveries]);

  const dispatch = useMutation({
    mutationFn: async (id: string) => {
      await updateDeliveryStatusLocal(user!.id, id, "in_transit");
    },
    onSuccess: () => {
      toast.success(online ? "Dispatch queued for the server" : "Dispatch saved on this device — pending sync");
      qc.invalidateQueries({ queryKey: ["my_deliveries"] });
      qc.invalidateQueries({ queryKey: ["driver_pending_ids"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const completeDelivery = useMutation({
    mutationFn: async (p: { id: string; signer: string; notes: string; collected: number; method: string }) => {
      if (!remoteReady) {
        throw new Error("Delivery completion and collection require a linked server");
      }
      const { error } = await (supabase as any).rpc("complete_delivery", {
        _delivery_id: p.id,
        _pod_signer: p.signer,
        _pod_notes: p.notes,
        _amount_collected: p.collected,
        _payment_method: p.method,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Delivery completed");
      qc.invalidateQueries({ queryKey: ["my_deliveries"] });
      qc.invalidateQueries({ queryKey: ["driver_pending_ids"] });
      setOpenPOD(null);
    },
    onError: (e: any) => toast.error(e.message),
  });

  const startTrip = useMutation({
    mutationFn: async () => {
      await openTripLocal(user!.id, {
        vehicle_id: tripVehicle || null,
        start_odometer: odometer ? Number(odometer) : null,
        notes: tripNotes || null,
      });
    },
    onSuccess: () => {
      toast.success(online ? "Trip start queued for the server" : "Trip started on this device — pending sync");
      qc.invalidateQueries({ queryKey: ["open_trip"] });
      qc.invalidateQueries({ queryKey: ["my_trips"] });
      qc.invalidateQueries({ queryKey: ["driver_pending_ids"] });
      setOpenTrip(null);
      setOdometer(""); setTripNotes(""); setTripVehicle("");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const endTrip = useMutation({
    mutationFn: async () => {
      if (!openTripRow) return;
      await closeTripLocal(user!.id, openTripRow.id, {
        end_odometer: odometer ? Number(odometer) : null,
        notes: tripNotes || openTripRow.notes,
      });
    },
    onSuccess: () => {
      toast.success(online ? "Trip close queued for the server" : "Trip closed on this device — pending sync");
      qc.invalidateQueries({ queryKey: ["open_trip"] });
      qc.invalidateQueries({ queryKey: ["my_trips"] });
      qc.invalidateQueries({ queryKey: ["driver_pending_ids"] });
      setOpenTrip(null);
      setOdometer(""); setTripNotes("");
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <PageHeader
        title="Driver Console"
        subtitle="Trips, deliveries and proof of delivery"
        icon={Car}
        actions={
          openTripRow ? (
            <button onClick={() => setOpenTrip("end")} className="neu-pressable px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm font-semibold text-destructive">
              <Square className="h-4 w-4" /> End Trip
            </button>
          ) : (
            <button onClick={() => setOpenTrip("start")} className="neu-primary px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm font-semibold">
              <Play className="h-4 w-4" /> Start Trip
            </button>
          )
        }
      />

      {!online && (
        <div className="neu-inset-sm px-3 py-2 text-xs text-[color:var(--warning)]">
          Offline — showing the last synced trips and deliveries. Dispatch, trip start and trip close
          are saved on this device and sync later; delivery completion with collection needs a connection.
        </div>
      )}

      {openTripRow && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="neu p-5 flex items-center gap-4">
          <div className="neu-primary w-12 h-12 rounded-xl flex items-center justify-center">
            <Truck className="h-5 w-5" />
          </div>
          <div className="flex-1">
            <div className="font-semibold">
              Trip in progress
              {pending.trips.has(openTripRow.id) && (
                <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-medium text-[color:var(--warning)]">
                  <Clock className="h-3 w-3" /> pending sync
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              Started {dateTime(openTripRow.started_at)}
              {openTripRow.vehicles?.plate_no && ` · ${openTripRow.vehicles.plate_no}`}
              {openTripRow.start_odometer != null && ` · Start ${openTripRow.start_odometer} km`}
            </div>
          </div>
        </motion.div>
      )}

      <section>
        <h2 className="font-semibold mb-3">Active deliveries ({active.length})</h2>
        <div className="grid md:grid-cols-2 gap-3">
          {active.length === 0 ? (
            <div className="neu p-8 text-center text-sm text-muted-foreground md:col-span-2">No active deliveries.</div>
          ) : active.map((d) => (
            <div key={d.id} className="neu p-4">
              <div className="flex justify-between items-start mb-2">
                <div>
                  <div className="font-semibold">{d.customers?.name ?? "Walk-in"}</div>
                  {d.sales?.receipt_no && <div className="text-xs text-muted-foreground">{d.sales.receipt_no}</div>}
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] uppercase font-semibold ${d.status === "in_transit" ? "bg-[color-mix(in_oklab,var(--warning)_25%,transparent)] text-[color:var(--warning)]" : "bg-[color-mix(in_oklab,var(--primary)_20%,transparent)] text-primary"}`}>
                  {d.status.replace("_", " ")}
                </span>
                {pending.deliveries.has(d.id) && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-[color:var(--warning)]">
                    <Clock className="h-3 w-3" /> pending sync
                  </span>
                )}
              </div>
              {d.delivery_address && (
                <div className="text-xs text-muted-foreground flex items-center gap-1 mb-1">
                  <MapPin className="h-3 w-3 shrink-0" />{d.delivery_address}
                </div>
              )}
              {d.contact_phone && <div className="text-xs text-muted-foreground mb-2">☎ {d.contact_phone}</div>}
              <div className="flex items-center justify-between mt-3">
                <div className="text-sm font-semibold">{money(d.amount_due)}</div>
                <div className="flex gap-2">
                  {d.status === "assigned" && (
                    <button onClick={() => dispatch.mutate(d.id)} className="neu-pressable px-3 py-1.5 rounded-lg text-xs font-medium">
                      Dispatch
                    </button>
                  )}
                  <button
                    onClick={() => setOpenPOD(d)}
                    disabled={!remoteReady}
                    title={!remoteReady ? "Delivery completion and collection require a linked server" : "Record proof of delivery"}
                    className="neu-primary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Complete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-semibold mb-3">Recent completed</h2>
        <div className="neu p-4 space-y-2">
          {done.length === 0 ? (
            <div className="text-center text-sm text-muted-foreground py-6">Nothing yet.</div>
          ) : done.slice(0, 8).map((d) => (
            <div key={d.id} className="neu-inset-sm p-3 flex justify-between items-center">
              <div>
                <div className="text-sm font-medium">{d.customers?.name ?? "Walk-in"}</div>
                <div className="text-xs text-muted-foreground">{d.delivery_address}</div>
              </div>
              <div className="text-right text-xs">
                <div className="font-semibold">{money(d.amount_due)}</div>
                {d.amount_collected > 0 && <div className="text-[color:var(--success)]">+{money(d.amount_collected)}</div>}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-semibold mb-3">Recent trips</h2>
        <div className="neu p-4 space-y-2">
          {recentTrips.length === 0 ? (
            <div className="text-center text-sm text-muted-foreground py-6">No trips yet.</div>
          ) : recentTrips.map((t) => (
            <div key={t.id} className="neu-inset-sm p-3 flex justify-between items-center text-sm">
              <div>
                <div>{dateTime(t.started_at)} {t.ended_at ? `→ ${dateTime(t.ended_at)}` : "· ongoing"}</div>
                <div className="text-xs text-muted-foreground">
                  {t.vehicles?.plate_no ?? "No vehicle"}
                  {t.start_odometer != null && ` · ${t.start_odometer}${t.end_odometer != null ? ` → ${t.end_odometer} km (${Number(t.end_odometer) - Number(t.start_odometer)} km)` : ""}`}
                </div>
              </div>
              {!t.ended_at && <span className="text-[10px] uppercase font-semibold text-[color:var(--warning)]">Open</span>}
            </div>
          ))}
        </div>
      </section>

      {openPOD && (
        <PODModal
          delivery={openPOD}
          onClose={() => setOpenPOD(null)}
          onSubmit={(signer: string, notes: string, collected: number, method: string) =>
            completeDelivery.mutate({ id: openPOD.id, signer, notes, collected, method })
          }
        />
      )}

      {openTrip && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="neu bg-card w-full max-w-md p-6">
            <div className="flex justify-between mb-4">
              <h3 className="font-semibold text-lg">{openTrip === "start" ? "Start Trip" : "End Trip"}</h3>
              <button onClick={() => setOpenTrip(null)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              {openTrip === "start" && (
                <div>
                  <label className="text-xs text-muted-foreground">Vehicle</label>
                  <select value={tripVehicle} onChange={(e) => setTripVehicle(e.target.value)} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent">
                    <option value="">— None —</option>
                    {vehicles.map((v: any) => <option key={v.id} value={v.id}>{v.plate_no}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="text-xs text-muted-foreground">{openTrip === "start" ? "Start" : "End"} odometer (km)</label>
                <input type="number" value={odometer} onChange={(e) => setOdometer(e.target.value)} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent" />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Notes</label>
                <textarea value={tripNotes} onChange={(e) => setTripNotes(e.target.value)} rows={2} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent" />
              </div>
              <button
                onClick={() => (openTrip === "start" ? startTrip.mutate() : endTrip.mutate())}
                className="neu-primary w-full py-3 rounded-xl font-semibold"
              >
                {openTrip === "start" ? "Start Trip" : "End Trip"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PODModal({ delivery, onClose, onSubmit }: any) {
  const [signer, setSigner] = useState("");
  const [notes, setNotes] = useState("");
  const [collected, setCollected] = useState(String(delivery.amount_due ?? 0));
  const [method, setMethod] = useState("cash");

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="neu bg-card w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between mb-4">
          <h3 className="font-semibold text-lg">Proof of Delivery</h3>
          <button onClick={onClose} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
        </div>
        <div className="neu-inset-sm p-3 mb-3 text-sm">
          <div className="font-medium">{delivery.customers?.name ?? "Walk-in"}</div>
          {delivery.delivery_address && <div className="text-xs text-muted-foreground">{delivery.delivery_address}</div>}
          <div className="text-xs mt-1">Amount due: <span className="font-semibold">{money(delivery.amount_due)}</span></div>
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground">Received by (signer name)</label>
            <input value={signer} onChange={(e) => setSigner(e.target.value)} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground">Amount collected</label>
              <input type="number" value={collected} onChange={(e) => setCollected(e.target.value)} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Method</label>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent">
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="card">Card</option>
                <option value="bank">Bank</option>
              </select>
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Notes</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="neu-inset-sm w-full px-3 py-2 rounded-xl bg-transparent" />
          </div>
          <button
            disabled={!signer.trim()}
            onClick={() => onSubmit(signer, notes, Number(collected) || 0, method)}
            className="neu-primary w-full py-3 rounded-xl font-semibold disabled:opacity-50"
          >
            Confirm Delivery
          </button>
        </div>
      </div>
    </div>
  );
}
