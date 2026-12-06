// Stub of @tanstack/react-start for static SPA build (no server).
// Server functions still ship as HTTP endpoints on the backend; we call them
// via fetch instead of the useServerFn RPC helper.
export function createServerFn(_opts?: any) {
  const chain: any = {
    inputValidator: (_v: any) => chain,
    middleware: (_m: any) => chain,
    handler: (fn: any) => fn,
    validator: (_v: any) => chain,
  };
  return chain;
}
export function useServerFn<T extends (...args: any[]) => any>(fn: T): T {
  return fn;
}
export const createMiddleware = () => ({
  server: (_fn: any) => ({ server: (_f: any) => ({}) }),
  client: (_fn: any) => ({}),
});
export const createStart = (_fn: any) => ({});
export function getRequest(): { headers: Headers } | null {
  return null;
}
