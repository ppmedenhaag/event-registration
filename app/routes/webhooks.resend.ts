import { data } from "react-router";

import type { Route } from "./+types/webhooks.resend";
import { featureEnabled } from "~/lib/config.server";
import { recordResendEvent, verifyWebhook } from "~/lib/email/resend-webhook.server";
import { getAppEnv } from "~/lib/env.server";

// POST /webhooks/resend: delivery outcomes (delivered / delayed / bounced / complained) of the campaign emails.
// Served only by a Worker that serves /admin AND has the RESEND_WEBHOOK_SECRET secret (fails closed: 404 otherwise).
const MAX_BODY = 64 * 1024;

export async function loader() {
  throw data("Tidak ditemukan.", { status: 404 });
}

export async function action({ request }: Route.ActionArgs) {
  const env = getAppEnv();
  const secret = env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret || !featureEnabled(env, "admin")) throw data("Tidak ditemukan.", { status: 404 });
  if (request.method !== "POST") throw data("Method not allowed", { status: 405 });
  const body = await request.text();
  if (body.length > MAX_BODY) return new Response("Too large", { status: 413 });
  if (!(await verifyWebhook(secret, request.headers, body))) return new Response("Invalid signature", { status: 401 });
  let event: Parameters<typeof recordResendEvent>[1];
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  const r = await recordResendEvent(env.DB, event);
  if (r.matched) console.log(`resend webhook: ${r.status}`);
  return new Response("ok", { status: 200 });
}
