import { createServerFn } from "@tanstack/react-start";
import { apiBaseUrl, assertAuthenticated } from "@/lib/server-api";

type AppRole = "super_admin" | "admin" | "manager" | "cashier" | "distributor" | "driver";

interface CreateStaffInput {
  full_name: string;
  email: string;
  phone: string;
  password: string;
  role: AppRole;
  branch_id?: string | null;
}

function validate(input: unknown): CreateStaffInput {
  const i = input as CreateStaffInput;
  if (!i?.full_name?.trim()) throw new Error("Full name required");
  if (!i?.email?.trim()) throw new Error("Email required");
  if (!i?.phone?.trim()) throw new Error("Phone required");
  if (!i?.password || i.password.length < 6) throw new Error("Password must be at least 6 characters");
  if (!i?.role) throw new Error("Role required");
  return {
    full_name: i.full_name.trim(),
    email: i.email.trim().toLowerCase(),
    phone: i.phone.trim(),
    password: i.password,
    role: i.role,
    branch_id: i.branch_id || null,
  };
}

export const createStaff = createServerFn({ method: "POST" })
  .inputValidator(validate)
  .handler(async ({ data }) => {
    const authorization = await assertAuthenticated();

    const res = await fetch(`${apiBaseUrl()}/staff`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: authorization,
      },
      body: JSON.stringify(data),
    });

    const body = (await res.json().catch(() => null)) as { message?: string; data?: { id: string } } | null;
    if (!res.ok) throw new Error(body?.message || `Request failed (${res.status})`);
    return body?.data ?? null;
  });
