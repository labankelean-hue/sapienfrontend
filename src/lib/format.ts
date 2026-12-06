export const money = (n: number | string | null | undefined) =>
  `KSh ${Number(n ?? 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const qty = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString("en-KE", { maximumFractionDigits: 3 });

export const dateShort = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" }) : "—";

export const dateTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString("en-KE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
