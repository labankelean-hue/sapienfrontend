import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth, type AppRole } from "@/lib/auth";
import { ProtectedRoute } from "@/lib/ProtectedRoute";
import { AppShell } from "@/components/layout/AppShell";
import { Toaster } from "@/components/ui/sonner";

import AuthPage from "@/pages/Auth";
import DownloadPage from "@/pages/Download";
import Dashboard from "@/pages/Dashboard";
import POS from "@/pages/POS";
import Products from "@/pages/Products";
import Inventory from "@/pages/Inventory";
import Sales from "@/pages/Sales";
import RecordSale from "@/pages/RecordSale";
import Credits from "@/pages/Credits";
import Customers from "@/pages/Customers";
import Suppliers from "@/pages/Suppliers";
import Purchases from "@/pages/Purchases";
import Stores from "@/pages/Stores";
import Transfers from "@/pages/Transfers";
import SupplierDashboard from "@/pages/SupplierDashboard";
import AuditLogs from "@/pages/AuditLogs";
import OfflineQueue from "@/pages/OfflineQueue";
import Staff from "@/pages/Staff";
import Reports from "@/pages/Reports";
import Settings from "@/pages/Settings";
import Distributor from "@/pages/Distributor";
import DistributorLayout from "@/pages/distributor/DistributorLayout";
import DistributorPos from "@/pages/distributor/DistributorPos";
import DistributorDashboard from "@/pages/distributor/DistributorDashboard";
import DistributorSales from "@/pages/distributor/DistributorSales";
import DistributorPricing from "@/pages/distributor/DistributorPricing";
import DistributorReports from "@/pages/distributor/DistributorReports";
import DistributorSettings from "@/pages/distributor/DistributorSettings";
import Driver from "@/pages/Driver";
import Shifts from "@/pages/Shifts";
import BridgeSyncStatus from "@/pages/BridgeSyncStatus";

const MANAGERS: AppRole[] = ["admin", "super_admin", "manager"];
const ADMINS: AppRole[] = ["admin", "super_admin"];
const SALES: AppRole[] = ["admin", "super_admin", "manager", "cashier"];
const DISTRIBUTOR_POS: AppRole[] = ["admin", "super_admin", "manager", "cashier"];

function homeFor(roles: AppRole[]): string {
  if (roles.some((r) => MANAGERS.includes(r))) return "/dashboard";
  if (roles.includes("cashier")) return "/pos";
  if (roles.includes("distributor")) return "/distributor";
  if (roles.includes("driver")) return "/driver";
  return "/customers";
}

function RoleRoute({ roles, children }: { roles: AppRole[]; children: React.ReactNode }) {
  const { hasAnyRole, roles: current } = useAuth();
  if (hasAnyRole(roles)) return <>{children}</>;
  return <Navigate to={homeFor(current)} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <AccountCacheGuard />
      <BrowserRouter>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/download" element={<DownloadPage />} />
          <Route
            element={
              <ProtectedRoute>
                <AppShell />
              </ProtectedRoute>
            }
          >
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route
              path="/dashboard"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Dashboard />
                </RoleRoute>
              }
            />
            <Route
              path="/pos"
              element={
                <RoleRoute roles={SALES}>
                  <POS />
                </RoleRoute>
              }
            />
            <Route
              path="/shifts"
              element={
                <RoleRoute roles={SALES}>
                  <Shifts />
                </RoleRoute>
              }
            />
            <Route
              path="/products"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Products />
                </RoleRoute>
              }
            />
            <Route
              path="/inventory"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Inventory />
                </RoleRoute>
              }
            />
            <Route
              path="/sales"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Sales />
                </RoleRoute>
              }
            />
            <Route
              path="/record-sale"
              element={
                <RoleRoute roles={ADMINS}>
                  <RecordSale />
                </RoleRoute>
              }
            />
            <Route
              path="/credits"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Credits />
                </RoleRoute>
              }
            />
            <Route
              path="/customers"
              element={
                <RoleRoute roles={SALES}>
                  <Customers />
                </RoleRoute>
              }
            />
            <Route
              path="/suppliers"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Suppliers />
                </RoleRoute>
              }
            />
            <Route
              path="/supplier-dashboard"
              element={
                <RoleRoute roles={MANAGERS}>
                  <SupplierDashboard />
                </RoleRoute>
              }
            />
            <Route
              path="/purchases"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Purchases />
                </RoleRoute>
              }
            />
            <Route
              path="/stores"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Stores />
                </RoleRoute>
              }
            />
            <Route
              path="/transfers"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Transfers />
                </RoleRoute>
              }
            />
            <Route
              path="/audit-logs"
              element={
                <RoleRoute roles={MANAGERS}>
                  <AuditLogs />
                </RoleRoute>
              }
            />
            <Route
              path="/offline-queue"
              element={
                <RoleRoute roles={MANAGERS}>
                  <OfflineQueue />
                </RoleRoute>
              }
            />
            <Route
              path="/staff"
              element={
                <RoleRoute roles={ADMINS}>
                  <Staff />
                </RoleRoute>
              }
            />
            <Route
              path="/reports"
              element={
                <RoleRoute roles={MANAGERS}>
                  <Reports />
                </RoleRoute>
              }
            />
            <Route
              path="/distributor-pos"
              element={
                <RoleRoute roles={DISTRIBUTOR_POS}>
                  <DistributorLayout />
                </RoleRoute>
              }
            >
              <Route index element={<Navigate to="terminal" replace />} />
              <Route path="terminal" element={<DistributorPos />} />
              <Route
                path="dashboard"
                element={
                  <RoleRoute roles={MANAGERS}>
                    <DistributorDashboard />
                  </RoleRoute>
                }
              />
              <Route
                path="sales"
                element={
                  <RoleRoute roles={MANAGERS}>
                    <DistributorSales />
                  </RoleRoute>
                }
              />
              <Route
                path="pricing"
                element={
                  <RoleRoute roles={MANAGERS}>
                    <DistributorPricing />
                  </RoleRoute>
                }
              />
              <Route
                path="reports"
                element={
                  <RoleRoute roles={MANAGERS}>
                    <DistributorReports />
                  </RoleRoute>
                }
              />
              <Route
                path="settings"
                element={
                  <RoleRoute roles={ADMINS}>
                    <DistributorSettings />
                  </RoleRoute>
                }
              />
            </Route>
            <Route
              path="/distributor"
              element={
                <RoleRoute roles={["admin", "super_admin", "distributor"]}>
                  <Distributor />
                </RoleRoute>
              }
            />
            <Route
              path="/driver"
              element={
                <RoleRoute roles={["admin", "super_admin", "driver"]}>
                  <Driver />
                </RoleRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <RoleRoute roles={ADMINS}>
                  <Settings />
                </RoleRoute>
              }
            />
            <Route
              path="/bridge-sync"
              element={
                <RoleRoute roles={ADMINS}>
                  <BridgeSyncStatus />
                </RoleRoute>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </AuthProvider>
  );
}

/**
 * In-memory query data belongs to the signed-in account. Drop it whenever the
 * account changes so one user can never see another user's cached rows.
 */
function AccountCacheGuard() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const previous = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const current = user?.id ?? null;
    if (previous.current !== undefined && previous.current !== current) {
      qc.clear();
    }
    previous.current = current;
  }, [user?.id, qc]);

  return null;
}
