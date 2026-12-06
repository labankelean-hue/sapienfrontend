import { Outlet, useLocation, Link, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Boxes,
  Receipt,
  CreditCard,
  Users,
  Truck,
  ClipboardList,
  UserCog,
  BarChart3,
  Settings as SettingsIcon,
  Route as RouteIcon,
  Car,
  Clock,
  LogOut,
  Search,
  Bell,
  Leaf,
  Menu,
  X,
  Store,
  Wifi,
  WifiOff,
  RefreshCw,
  AlertTriangle,
  CloudCheck,
  CloudOff,
} from "lucide-react";
import { useState, useMemo } from "react";
import { useAuth, AppRole } from "@/lib/auth";
import { toast } from "sonner";
import { NotificationBell } from "@/components/NotificationBell";
import { DigitalClock } from "@/components/DigitalClock";
import { OnlineStatusPill } from "@/components/OnlineStatusPill";
import { useSyncEngine } from "@/hooks/useSyncStatus";
import { dateTime } from "@/lib/format";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: AppRole[];
}

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Overview",
    items: [
      {
        to: "/dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        roles: ["admin", "super_admin", "manager"],
      },
    ],
  },
  {
    section: "Sales",
    items: [
      {
        to: "/pos",
        label: "Retail POS",
        icon: ShoppingCart,
        roles: ["admin", "super_admin", "manager", "cashier"],
      },
      {
        to: "/distributor-pos",
        label: "Distributor POS",
        icon: Store,
        roles: ["admin", "super_admin", "manager", "cashier"],
      },
      {
        to: "/shifts",
        label: "Shifts",
        icon: Clock,
        roles: ["admin", "super_admin", "manager", "cashier"],
      },
      { to: "/sales", label: "Sales", icon: Receipt, roles: ["admin", "super_admin", "manager"] },
      {
        to: "/record-sale",
        label: "Record Sale",
        icon: ClipboardList,
        roles: ["admin", "super_admin"],
      },
      {
        to: "/credits",
        label: "Credit Sales",
        icon: CreditCard,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/customers",
        label: "Customers",
        icon: Users,
        roles: ["admin", "super_admin", "manager", "cashier"],
      },
    ],
  },
  {
    section: "Inventory",
    items: [
      {
        to: "/products",
        label: "Products",
        icon: Package,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/inventory",
        label: "Stock Movements",
        icon: Boxes,
        roles: ["admin", "super_admin", "manager"],
      },
      { to: "/stores", label: "Stores", icon: Boxes, roles: ["admin", "super_admin", "manager"] },
      {
        to: "/transfers",
        label: "Transfers",
        icon: RouteIcon,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/suppliers",
        label: "Suppliers",
        icon: Truck,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/supplier-dashboard",
        label: "Supplier Dashboard",
        icon: ClipboardList,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/purchases",
        label: "Purchases",
        icon: ClipboardList,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/audit-logs",
        label: "Audit Logs",
        icon: Clock,
        roles: ["admin", "super_admin", "manager"],
      },
      {
        to: "/offline-queue",
        label: "Offline Queue",
        icon: Bell,
        roles: ["admin", "super_admin", "manager"],
      },
    ],
  },
  {
    section: "Field Ops",
    items: [
      {
        to: "/distributor",
        label: "Delivery Hub",
        icon: RouteIcon,
        roles: ["admin", "super_admin", "distributor"],
      },
      { to: "/driver", label: "Driver", icon: Car, roles: ["admin", "super_admin", "driver"] },
    ],
  },
  {
    section: "Administration",
    items: [
      { to: "/staff", label: "Staff", icon: UserCog, roles: ["admin", "super_admin"] },
      {
        to: "/reports",
        label: "Reports",
        icon: BarChart3,
        roles: ["admin", "super_admin", "manager"],
      },
      { to: "/settings", label: "Settings", icon: SettingsIcon, roles: ["admin", "super_admin"] },
    ],
  },
];

