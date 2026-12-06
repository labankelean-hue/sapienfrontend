import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, RefreshCw, Trash2, CloudUpload } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { listConflicts, listOutbox, type ConflictRow, type OutboxOp } from "@/lib/offline-db";
import {
  discardOperation,
  resolveConflictKeepLocal,
  resolveConflictUseServer,
  resolveSaleConflictRetry,
  resolveSaleConflictVoid,
  retryOperation,
  syncEngine,
} from "@/lib/sync-engine";
import { dateTime } from "@/lib/format";

const TYPE_LABELS: Record<string, string> = {
  "customer.create": "New customer",
  "customer.update": "Customer edit",
  "customer.delete": "Customer delete",
  "sale.create": "Sale",
  "shift.open": "Shift opened",
  "shift.close": "Shift closed",
  "credit_payment.create": "Credit payment",
  "stock_movement.create": "Stock movement",
  "stock_count.create": "Physical stock count",
  "supplier.create": "New supplier",
  "supplier.update": "Supplier edit",
  "store.create": "New store",
  "purchase_order.create": "Purchase order",
  "transfer.create": "Transfer draft",
  "delivery.create": "New delivery",
  "delivery.status": "Delivery status",
  "trip.create": "Trip started",
  "trip.close": "Trip closed",
};

