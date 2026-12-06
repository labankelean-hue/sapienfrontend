import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { saveAuthSnapshot, supabase } from "@/integrations/api/client";
import { syncEngine } from "@/lib/sync-engine";

export type AppRole = "super_admin" | "admin" | "manager" | "cashier" | "distributor" | "driver";

export interface Profile {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  branch_id: string | null;
  is_active: boolean;
  photo_url: string | null;
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  roles: AppRole[];
  loading: boolean;
  hasRole: (role: AppRole) => boolean;
  hasAnyRole: (roles: AppRole[]) => boolean;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

type LoadResult = "ok" | "auth" | "network";

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [loading, setLoading] = useState(true);

  const loadProfileAndRoles = async (uid: string): Promise<LoadResult> => {
    const [{ data: prof, error: pErr }, { data: roleRows, error: rErr }] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", uid).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", uid),
    ]);

    const error = (pErr ?? rErr) as { status?: number } | null;
    if (error) {
      return error.status === 401 ? "auth" : "network";
    }

    const nextProfile = (prof as Profile | null) ?? null;
    const nextRoles = ((roleRows ?? []) as { role: AppRole }[]).map((r) => r.role);

    setProfile(nextProfile);
    setRoles(nextRoles);
    saveAuthSnapshot(nextProfile as unknown as Record<string, unknown> | null, nextRoles);
    return "ok";
  };

  useEffect(() => {
    let cancelled = false;

    const handle = async (event: string, s: Session | null) => {
      if (cancelled) return;
      setSession(s);
      setUser(s?.user ?? null);

      if (!s?.user) {
        setProfile(null);
        setRoles([]);
        setLoading(false);
        return;
      }

      // Restore the last authorized snapshot immediately (works offline).
      const cachedProfile = (s as unknown as { profile?: Profile | null }).profile ?? null;
      const cachedRoles = (s as unknown as { roles?: AppRole[] }).roles ?? [];
      if (cachedProfile) setProfile(cachedProfile);
      if (cachedRoles.length) setRoles(cachedRoles);

      if (event === "SIGNED_OUT") return;
      if (event === "INITIAL_SESSION") {
        // Bootstrap below refreshes an expired bearer first, then loads
        // authorization; the stored snapshot is enough until it resolves.
        return;
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setLoading(false);
        return;
      }

      const result = await loadProfileAndRoles(s.user.id);
      if (cancelled) return;

      if (result === "auth") {
        await supabase.auth.signOut();
        return;
      }
      setLoading(false);
    };

    const { data: sub } = supabase.auth.onAuthStateChange((evt, s) => {
      void handle(evt, s as Session | null);
    });

    // getSession refreshes an expired bearer (when reachable) and keeps the
    // stored session offline, so authorization loads against a valid token.
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      const s = data.session;
      if (!s) {
        setSession(null);
        setUser(null);
        setProfile(null);
        setRoles([]);
        setLoading(false);
        return;
      }
      await handle("BOOT", s as Session);
    })();

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    syncEngine.setUser(user?.id ?? null);
  }, [user?.id]);

  const hasRole = (role: AppRole) => roles.includes(role);
  const hasAnyRole = (rs: AppRole[]) => rs.some((r) => roles.includes(r));

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const refresh = async () => {
    if (user && (typeof navigator === "undefined" || navigator.onLine)) {
      await loadProfileAndRoles(user.id);
    }
  };

  return (
    <AuthContext.Provider
      value={{ user, session, profile, roles, loading, hasRole, hasAnyRole, signOut, refresh }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