export function AppShell() {
  const { profile, roles, signOut, hasAnyRole } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const sync = useSyncEngine();

  const visibleSections = useMemo(
    () =>
      NAV.map((s) => ({
        ...s,
        items: s.items.filter((i) => !i.roles || hasAnyRole(i.roles)),
      })).filter((s) => s.items.length > 0),
    [roles], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleSignOut = async () => {
    await signOut();
    toast.success("Signed out");
    navigate("/auth", { replace: true });
  };

  const primaryRole = roles[0] ?? "cashier";

  return (
    <div className="min-h-screen flex">
      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 p-3 transition-transform lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="neu h-full flex flex-col p-4 overflow-hidden">
          <div className="flex items-center justify-between mb-4">
            <Link to="/dashboard" className="flex items-center gap-2.5">
              <div className="neu-primary w-9 h-9 flex items-center justify-center">
                <Leaf className="h-4 w-4" />
              </div>
              <div className="leading-tight">
                <div className="font-bold text-sm">Sapien</div>
                <div className="text-xs text-muted-foreground">Farmcare ERP</div>
              </div>
            </Link>
            <button
              onClick={() => setMobileOpen(false)}
              className="lg:hidden neu-pressable p-2"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto -mx-1 px-1 space-y-4">
            {visibleSections.map((section) => (
              <div key={section.section}>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2.5 mb-1.5">
                  {section.section}
                </div>
                <div className="space-y-0.5">
                  {section.items.map((item) => {
                    const active =
                      location.pathname === item.to || location.pathname.startsWith(`${item.to}/`);
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                          active
                            ? "bg-accent text-accent-foreground font-semibold"
                            : "text-foreground/80 hover:bg-secondary hover:text-foreground"
                        }`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${active ? "text-primary" : ""}`} />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="mt-3 neu-inset-sm p-2.5 flex items-center gap-2.5">
            <div className="neu-primary w-8 h-8 rounded-lg flex items-center justify-center text-[11px] font-bold">
              {(profile?.full_name ?? profile?.email ?? "?").slice(0, 1).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-medium truncate">
                {profile?.full_name ?? profile?.email}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-primary font-semibold">
                {primaryRole.replace("_", " ")}
              </div>
            </div>
            <button onClick={handleSignOut} className="neu-pressable p-2" aria-label="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Main */}
      <main className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 px-4 lg:px-6 pt-3 pb-2">
          <div className="neu-sm flex items-center gap-2.5 px-3 py-2">
            <button
              className="lg:hidden neu-pressable p-1.5"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="neu-inset-sm flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1">
              <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <input
                placeholder="Search products, customers, receipts…"
                className="flex-1 min-w-0 bg-transparent outline-none text-[13px]"
              />
            </div>
            <OnlineStatusPill />
            <DigitalClock />
            <NotificationBell />
          </div>
        </header>

        <div className="flex-1 px-4 lg:px-6 pb-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Status bar */}
        <footer className="shrink-0 border-t bg-surface px-4 lg:px-6 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5 font-medium">
            {sync.online ? (
              <Wifi className="h-3 w-3 text-[color:var(--success)]" />
            ) : (
              <WifiOff className="h-3 w-3 text-[color:var(--warning)]" />
            )}
            {sync.authExpired
              ? "Session expired"
              : sync.online
                ? sync.reachable
                  ? "Connected"
                  : "API unreachable"
                : "Offline"}
          </span>
          {(sync.pending > 0 || sync.failed > 0 || sync.conflicts > 0) && (
            <span className="flex items-center gap-1.5">
              {sync.phase === "syncing" ? (
                <RefreshCw className="h-3 w-3 animate-spin text-primary" />
              ) : sync.failed + sync.conflicts > 0 ? (
                <AlertTriangle className="h-3 w-3 text-destructive" />
              ) : (
                <CloudOff className="h-3 w-3 text-primary" />
              )}
              {sync.pending + sync.failed + sync.conflicts} queued
              {sync.failed + sync.conflicts > 0
                ? ` · ${sync.failed + sync.conflicts} need attention`
                : ""}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <CloudCheck className="h-3 w-3 text-[color:var(--success)]" />
            {sync.lastSyncedAt
              ? `Synced ${dateTime(new Date(sync.lastSyncedAt).toISOString())}`
              : "No sync yet"}
          </span>
          <span className="ml-auto hidden sm:flex items-center gap-2 truncate">
            <span className="font-semibold text-foreground/70 uppercase tracking-wide">
              {primaryRole.replace("_", " ")}
            </span>
            <span className="truncate">{profile?.full_name ?? profile?.email}</span>
          </span>
        </footer>
      </main>
    </div>
  );
}
