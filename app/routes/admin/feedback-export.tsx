import { data } from "react-router";

import type { Route } from "./+types/feedback-export";
import { adminEmailContext } from "~/lib/admin-context";
import { toCsv } from "~/lib/csv";
import { audit, getEventBySlug } from "~/lib/db.server";
import { getAppEnv } from "~/lib/env.server";
import { feedbackExportRows } from "~/lib/feedback.server";

// Resource route (no UI): GET /admin/feedback/export -> CSV of the anonymous feedback, one row per response.
export async function loader({ context }: Route.LoaderArgs) {
  const env = getAppEnv();
  const event = await getEventBySlug(env.DB, env.DEFAULT_EVENT_SLUG ?? "");
  if (!event) throw data("Acara tidak ditemukan.", { status: 404 });
  const rows = await feedbackExportRows(env.DB, event.id);
  await audit(env.DB, context.get(adminEmailContext), "export.feedback", null, { rows: rows.length });
  return new Response(toCsv(rows, ["Tanggal", "Penilaian", "Masukan untuk panitia", "Pesan untuk pemateri"]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${event.slug}-feedback.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
