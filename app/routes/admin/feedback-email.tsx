import { data } from "react-router";

import type { Route } from "./+types/feedback-email";
import { emailConfig } from "~/lib/config.server";
import { getEventBySlug } from "~/lib/db.server";
import { feedbackInviteEmail } from "~/lib/email/feedback-invite";
import { getAppEnv } from "~/lib/env.server";
import { feedbackPath } from "~/lib/feedback";

// Resource route (no UI): GET /admin/feedback/email -> the feedback invitation as it will look, with a made-up name.
// ?format=text shows the plain-text part.
export async function loader({ url }: Route.LoaderArgs) {
  const env = getAppEnv();
  const event = await getEventBySlug(env.DB, env.DEFAULT_EVENT_SLUG ?? "");
  if (!event) throw data("Acara tidak ditemukan.", { status: 404 });
  const cfg = emailConfig(env);
  const origin = cfg.publicUrl ?? url.origin;
  const email = feedbackInviteEmail({
    event,
    registrantName: "Contoh Peserta",
    feedbackUrl: `${origin}${feedbackPath(event.slug)}`,
    contact: cfg.replyTo,
    origin,
  });
  const text = url.searchParams.get("format") === "text";
  return new Response(text ? `Subjek: ${email.subject}\n\n${email.text}` : email.html, {
    headers: { "Content-Type": `${text ? "text/plain" : "text/html"}; charset=utf-8`, "Cache-Control": "no-store" },
  });
}
