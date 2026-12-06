/**
 * Supabase-compatible client backed by the Laravel API (`/api/v1`).
 * Keeps the existing page code (query builder chains, auth calls, query keys) intact.
 */
type Json = Record<string, unknown>;

const env = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}) as Record<
  string,
  string | undefined
>;

// Inside the Electron desktop shell the renderer is served by the embedded
// local API itself, so API calls are same-origin and always reachable — even
// with no internet. Everywhere else the configured remote URL is used.
const IS_DESKTOP =
  typeof window !== "undefined" &&
  !!(window as unknown as { sapienDesktop?: unknown }).sapienDesktop;

const API_BASE = (
  IS_DESKTOP && typeof window !== "undefined"
    ? `${window.location.origin}/api/v1`
    : env.VITE_API_URL || "http://127.0.0.1:8000/api/v1"
).replace(/\/$/, "");
const STORAGE_KEY = "sapien.api.session";

export { API_BASE };
export const API_ORIGIN = API_BASE.replace(/\/api\/v1$/, "");
export function getStoredSession(): { access_token: string; expires_at: string; user: { id: string; email: string } } | null {
  const s = readSession();
  return s ? { access_token: s.access_token, expires_at: s.expires_at, user: s.user } : null;
}

export interface ApiError {
  message: string;
  code?: string;
  details?: string;
  hint?: string;
  status?: number;
}

interface StoredSession {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: {
    id: string;
    email: string;
    user_metadata?: { full_name?: string | null; phone?: string | null };
    app_metadata?: Json;
    aud?: string;
    created_at?: string;
  };
  /** Cached authorization snapshot so the app can start offline. */
  profile?: Json | null;
  roles?: string[];
}

type AuthEvent = "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "TOKEN_REFRESHED";
type AuthListener = (event: AuthEvent, session: any) => void;

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function readSession(): StoredSession | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.access_token ? parsed : null;
  } catch {
    return null;
  }
}

function writeSession(session: StoredSession | null): void {
  const store = storage();
  if (!store) return;
  if (session) store.setItem(STORAGE_KEY, JSON.stringify(session));
  else store.removeItem(STORAGE_KEY);
}

const listeners = new Set<AuthListener>();

function emit(event: AuthEvent, session: StoredSession | null): void {
  for (const listener of listeners) {
    try {
      listener(event, session);
    } catch {
      /* listener errors must not break auth flow */
    }
  }
}

function sessionFromPayload(payload: Json): StoredSession {
  const user = (payload.user ?? {}) as StoredSession["user"];
  return {
    access_token: String(payload.access_token),
    token_type: "bearer",
    expires_at: String(payload.expires_at),
    user: {
      ...user,
      app_metadata: user.app_metadata ?? {},
      aud: user.aud ?? "authenticated",
    },
    profile: (payload.profile as Json | null) ?? null,
    roles: Array.isArray(payload.roles) ? (payload.roles as string[]) : [],
  };
}

/** Cache the profile/roles snapshot inside the stored session for offline boot. */
export function saveAuthSnapshot(profile: Json | null, roles: string[]): void {
  const session = readSession();
  if (!session) return;
  writeSession({ ...session, profile, roles });
}

function isExpired(session: StoredSession): boolean {
  const expires = Date.parse(session.expires_at);
  if (!Number.isFinite(expires)) return false;
  return expires <= Date.now() + 15_000;
}

function authHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function parseBody(res: Response): Promise<Json | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

function toApiError(body: Json | null, status: number): ApiError {
  const message =
    (typeof body?.message === "string" && body.message) || `Request failed with status ${status}`;
  return {
    message,
    code: typeof body?.code === "string" ? body.code : undefined,
    details: body?.errors ? JSON.stringify(body.errors) : undefined,
    status,
  };
}

type RefreshOutcome =
  | { kind: "ok"; session: StoredSession }
  | { kind: "invalid" }
  | { kind: "unreachable" };

async function refreshStoredSession(session: StoredSession): Promise<RefreshOutcome> {
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      headers: authHeaders(session.access_token),
    });
    if (res.status === 401 || res.status === 403) return { kind: "invalid" };
    const body = await parseBody(res);
    if (!res.ok || !body?.data) return { kind: "unreachable" };
    const payload = body.data as Json;
    if (typeof payload.access_token !== "string" || payload.access_token === "") {
      return { kind: "unreachable" };
    }
    const next = sessionFromPayload(payload);
    writeSession(next);
    emit("TOKEN_REFRESHED", next);
    return { kind: "ok", session: next };
  } catch {
    return { kind: "unreachable" };
  }
}

/**
 * The backend rotates the bearer token on refresh, so concurrent refreshes
 * would race: the second call would present the token the first just revoked.
 * All callers share one in-flight refresh.
 */
let refreshInFlight: Promise<RefreshOutcome> | null = null;

