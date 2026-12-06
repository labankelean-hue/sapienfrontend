import { useQuery } from "@tanstack/react-query";
import { Settings as SettingsIcon, ShieldCheck, Store, Tags, BarChart3, Receipt, CheckCircle2, XCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { useAuth, type AppRole } from "@/lib/auth";
import { useSyncEngine } from "@/hooks/useSyncStatus";
import { useOnlineStatus } from "@/components/OfflineNotice";
import { supabase } from "@/integrations/api/client";
import { listRecords } from "@/lib/offline-db";
import { dateTime } from "@/lib/format";

const ACCESS: { area: string; icon: React.ComponentType<{ className?: string }>; allowed: string; enforced: string }[] = [
  { area: "Distributor terminal", icon: Store, allowed: "Admin, Manager, Cashier", enforced: "Route guard + server STAFF role on process_sale" },
  { area: "Wholesale pricing", icon: Tags, allowed: "Admin, Manager", enforced: "Route guard + Authorizer denies product writes to cashiers; every change audit-logged" },
  { area: "Sales history", icon: Receipt, allowed: "Admin, Manager", enforced: "Route guard; sales rows scoped by server" },
  { area: "Reports", icon: BarChart3, allowed: "Admin, Manager", enforced: "Route guard; derived from canonical sales only" },
  { area: "This settings page", icon: SettingsIcon, allowed: "Admin", enforced: "Route guard" },
];

const BUSINESS_RULES = [
  { rule: "Minimum order quantity", status: "Enforced", detail: "products.min_order_qty is checked per sale line on the server and mirrored in the desktop terminal; the UI blocks under-MOQ quantities." },
  { rule: "Pack-size enforcement", status: "Enforced (opt-in)", detail: "products.wholesale_pack_size: when set, wholesale quantities must be whole multiples. Retail pack_size is not enforced." },
  { rule: "Customer eligibility", status: "Enforced", detail: "Wholesale sales require customers.is_wholesale_account; walk-in (no customer) sales remain allowed." },
  { rule: "Volume-based pricing", status: "Tiered", detail: "products.wholesale_tiers [{min_qty, unit_price}] — highest tier met by line quantity wins; flat wholesale_price is the fallback." },
  { rule: "Wholesale credit terms", status: "Dedicated limit", detail: "customers.wholesale_credit_limit overrides the shared credit_limit for wholesale credit sales; blank falls back to shared." },
  { rule: "Wholesale tax", status: "Untaxed", detail: "Wholesale sales force _tax = 0 server-side; the terminal never sends tax for wholesale." },
  { rule: "Price-change reasons", status: "Optional", detail: "Pricing page captures an optional reason passed through to audit_logs.reason on every price update." },
];

/**
 * Distributor settings — configuration status and access rules actually
 * supported by the data model. No decorative toggles: every row reflects a
 * real permission or canonical state.
 */
export default function DistributorSettings() {
  const { user, roles } = useAuth();
  const sync = useSyncEngine();
  const online = useOnlineStatus();

  const { data: missingPrices = -1 } = useQuery<number>({
    queryKey: ["dist_missing_prices", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("products").select("id,wholesale_price,is_active");
        if (error) throw error;
        return (data ?? []).filter((p: { wholesale_price: number | null; is_active: boolean }) => p.is_active && p.wholesale_price == null).length;
      } catch {
        const local = await listRecords<{ wholesale_price: number | null; is_active?: boolean }>("products");
        return local.filter((p) => p.is_active !== false && p.wholesale_price == null).length;
      }
    },
  });

  const { data: openShifts = 0 } = useQuery<number>({
    queryKey: ["dist_open_shifts", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("shifts").select("id").eq("status", "open");
        if (error) throw error;
        return (data ?? []).length;
      } catch {
        const local = await listRecords<{ status?: string }>("shifts");
        return local.filter((s) => s.status === "open").length;
      }
    },
  });

  const checks = [
    { label: "Wholesale prices configured", ok: missingPrices === 0, detail: missingPrices < 0 ? "Unavailable offline" : missingPrices === 0 ? "All active products priced" : `${missingPrices} product${missingPrices === 1 ? "" : "s"} missing wholesale price`, to: "/distributor-pos/pricing" },
    { label: "Open shift available", ok: openShifts > 0, detail: `${openShifts} open shift${openShifts === 1 ? "" : "s"}`, to: "/shifts" },
    { label: "Sync engine healthy", ok: sync.failed + sync.conflicts === 0, detail: sync.failed + sync.conflicts > 0 ? `${sync.failed + sync.conflicts} operation${sync.failed + sync.conflicts === 1 ? "" : "s"} need attention` : "No failed or conflicted operations", to: "/offline-queue" },
    { label: "Device connectivity", ok: online && sync.reachable !== false, detail: online ? (sync.reachable === false ? "API unreachable" : "Connected") : "Offline — sales queue locally", to: null },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <PageHeader title="Distributor Settings" subtitle="Access rules and setup status for the wholesale workspace" />

      <div className="grid md:grid-cols-2 gap-4">
        <div className="neu p-4">
          <h3 className="font-semibold text-sm mb-3 flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" /> Access control</h3>
          <div className="space-y-2">
            {ACCESS.map((a) => (
              <div key={a.area} className="neu-inset-sm p-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <a.icon className="h-3.5 w-3.5 text-primary" /> {a.area}
                </div>
                <div className="text-[11px] text-muted-foreground mt-1">Allowed: {a.allowed}</div>
                <div className="text-[11px] text-muted-foreground">Enforced by: {a.enforced}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 text-[11px] text-muted-foreground">
            Your roles: {(roles as AppRole[]).join(", ") || "none"}
          </div>
        </div>

        <div className="space-y-4">
          <div className="neu p-4">
            <h3 className="font-semibold text-sm mb-3">Setup status</h3>
            <div className="space-y-2">
              {checks.map((c) => (
                <div key={c.label} className="flex items-start gap-2 text-sm">
                  {c.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-[color:var(--success)] mt-0.5 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 text-[color:var(--warning)] mt-0.5 shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-medium">{c.label}</div>
                    <div className="text-[11px] text-muted-foreground">{c.detail}</div>
                  </div>
                  {c.to && (
                    <Link to={c.to} className="text-[11px] text-primary font-semibold whitespace-nowrap">Open →</Link>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-3 pt-3 border-t border-border/50 text-[11px] text-muted-foreground space-y-1">
              <div>Last successful sync: {sync.lastSyncedAt ? dateTime(new Date(sync.lastSyncedAt).toISOString()) : "never"}</div>
              <div>Queued operations: {sync.pending} pending · {sync.failed} failed · {sync.conflicts} conflicts</div>
            </div>
          </div>

          <div className="neu p-4">
            <h3 className="font-semibold text-sm mb-2">Wholesale business rules</h3>
            <ul className="text-[11px] text-muted-foreground space-y-2">
              {BUSINESS_RULES.map((r) => (
                <li key={r.rule}>
                  <span className="font-semibold text-foreground">{r.rule}</span>
                  <span className="text-primary"> — {r.status}.</span> {r.detail}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
