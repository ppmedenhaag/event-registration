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

// ------------------------------------------------------------------------------------------------ email issues

/** Ids shared with campaigns.server.ts (kept here so the check-in code does not load the email modules). */
export const REMINDER_CAMPAIGN = "pengingat-akhir-2026";
export const REMINDER_MAX_ATTEMPTS = 5;
/** A sent email with no provider report after this long counts as an issue (almost every email gets "delivered" within minutes). */
export const NO_REPORT_MS = 60 * 60_000;

/**
 * The reminder did not (verifiably) reach the registrant: bounce, spam, delayed, failed, stuck, or sent without any
 * report for NO_REPORT_MS. Such registrations get the "QR untuk WhatsApp" panel on the admin page and appear by name
 * in the check-in app (EMAIL_ISSUE_SQL is the same rule in SQL).
 */
export function reminderNeedsAttention(state: ReminderState, sentAt: string | null, now: Date): boolean {
  if (state === "bounce" || state === "spam" || state === "tertunda" || state === "gagal" || state === "macet") return true;
  return state === "terkirim" && !!sentAt && Date.parse(sentAt) <= now.getTime() - NO_REPORT_MS;
}

/** SQL form of reminderNeedsAttention for a delivery row aliased `d`; binds: emailIssueBinds(now). */
export const EMAIL_ISSUE_SQL = `(d.status = 'failed' OR (d.status = 'pending' AND d.attempts >= ?)
  OR (d.status = 'sent' AND (d.delivery_status IN ('bounced', 'complained', 'delayed') OR (d.delivery_status IS NULL AND d.sent_at <= ?))))`;
export const emailIssueBinds = (now: Date) => [REMINDER_MAX_ATTEMPTS, new Date(now.getTime() - NO_REPORT_MS).toISOString()] as const;
