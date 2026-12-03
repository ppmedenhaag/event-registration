import type { Route } from "./+types/registration-qr";
import { adminEmailContext } from "~/lib/admin-context";
import { adminTicket } from "~/lib/admin.server";
import { audit } from "~/lib/db.server";
import { getAppEnv } from "~/lib/env.server";
import { qrPng } from "~/lib/qr";
import { qrFileName } from "~/lib/whatsapp-share";

// QR image of one participant's ticket, for panitia who send it by WhatsApp when the email cannot reach the registrant
// ("QR untuk WhatsApp" on /admin/registrations/:id). Admin only (behind the admin layout), rendered in-Worker (no third
// party), never cached. Audited per image without names (position only): who handed out which ticket stays traceable.
export async function loader({ params, url, context }: Route.LoaderArgs) {
  const env = getAppEnv();
  const ticket = await adminTicket(env.DB, params.id, params.participantId);
  if (!ticket) return new Response("Tiket tidak ditemukan.", { status: 404 });
  const download = url.searchParams.get("download") === "1";
  await audit(env.DB, context.get(adminEmailContext), download ? "ticket.qr_download" : "ticket.qr_view", params.id, {
    position: ticket.position,
  });
  const png = new Uint8Array(await qrPng(ticket.qr_token, { scale: 10 }));
  return new Response(png, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${qrFileName(ticket)}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
