// Display helpers for provider delivery reports (Resend webhook), shared by the admin pages. Browser-safe.

/** One status per registration in the reminder list ("Daftar pengiriman"), from its delivery row (if any). */
export type ReminderState =
  | "belum"
  | "menunggu"
  | "macet"
  | "gagal"
  | "dilewati"
  | "terkirim"
  | "sampai"
  | "tertunda"
  | "bounce"
  | "spam";

export function reminderState(
  row: { status: string | null; delivery_status: string | null; attempts: number | null },
  maxAttempts: number,
): ReminderState {
  if (!row.status) return "belum";
  if (row.status === "pending") return (row.attempts ?? 0) >= maxAttempts ? "macet" : "menunggu";
  if (row.status === "failed") return "gagal";
  if (row.status === "skipped") return "dilewati";
  if (row.delivery_status === "bounced") return "bounce";
  if (row.delivery_status === "complained") return "spam";
  if (row.delivery_status === "delivered") return "sampai";
  if (row.delivery_status === "delayed") return "tertunda";
  return "terkirim";
}

export const REMINDER_STATE: Record<ReminderState, { label: string; tone: "ok" | "wait" | "bad" | "none" }> = {
  sampai: { label: "Sampai di server penerima", tone: "ok" },
  terkirim: { label: "Terkirim (belum ada laporan)", tone: "ok" },
  tertunda: { label: "Tertunda", tone: "wait" },
  menunggu: { label: "Menunggu dikirim", tone: "wait" },
  bounce: { label: "Bounce", tone: "bad" },
  spam: { label: "Ditandai spam", tone: "bad" },
  gagal: { label: "Gagal", tone: "bad" },
  macet: { label: "Macet", tone: "bad" },
  belum: { label: "Belum dijadwalkan", tone: "none" },
  dilewati: { label: "Dilewati", tone: "none" },
};

/**
 * "Permanent · General · The recipient's email provider sent a hard bounce message, but ... list. Sending ..."
 * -> "Permanent · General · The recipient's email provider sent a hard bounce message, but didn't specify the reason for the hard bounce."
 * Keeps the type/subtype and only the FIRST sentence of the message, capped at `max` characters on a word boundary.
 * The full text belongs in a tooltip (title attribute).
 */
export function shortDeliveryDetail(detail: string | null | undefined, max = 140): string {
  if (!detail) return "";
  const parts = detail.split(" · ");
  const head = parts.length > 2 ? parts.slice(0, 2).join(" · ") : "";
  const message = parts.length > 2 ? parts.slice(2).join(" · ") : detail;
  const first = (message.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? message).trim();
  const short = first.length > max ? `${first.slice(0, max).replace(/\s+\S*$/, "")}…` : first;
  return head ? `${head} · ${short}` : short;
}
