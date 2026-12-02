import type { Route } from "./+types/email-reminder-export";
import { adminEmailContext } from "~/lib/admin-context";
import { campaignDeliveryList } from "~/lib/campaigns.server";
import { toCsv } from "~/lib/csv";
import { audit } from "~/lib/db.server";
import { REMINDER_STATE, shortDeliveryDetail } from "~/lib/delivery-text";
import { getAppEnv } from "~/lib/env.server";
import { formatDateTime } from "~/lib/format";

// CSV of the reminder list ("Daftar pengiriman"): one row per registration with the state of its email.
// Admin only (behind the admin layout); audited without names, like /admin/export.
export async function loader({ context }: Route.LoaderArgs) {
  const env = getAppEnv();
  const rows = await campaignDeliveryList(env.DB);
  await audit(env.DB, context.get(adminEmailContext), "campaign.export", null, { rows: rows.length });
  const csv = toCsv(
    rows.map((r) => ({
      nama: r.registrant_name,
      email: r.email,
      kelompok: r.is_member ? "Anggota" : "Non-anggota",
      jumlah_qr: r.tickets,
      status: REMINDER_STATE[r.state].label,
      terkirim_pada: r.sent_at ? formatDateTime(r.sent_at) : "",
      jumlah_kirim: r.send_count ?? 0,
      qr_dalam_email: r.status === "sent" ? r.tickets_sent : "",
      catatan:
        r.state === "bounce" || r.state === "spam"
          ? shortDeliveryDetail(r.delivery_detail)
          : r.state === "gagal" || r.state === "dilewati"
            ? (r.last_error ?? "")
            : r.status === "sent" && r.tickets_sent < r.tickets
              ? "QR peserta baru belum terkirim"
              : "",
    })),
  );
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="email-pengingat-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
