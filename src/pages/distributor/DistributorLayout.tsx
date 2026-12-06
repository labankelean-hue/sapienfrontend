import { Outlet, NavLink, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Store, LayoutDashboard, Receipt, Tags, BarChart3, Settings as SettingsIcon, ArrowLeft,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth, type AppRole } from "@/lib/auth";
import { useSyncEngine } from "@/hooks/useSyncStatus";
import { useOnlineStatus } from "@/components/OfflineNotice";

const TABS: { to: string; label: string; icon: React.ComponentType<{ className?: string }>; roles: AppRole[] }[] = [
  { to: "/distributor-pos/terminal", label: "Terminal", icon: Store, roles: ["admin", "super_admin", "manager", "cashier"] },
  { to: "/distributor-pos/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "super_admin", "manager"] },
  { to: "/distributor-pos/sales", label: "Sales", icon: Receipt, roles: ["admin", "super_admin", "manager"] },
  { to: "/distributor-pos/pricing", label: "Pricing", icon: Tags, roles: ["admin", "super_admin", "manager"] },
  { to: "/distributor-pos/reports", label: "Reports", icon: BarChart3, roles: ["admin", "super_admin", "manager"] },
  { to: "/distributor-pos/settings", label: "Settings", icon: SettingsIcon, roles: ["admin", "super_admin"] },
];

/**
 * Distributor / Wholesale POS workspace. This is a separate terminal and
 * management area — not a mode inside the retail POS. All tabs read and write
 * canonical records; wholesale sales are classified by `sales.channel`.
 */
export default function DistributorLayout() {
  const { hasAnyRole } = useAuth();
  const location = useLocation();
  const sync = useSyncEngine();
  const online = useOnlineStatus();

  const tabs = TABS.filter((t) => hasAnyRole(t.roles));

  return (
    <div className="max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="flex items-center gap-3">
          <div className="neu-primary w-10 h-10 rounded-xl flex items-center justify-center">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold">Distributor POS</h1>
              <span className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded bg-amber-500/15 text-amber-600 border border-amber-500/30">
                Wholesale
              </span>
            </div>
            <p className="text-xs text-muted-foreground">Bulk sales at wholesale prices — separate from the retail terminal</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2 text-[11px]">
          <span className={`px-2 py-1 rounded-lg ${online ? "bg-[color-mix(in_oklab,var(--success)_15%,transparent)] text-[color:var(--success)]" : "bg-[color-mix(in_oklab,var(--warning)_15%,transparent)] text-[color:var(--warning)]"}`}>
            {online ? "Online" : "Offline"}
          </span>
          {(sync.pending > 0 || sync.failed > 0) && (
            <span className="px-2 py-1 rounded-lg bg-[color-mix(in_oklab,var(--primary)_15%,transparent)] text-primary">
              {sync.pending + sync.failed} pending sync
            </span>
          )}
          <Link to="/pos" className="neu-pressable px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5">
            <ArrowLeft className="h-3 w-3" /> Retail POS
          </Link>
        </div>
      </div>

      <div className="neu p-1.5 flex gap-1 overflow-x-auto mb-4">
        {tabs.map((t) => {
          const active = location.pathname.startsWith(t.to);
          const Icon = t.icon;
          return (
            <NavLink
              key={t.to}
              to={t.to}
              className={`px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap flex items-center gap-2 transition-colors ${
                active ? "neu-inset-sm text-primary" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" /> {t.label}
            </NavLink>
          );
        })}
      </div>

      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
      >
        <Outlet />
      </motion.div>
    </div>
  );
}