function runRefresh(): Promise<RefreshOutcome> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async (): Promise<RefreshOutcome> => {
    const current = readSession();
    if (!current) return { kind: "invalid" };
    return refreshStoredSession(current);
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/**
 * Refresh the bearer token using the still-valid token. Laravel rotates the
 * token and returns a new expiry; on an authoritative 401 the stored session is
 * removed so the UI can ask for credentials, while the outbox is left intact.
 */
export async function refreshAuthSession(): Promise<"ok" | "invalid" | "unreachable"> {
  const outcome = await runRefresh();
  if (outcome.kind === "invalid") {
    writeSession(null);
    emit("SIGNED_OUT", null);
  }
  return outcome.kind;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function rpcCall(fn: string, args?: Json): Promise<{ data: any; error: ApiError | null }> {
  try {
    const res = await fetch(`${API_BASE}/rpc/${fn}`, {
      method: "POST",
      headers: { ...authHeaders(readSession()?.access_token), "Content-Type": "application/json" },
      body: JSON.stringify(args ?? {}),
    });
    const body = await parseBody(res);
    if (!res.ok) return { data: null, error: toApiError(body, res.status) };
    return { data: body?.data ?? null, error: null };
  } catch (e) {
    return { data: null, error: { message: (e as Error).message } };
  }
}

type FilterOp = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike";

class QueryBuilder {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private params = new URLSearchParams();
  private orders: string[] = [];
  private limitCount?: number;
  private offsetCount?: number;
  private body?: unknown;
  private selectColumns?: string;
  private shape: "many" | "single" | "maybeSingle" = "many";

  constructor(private readonly table: string) {}

  select(columns = "*", _options?: Json): this {
    this.selectColumns = columns;
    return this;
  }

  insert(values: Json | Json[]): this {
    this.op = "insert";
    this.body = values;
    return this;
  }

  update(values: Json): this {
    this.op = "update";
    this.body = values;
    return this;
  }

  delete(): this {
    this.op = "delete";
    return this;
  }

  private filter(op: FilterOp, column: string, value: unknown): this {
    if (value === undefined) return this;
    if (value === null) {
      this.params.append(`is[${column}]`, "null");
      return this;
    }
    this.params.append(`${op}[${column}]`, String(value));
    return this;
  }

  eq(column: string, value: unknown): this {
    return this.filter("eq", column, value);
  }

  neq(column: string, value: unknown): this {
    return this.filter("neq", column, value);
  }

  gt(column: string, value: unknown): this {
    return this.filter("gt", column, value);
  }

  gte(column: string, value: unknown): this {
    return this.filter("gte", column, value);
  }

  lt(column: string, value: unknown): this {
    return this.filter("lt", column, value);
  }

  lte(column: string, value: unknown): this {
    return this.filter("lte", column, value);
  }

  like(column: string, pattern: string): this {
    return this.filter("like", column, pattern);
  }

  ilike(column: string, pattern: string): this {
    return this.filter("ilike", column, pattern);
  }

  in(column: string, values: readonly unknown[]): this {
    this.params.append(`in[${column}]`, values.map((v) => String(v)).join(","));
    return this;
  }

  is(column: string, value: null | boolean): this {
    if (value === null) this.params.append(`is[${column}]`, "null");
    else this.params.append(`is[${column}]`, String(value));
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orders.push(`${column}.${options?.ascending === false ? "desc" : "asc"}`);
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number): this {
    this.offsetCount = from;
    this.limitCount = to - from + 1;
    return this;
  }

  single(): this {
    this.shape = "single";
    return this;
  }

  maybeSingle(): this {
    this.shape = "maybeSingle";
    return this;
  }

  private url(): string {
    const params = new URLSearchParams(this.params);
    if (this.selectColumns) params.set("select", this.selectColumns);
    if (this.orders.length) params.set("order", this.orders.join(","));
    if (this.limitCount !== undefined) params.set("limit", String(this.limitCount));
    if (this.offsetCount !== undefined) params.set("offset", String(this.offsetCount));
    const qs = params.toString();
    return `${API_BASE}/${this.table}${qs ? `?${qs}` : ""}`;
  }

  private async execute(): Promise<{ data: any; error: ApiError | null }> {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { data: null, error: { message: "You are offline" } };
    }
    const headers = authHeaders(readSession()?.access_token);
    const init: RequestInit = { method: this.op === "select" ? "GET" : this.op.toUpperCase(), headers };

    if (this.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(this.body);
    }

    let res: Response;
    try {
      res = await fetch(this.url(), init);
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }

    const body = await parseBody(res);
    if (!res.ok) return { data: null, error: toApiError(body, res.status) };

    const rows = body?.data ?? null;

    if (this.shape === "many") return { data: rows, error: null };

    const list = Array.isArray(rows) ? rows : rows == null ? [] : [rows];
    if (list.length === 0) {
      if (this.shape === "single") {
        return {
          data: null,
          error: { message: "No rows returned", code: "PGRST116" },
        };
      }
      return { data: null, error: null };
    }
    return { data: list[0], error: null };
  }

  then<TResult1 = { data: any; error: ApiError | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: ApiError | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: ApiError | null) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  catch<TResult = never>(
    onrejected?: ((reason: ApiError | null) => TResult | PromiseLike<TResult>) | null,
  ): Promise<{ data: any; error: ApiError | null } | TResult> {
    return this.execute().catch(onrejected);
  }

  finally(onfinally?: (() => void) | null): Promise<{ data: any; error: ApiError | null }> {
    return this.execute().finally(onfinally);
  }

  get [Symbol.toStringTag](): string {
    return "Promise";
  }
}

/**
 * Authenticated call to a dedicated (non-resource) v1 endpoint such as
 * payments/stats or payments/stk/initiate. Returns the `data` envelope.
 */
export async function apiCall<T = unknown>(
  path: string,
  init?: { method?: string; body?: unknown; query?: Record<string, string | number | undefined> },
): Promise<{ data: T | null; error: ApiError | null }> {
  try {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(init?.query ?? {})) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    const suffix = qs.size ? `?${qs.toString()}` : "";
    const headers = { ...authHeaders(readSession()?.access_token) } as Record<string, string>;
    const reqInit: RequestInit = { method: init?.method ?? "GET", headers };
    if (init?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      reqInit.body = JSON.stringify(init.body);
    }
    const res = await fetch(`${API_BASE}${path}${suffix}`, reqInit);
    const body = await parseBody(res);
    if (!res.ok) return { data: null, error: toApiError(body, res.status) };
    return { data: (body?.data ?? null) as T | null, error: null };
  } catch (e) {
    return { data: null, error: { message: (e as Error).message } };
  }
}

