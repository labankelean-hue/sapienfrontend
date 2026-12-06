import { getRequest } from "@tanstack/react-start/server";

export function apiBaseUrl(): string {
  const base = process.env.API_URL || process.env.VITE_API_URL || "http://127.0.0.1:8000/api/v1";
  return base.replace(/\/$/, "");
}

export function callerAuthorization(): string | null {
  const request = getRequest();
  return request?.headers.get("authorization") ?? null;
}

export async function assertAuthenticated(): Promise<string> {
  const authorization = callerAuthorization();
  if (!authorization) throw new Error("Unauthorized");

  const res = await fetch(`${apiBaseUrl()}/auth/me`, {
    headers: { Accept: "application/json", Authorization: authorization },
  });
  if (!res.ok) throw new Error("Unauthorized");
  return authorization;
}
