import { data } from "react-router";

import type { Route } from "./+types/email-reminder-preview";
import { SAMPLE_PARTICIPANTS, SAMPLE_REGISTRANT, buildGuestEmail, buildReminderEmail, reminderVersion } from "~/lib/campaigns.server";
import { emailConfig } from "~/lib/config.server";
import { getEventBySlug } from "~/lib/db.server";
import { isReminderVariant } from "~/lib/email/event-reminder";
import { getAppEnv } from "~/lib/env.server";

// Preview of one design of the final reminder with the sample family (?v=a|b|c, &test=1 adds the test banner).
// Attached images (QR codes, and the poster/map when EMAIL_INLINE_IMAGES) become data: URIs; linked images load from our origin.
export async function loader({ request }: Route.LoaderArgs) {
  const env = getAppEnv();
  const url = new URL(request.url);
  const variant = url.searchParams.get("v") ?? "a";
  if (variant !== "guest" && !isReminderVariant(variant)) throw data("Desain tidak dikenal", { status: 400 });
  const event = await getEventBySlug(env.DB, env.DEFAULT_EVENT_SLUG ?? "");
  if (!event) throw data("Acara tidak ditemukan", { status: 404 });

  const cfg = emailConfig(env);
  // ?v=guest: the generic invited-guest email (no name, no QR code).
  const mail =
    variant === "guest"
      ? await buildGuestEmail(cfg, event)
      : await buildReminderEmail(cfg, event, variant, SAMPLE_REGISTRANT, SAMPLE_PARTICIPANTS.map((p) => ({ ...p })), {
          test: url.searchParams.get("test") === "1" ? { version: await reminderVersion(event, variant, cfg.replyTo) } : undefined,
        });
  let html = mail.html;
  for (const a of mail.attachments) {
    if (!a.contentId) continue;
    html = html.replaceAll(`cid:${a.contentId}`, `data:${a.contentType};base64,${a.contentBase64}`);
  }
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // Images: inline data, our own origins (public + asset origin). No scripts.
      "Content-Security-Policy": "default-src 'none'; img-src data: https: http://localhost:*; style-src 'unsafe-inline'",
      "Cache-Control": "no-store",
    },
  });
}