export default function OfflineQueue() {
  const { user } = useAuth();
  const live = useSyncStatus();
  const qc = useQueryClient();
  const uid = user?.id ?? "";

  const { data, isLoading } = useQuery({
    queryKey: ["local_sync_queue", uid, live.pending, live.failed, live.conflicts, live.lastSyncedAt],
    enabled: !!uid,
    queryFn: async () => ({
      ops: await listOutbox(uid),
      conflicts: await listConflicts(uid),
    }),
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["local_sync_queue"] });
    void syncEngine.syncNow({ manual: true });
  };

  const retry = useMutation({
    mutationFn: (id: string) => retryOperation(id, uid),
    onSuccess: () => refresh(),
  });

  const discard = useMutation({
    mutationFn: (id: string) => discardOperation(id, uid),
    onSuccess: () => {
      toast.success("Queued change discarded");
      refresh();
    },
  });

  const keepMine = useMutation({
    mutationFn: (id: string) => resolveConflictKeepLocal(id),
    onSuccess: () => {
      toast.success("Your version will be sent");
      setTimeout(refresh, 500);
    },
  });

  const useServer = useMutation({
    mutationFn: (id: string) => resolveConflictUseServer(id),
    onSuccess: () => {
      toast.success("Server version restored");
      refresh();
    },
  });

  const saleRetry = useMutation({
    mutationFn: (id: string) => resolveSaleConflictRetry(id),
    onSuccess: () => {
      toast.success("Sale re-queued — it will be revalidated against current stock");
      setTimeout(refresh, 500);
    },
  });

  const saleVoid = useMutation({
    mutationFn: (id: string) => resolveSaleConflictVoid(id),
    onSuccess: () => {
      toast.success("Sale voided. It remains in Failed for review; no refund was created.");
      refresh();
    },
  });

  const ops = data?.ops ?? [];
  const conflicts = data?.conflicts ?? [];
  const pending = ops.filter((o) => o.status === "pending" || o.status === "sending");
  const failed = ops.filter((o) => o.status === "failed");

  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title="Sync queue"
        subtitle="Changes saved on this device while offline, and their sync state"
        actions={
          <button
            className="neu-pressable px-4 py-2 text-sm font-semibold flex items-center gap-2"
            onClick={refresh}
            disabled={live.phase === "syncing"}
          >
            <RefreshCw className={`h-4 w-4 ${live.phase === "syncing" ? "animate-spin" : ""}`} />
            Sync now
          </button>
        }
      />

      <div className="grid sm:grid-cols-4 gap-3 mb-5">
        <Stat label="Waiting" value={live.pending} />
        <Stat label="Failed" value={live.failed} tone="text-destructive" />
        <Stat label="Conflicts" value={live.conflicts} tone="text-[color:var(--warning)]" />
        <Stat
          label="Last synced"
          valueText={live.lastSyncedAt ? dateTime(new Date(live.lastSyncedAt).toISOString()) : "Never"}
        />
      </div>

      {conflicts.length > 0 && (
        <section className="mb-6">
          <h3 className="font-semibold mb-2 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[color:var(--warning)]" /> Conflicts ({conflicts.length})
          </h3>
          <div className="grid gap-2">
            {conflicts.map((c) => (
              <div key={c.op_id} className="neu p-4">
                <div className="text-sm font-semibold">
                  {TYPE_LABELS[c.type] ?? c.type}
                  {c.target ? <span className="text-xs text-muted-foreground"> · {c.target}</span> : null}
                </div>
                {c.type === "sale.create" ? (
                  <div className="text-xs text-muted-foreground mt-1 space-y-1">
                    <p>
                      The server rejected this sale because stock changed on another device. No sale, payment or
                      stock deduction was created on the server. The original items, prices, discounts and payments
                      are preserved below.
                    </p>
                    {c.error && <p className="text-[color:var(--warning)]">{c.error}</p>}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground mt-1">
                    This record changed on the server after your edit. Choose which version to keep.
                  </p>
                )}
                <div className="grid md:grid-cols-2 gap-2 mt-3">
                  <PayloadBox title="Your version (kept locally)" payload={c.payload} />
                  <PayloadBox
                    title={c.type === "sale.create" ? "Authoritative server stock" : "Server version"}
                    payload={c.server}
                  />
                </div>
                <div className="flex gap-2 mt-3">
                  {c.type === "sale.create" ? (
                    <>
                      <button
                        className="neu-pressable px-3 py-1.5 text-xs font-semibold"
                        onClick={() => saleRetry.mutate(c.op_id)}
                        disabled={saleRetry.isPending}
                      >
                        Retry against current stock
                      </button>
                      <button
                        className="neu-pressable px-3 py-1.5 text-xs font-semibold text-destructive"
                        onClick={() => {
                          if (confirm("Void this sale? It will not be sent and no refund is created.")) {
                            saleVoid.mutate(c.op_id);
                          }
                        }}
                        disabled={saleVoid.isPending}
                      >
                        Void sale
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="neu-pressable px-3 py-1.5 text-xs font-semibold"
                        onClick={() => keepMine.mutate(c.op_id)}
                        disabled={keepMine.isPending}
                      >
                        Keep mine
                      </button>
                      <button
                        className="neu-pressable px-3 py-1.5 text-xs font-semibold"
                        onClick={() => useServer.mutate(c.op_id)}
                        disabled={useServer.isPending}
                      >
                        Use server
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mb-6">
        <h3 className="font-semibold mb-2 flex items-center gap-2">
          <CloudUpload className="h-4 w-4 text-primary" /> Waiting to sync ({pending.length})
        </h3>
        {isLoading ? (
          <div className="neu p-6 text-muted-foreground text-sm">Loading…</div>
        ) : pending.length === 0 ? (
          <div className="neu p-6 text-muted-foreground text-sm">Nothing waiting. All local changes are synced.</div>
        ) : (
          <div className="grid gap-2">
            {pending.map((op) => (
              <OpRow key={op.op_id} op={op} onRetry={() => retry.mutate(op.op_id)} />
            ))}
          </div>
        )}
      </section>

      {failed.length > 0 && (
        <section>
          <h3 className="font-semibold mb-2 text-destructive">Failed ({failed.length})</h3>
          <div className="grid gap-2">
            {failed.map((op) => (
              <OpRow
                key={op.op_id}
                op={op}
                failed
                onRetry={() => retry.mutate(op.op_id)}
                onDiscard={() => {
                  if (confirm("Discard this change? It will not be sent to the server.")) {
                    discard.mutate(op.op_id);
                  }
                }}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, valueText, tone }: { label: string; value?: number; valueText?: string; tone?: string }) {
  return (
    <div className="neu-inset-sm p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`font-bold ${tone ?? ""}`}>{valueText ?? value ?? 0}</div>
    </div>
  );
}

function OpRow({
  op,
  failed,
  onRetry,
  onDiscard,
}: {
  op: OutboxOp;
  failed?: boolean;
  onRetry: () => void;
  onDiscard?: () => void;
}) {
  return (
    <div className="neu p-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="font-medium text-sm">
          {TYPE_LABELS[op.type] ?? op.type}
          {op.target ? <span className="text-xs text-muted-foreground"> · {op.target}</span> : null}
        </div>
        <div className="text-xs text-muted-foreground">
          Saved {dateTime(new Date(op.created_at).toISOString())} · Attempts: {op.attempts}
          {op.status === "sending" ? " · Sending…" : ""}
        </div>
        {op.last_error && <div className="text-xs text-destructive mt-1">{op.last_error}</div>}
        <pre className="text-[10px] text-muted-foreground mt-2 max-h-24 overflow-auto whitespace-pre-wrap break-all">
          {JSON.stringify(op.payload, null, 2)}
        </pre>
      </div>
      <div className="flex flex-col gap-1 shrink-0">
        {failed && (
          <button className="neu-pressable px-3 py-1.5 text-xs font-semibold" onClick={onRetry}>
            Retry
          </button>
        )}
        {onDiscard && (
          <button
            className="neu-pressable px-3 py-1.5 text-xs font-semibold text-destructive flex items-center gap-1"
            onClick={onDiscard}
          >
            <Trash2 className="h-3 w-3" /> Discard
          </button>
        )}
      </div>
    </div>
  );
}

function PayloadBox({ title, payload }: { title: string; payload: ConflictRow["payload"] | null }) {
  return (
    <div className="neu-inset-sm p-2">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{title}</div>
      <pre className="text-[10px] max-h-28 overflow-auto whitespace-pre-wrap break-all">
        {payload ? JSON.stringify(payload, null, 2) : "—"}
      </pre>
    </div>
  );
}
