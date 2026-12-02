// Resend webhook (bounces etc.) for the campaign emails (final reminder). Resend signs every call the Svix way:
//   headers svix-id, svix-timestamp, svix-signature ("v1,<base64 HMAC-SHA256>" entries, space separated)
//   signed content `${id}.${timestamp}.${rawBody}`, key = base64 part of the "whsec_..." signing secret.
// The endpoint (routes/webhooks.resend.ts) FAILS CLOSED: 404 without RESEND_WEBHOOK_SECRET, 401 on a bad signature.
// Only the delivery outcome is stored on the matching email (by Resend message id); the payload itself (addresses,
// subject) is not stored or logged.

import { bytesToBase64 } from "../png";

/** Calls older or newer than this are refused (replay protection, like the Svix libraries). */
export const WEBHOOK_TOLERANCE_S = 5 * 60;

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function svixSignature(secret: string, id: string, timestamp: string, body: string) {
  const keyBytes = base64ToBytes(secret.startsWith("whsec_") ? secret.slice(6) : secret);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return bytesToBase64(new Uint8Array(mac));
}

export async function verifyWebhook(secret: string, headers: Headers, body: string, now = Date.now()): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !timestamp || !signatures) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > WEBHOOK_TOLERANCE_S) return false;
  let expected: string;
  try {
    expected = await svixSignature(secret, id, timestamp, body);
  } catch {
    return false; // malformed secret
  }
  return signatures.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    return version === "v1" && !!sig && sameString(sig, expected);
  });
}

const STATUS_BY_TYPE: Record<string, "delivered" | "delayed" | "bounced" | "complained"> = {
  "email.delivered": "delivered",
  "email.delivery_delayed": "delayed",
  "email.bounced": "bounced",
  "email.complained": "complained",
};

interface ResendEvent {
  type?: string;
  created_at?: string;
  data?: { email_id?: string; bounce?: { type?: string; subType?: string; message?: string } };
}

/**
 * Store the outcome on the campaign email with this Resend id. A stronger outcome is never overwritten by a weaker
 * one (bounced/complained > delivered > delayed), so out-of-order calls are harmless; repeated calls are idempotent.
 * Events for other emails (login codes, confirmations) simply match nothing.
 */
export async function recordResendEvent(db: D1Database, event: ResendEvent, now = new Date()): Promise<{ matched: number; status?: string }> {
  const status = event.type ? STATUS_BY_TYPE[event.type] : undefined;
  const emailId = event.data?.email_id;
  if (!status || !emailId) return { matched: 0 };
  const b = event.data?.bounce;
  const detail =
    status === "bounced"
      ? [b?.type, b?.subType, b?.message].filter(Boolean).join(" · ").slice(0, 1000) || "bounce"
      : status === "complained"
        ? "ditandai sebagai spam oleh penerima"
        : status === "delayed"
          ? "pengiriman tertunda (server penerima)"
          : null;
  const rank = (col: string) =>
    `CASE ${col} WHEN 'bounced' THEN 3 WHEN 'complained' THEN 3 WHEN 'delivered' THEN 2 WHEN 'delayed' THEN 1 ELSE 0 END`;
  const res = await db
    .prepare(
      `UPDATE email_campaign_deliveries SET delivery_status = ?1, delivery_detail = ?2, delivery_at = ?3
       WHERE provider_id = ?4 AND ${rank("?1")} >= ${rank("delivery_status")}`,
    )
    .bind(status, detail, event.created_at ?? now.toISOString(), emailId)
    .run();
  return { matched: res.meta.changes ?? 0, status };
}