export const supabase = {
  from(table: string): QueryBuilder {
    return new QueryBuilder(table);
  },

  rpc(fn: string, args?: Json) {
    return rpcCall(fn, args);
  },

  auth: {
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      try {
        const res = await fetch(`${API_BASE}/auth/login`, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const body = await parseBody(res);
        if (!res.ok) {
          const error = toApiError(body, res.status);
          return { data: { user: null, session: null }, error: new Error(error.message) };
        }

        const session = sessionFromPayload((body?.data ?? {}) as Json);
        writeSession(session);
        emit("SIGNED_IN", session);
        return { data: { user: session.user as any, session: session as any }, error: null };
      } catch (e) {
        return { data: { user: null, session: null }, error: e as Error };
      }
    },

    async getSession() {
      let session = readSession();
      if (!session) return { data: { session: null as any }, error: null };

      if (isExpired(session)) {
        const outcome = await runRefresh();
        if (outcome.kind === "invalid") {
          if (readSession()) {
            writeSession(null);
            emit("SIGNED_OUT", null);
          }
          return { data: { session: null as any }, error: null };
        }
        // Network unavailable: keep the stored session so the app stays usable
        // offline. Server calls fail with 401 until it refreshes.
        if (outcome.kind === "ok") session = outcome.session;
      }

      return { data: { session: session as any }, error: null };
    },

    async getUser() {
      const session = readSession();
      return { data: { user: session?.user ?? null }, error: null };
    },

    async setSession(tokens: { access_token: string; refresh_token?: string; expires_at?: number }) {
      if (!tokens?.access_token) {
        return { data: { session: null }, error: new Error("Invalid session") };
      }
      const res = await fetch(`${API_BASE}/auth/me`, { headers: authHeaders(tokens.access_token) });
      const body = await parseBody(res);
      if (!res.ok || !body?.data) {
        return { data: { session: null }, error: new Error("Invalid session") };
      }
      const payload = body.data as Json;
      const session = sessionFromPayload({
        ...payload,
        access_token: tokens.access_token,
        expires_at: tokens.expires_at
          ? new Date(tokens.expires_at * 1000).toISOString()
          : new Date(Date.now() + 30 * 864e5).toISOString(),
      });
      writeSession(session);
      emit("SIGNED_IN", session);
      return { data: { session }, error: null };
    },

    /** First-run device setup — only succeeds while the local DB has zero users. */
    async setupAdmin(input: {
      full_name: string;
      email: string;
      phone?: string;
      password: string;
      branch_name?: string;
    }) {
      try {
        const res = await fetch(`${API_BASE}/setup/admin`, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const body = await parseBody(res);
        if (!res.ok) {
          const error = toApiError(body, res.status);
          return { data: { user: null, session: null }, error: new Error(error.message) };
        }
        const session = sessionFromPayload((body?.data ?? {}) as Json);
        writeSession(session);
        emit("SIGNED_IN", session);
        return { data: { user: session.user as any, session: session as any }, error: null };
      } catch (e) {
        return { data: { user: null, session: null }, error: e as Error };
      }
    },

    async signOut() {
      const session = readSession();
      writeSession(null);
      emit("SIGNED_OUT", null);
      if (session?.access_token) {
        try {
          await fetch(`${API_BASE}/auth/logout`, {
            method: "POST",
            headers: authHeaders(session.access_token),
          });
        } catch {
          /* token revocation is best-effort */
        }
      }
      return { error: null };
    },

    onAuthStateChange(callback: AuthListener) {
      listeners.add(callback);
      const initial = readSession();
      setTimeout(() => {
        if (listeners.has(callback)) callback("INITIAL_SESSION", initial);
      }, 0);
      return {
        data: {
          subscription: {
            unsubscribe() {
              listeners.delete(callback);
            },
          },
        },
      };
    },
  },
};
