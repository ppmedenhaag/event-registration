// One-off email campaigns to every registrant of an event. First (and so far only) use: the final reminder
// "pengingat akhir" before 5 Dec 2026, with three test designs (event-reminder.ts). Flow, see draft-email/plan-pengingat-akhir.md:
//   test (sample data, practice QR codes, to panitia) -> approve ONE design + content version -> pilot (5 members)
//   -> all members -> all non-members, plus single resends and a catch-up. Pause stops all sending.
//
// Safety rules
// - Live rows are queued with one INSERT ... SELECT (never twice: unique index on campaign + registration).
// - A send first CLAIMS its row (attempt counted, 60 s lease), like deliverEmail, so two senders never send the same email.
// - Nothing is sent unless the campaign is 'sending' (except an explicit single resend by an admin) AND the content
//   version this Worker renders equals the approved version (guards against one Worker running other template code).
// - Test sends never contain a real name or ticket code (sample family + PPME-LATIHAN practice codes).
// - No names or addresses in the audit log; counts only.

import { auditStatement, getEventById, type EventRow } from "./db.server";
import { REMINDER_CAMPAIGN, REMINDER_MAX_ATTEMPTS, reminderState, type ReminderState } from "./delivery-text";
import { calendarLinks, icsAttachment } from "./email/calendar";
import { GUEST } from "./email/event-reminder-content";
import {
  MAP_TEXT,
  eventReminderEmail,
  guestInvitationEmail,
  isReminderVariant,
  REMINDER_VARIANTS,
  type ReminderImages,
  type ReminderVariant,
} from "./email/event-reminder";
import { transport, type Attachment, type EmailConfig, type OutgoingEmail } from "./email/send.server";
import { bytesToBase64 } from "./png";
import { qrPng } from "./qr";

export const REMINDER_CAMPAIGN_ID = REMINDER_CAMPAIGN;
export const CAMPAIGN_MAX_ATTEMPTS = REMINDER_MAX_ATTEMPTS;
export const CAMPAIGN_LEASE_MS = 60_000;
export const PILOT_SIZE = 5;
export const MAX_TEST_ADDRESSES = 10;
/** Pause between two sends inside one request (Resend allows a few requests per second). */
const SEND_GAP_MS = 600;

export type CampaignStatus = "draft" | "approved" | "sending" | "paused" | "done";
export type CampaignWave = "pilot" | "member" | "non_member" | "single";

export interface CampaignRow {
  id: string;
  event_id: number;
  template: string;
  status: CampaignStatus;
  approved_variant: ReminderVariant | null;
  approved_version: string | null;
  approved_by: string | null;
  approved_at: string | null;
  test_recipients: string;
  created_at: string;
  updated_at: string;
}

export interface DeliveryRow {
  id: string;
  campaign_id: string;
  registration_id: string | null;
  test_address: string | null;
  wave: string;
  variant: ReminderVariant;
  version: string;
  status: "pending" | "sent" | "failed" | "skipped";
  attempts: number;
  send_count: number;
  provider_id: string | null;
  sent_at: string | null;
  last_error: string | null;
  queued_by: string;
  queued_at: string;
  updated_at: string;
}

export type Result = { ok: boolean; message: string };

export async function getCampaign(db: D1Database, id = REMINDER_CAMPAIGN_ID) {
  return db.prepare("SELECT * FROM email_campaigns WHERE id = ?").bind(id).first<CampaignRow>();
}

// ------------------------------------------------------------------------------------------------ sample + version

/** Made-up family for previews and test sends: every wristband case, practice codes only (the scanner simulates them). */
export const SAMPLE_REGISTRANT = "Ahmad Contoh";
export const SAMPLE_PARTICIPANTS = [
  { name: "Ahmad Contoh", ageGroup: "dewasa", code: "PPME-LATIHAN-01" },
  { name: "Fatimah Contoh", ageGroup: "remaja", code: "PPME-LATIHAN-02" },
  { name: "Nadia Contoh", ageGroup: "anak", code: "PPME-LATIHAN-02" },
  { name: "Rafi Contoh", ageGroup: "balita", code: "PPME-LATIHAN-02" },
] as const;

const POSTER_PATH = "/email/kajian-dr-aisah-dahlan.jpg";
const MAP_PATH = "/email/peta-alur.jpg";
const LOGO_PATH = "/logo-ppme.png";

async function sha(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Content version of one design: hash of the email rendered with the sample family and the CURRENT event settings.
 * Any change to the text, the design, or the event (times, venue, speaker...) gives a new version and voids an approval.
 * Image sources are placeholders, so attaching vs linking the images does not change the version.
 */
export async function reminderVersion(event: EventRow, variant: ReminderVariant, contact: string) {
  const { html } = eventReminderEmail({
    variant,
    event,
    registrantName: SAMPLE_REGISTRANT,
    participants: SAMPLE_PARTICIPANTS.map((p, i) => ({ name: p.name, ageGroup: p.ageGroup, cid: `qr${i + 1}` })),
    calendar: calendarLinks(event),
    contact,
    images: { poster: "img:poster", map: "img:map", mapFull: "img:map", logo: "img:logo" },
  });
  return (await sha(html)).slice(0, 6);
}

export async function reminderVersions(event: EventRow, contact: string) {
  const out = {} as Record<ReminderVariant, string>;
  for (const v of REMINDER_VARIANTS) out[v] = await reminderVersion(event, v, contact);
  return out;
}

// ------------------------------------------------------------------------------------------------ building the email

const imageCache = new Map<string, Attachment>();

async function fetchImage(url: string, cid: string): Promise<Attachment | null> {
  const hit = imageCache.get(url);
  if (hit) return { ...hit, contentId: cid };
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const att: Attachment = {
      filename: url.split("/").pop() ?? cid,
      contentBase64: bytesToBase64(bytes),
      contentId: cid,
      contentType: res.headers.get("content-type")?.split(";")[0] || "image/jpeg",
    };
    imageCache.set(url, att);
    return att;
  } catch {
    return null;
  }
}

/** Poster, map and logo: linked from our own domain, or attached (CID) when cfg.inlineImages (local test sends). */
export async function reminderImages(cfg: EmailConfig): Promise<{ images: ReminderImages; attachments: Attachment[] }> {
  const origin = cfg.assetUrl ?? cfg.publicUrl;
  if (!origin) return { images: { poster: null, map: null, mapFull: null }, attachments: [] };
  // The map is left out entirely (no link, no attachment) while its text block is switched off.
  const withMap = !!MAP_TEXT;
  const remote: ReminderImages = {
    poster: origin + POSTER_PATH,
    map: withMap ? origin + MAP_PATH : null,
    mapFull: withMap ? origin + MAP_PATH : null,
  };
  if (!cfg.inlineImages) return { images: remote, attachments: [] };

  const reachable = !/^https?:\/\/(localhost|127\.|\[::1\])/i.test(origin);
  const [poster, map, logo] = await Promise.all([
    fetchImage(origin + POSTER_PATH, "poster"),
    withMap ? fetchImage(origin + MAP_PATH, "map") : Promise.resolve(null),
    fetchImage(origin + LOGO_PATH, "logo"),
  ]);
  return {
    images: {
      poster: poster ? "cid:poster" : remote.poster,
      map: map ? "cid:map" : remote.map,
      // (remote.map is null when the map is switched off)
      // A "full size" link only makes sense when the recipient can open our origin.
      mapFull: reachable ? remote.mapFull : null,
      logo: logo ? "cid:logo" : undefined,
    },
    attachments: [poster, map, logo].filter((a): a is Attachment => !!a),
  };
}

interface Person {
  name: string;
  ageGroup: string;
  code: string;
}

/** Render one reminder: QR codes (each distinct code once), images, .ics (SEQUENCE 1 updates the earlier entry). */
export async function buildReminderEmail(
  cfg: EmailConfig,
  event: EventRow,
  variant: ReminderVariant,
  registrantName: string,
  people: Person[],
  opts: { test?: { version: string }; now?: Date } = {},
): Promise<Omit<OutgoingEmail, "to">> {
  const qrByCode = new Map<string, string>();
  const attachments: Attachment[] = [];
  for (const p of people) {
    if (qrByCode.has(p.code)) continue;
    const cid = `qr${qrByCode.size + 1}`;
    qrByCode.set(p.code, cid);
    attachments.push({
      filename: `qr-peserta-${qrByCode.size}.png`,
      contentBase64: bytesToBase64(await qrPng(p.code)),
      contentId: cid,
      contentType: "image/png",
    });
  }
  const { images, attachments: imageAttachments } = await reminderImages(cfg);
  const { subject, html, text } = eventReminderEmail({
    variant,
    event,
    registrantName,
    participants: people.map((p) => ({ name: p.name, ageGroup: p.ageGroup, cid: qrByCode.get(p.code)! })),
    calendar: calendarLinks(event),
    contact: cfg.replyTo,
    origin: cfg.assetUrl ?? cfg.publicUrl,
    images,
    test: opts.test,
  });
  attachments.push(...imageAttachments, icsAttachment(event, opts.now, 1));
  return { subject, html, text, attachments };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const newId = () => crypto.randomUUID().replace(/-/g, "");

// ------------------------------------------------------------------------------------------------ invited guests

/** The generic invited-guest email: images like the reminder, calendar entry with the guest check-in line, no QR. */
export async function buildGuestEmail(cfg: EmailConfig, event: EventRow, now = new Date()): Promise<Omit<OutgoingEmail, "to">> {
  const calendarOpts = { checkinNote: GUEST.calendarNote };
  const { images, attachments } = await reminderImages(cfg);
  const { subject, html, text } = guestInvitationEmail({
    event,
    calendar: calendarLinks(event, calendarOpts),
    contact: cfg.replyTo,
    origin: cfg.assetUrl ?? cfg.publicUrl,
    images,
  });
  return { subject, html, text, attachments: [...attachments, icsAttachment(event, now, 1, calendarOpts)] };
}

/**
 * Send the invited-guest email to a few panitia addresses (they forward it to the organisations). Deliberately NOT
 * tracked in the campaign tables: generic content, no registration behind it. Only an audit line with counts.
 * Each click sends again (fresh idempotency key). Same mode as the test sends (EMAIL_TEST_MODE locally).
 */
export async function sendGuestEmails(
  db: D1Database,
  baseCfg: EmailConfig,
  event: EventRow,
  actor: string,
  rawAddresses: string,
  now = new Date(),
): Promise<Result & { results?: { address: string; ok: boolean; error?: string }[] }> {
  const { ok: addresses, bad } = parseAddresses(rawAddresses);
  if (bad.length) return { ok: false, message: `Alamat tidak valid: ${bad.join(", ")}` };
  if (addresses.length === 0) return { ok: false, message: "Isi minimal satu alamat." };
  if (addresses.length > MAX_TEST_ADDRESSES) return { ok: false, message: `Maksimal ${MAX_TEST_ADDRESSES} alamat sekaligus.` };
  const cfg: EmailConfig = { ...baseCfg, mode: baseCfg.testMode ?? baseCfg.mode };
  const mail = await buildGuestEmail(cfg, event, now);
  const batch = newId();
  const results: { address: string; ok: boolean; error?: string }[] = [];
  for (const address of addresses) {
    try {
      await transport(db, cfg, { ...mail, to: address }, { registrationId: null, kind: "guest_invitation", idempotencyKey: `guest:${batch}:${address}` });
      results.push({ address, ok: true });
    } catch (err) {
      results.push({ address, ok: false, error: String((err as Error)?.message ?? err).slice(0, 300) });
    }
    if (cfg.mode === "resend") await sleep(SEND_GAP_MS);
  }
  const sent = results.filter((x) => x.ok).length;
  const failed = results.length - sent;
  await auditStatement(db, actor, "campaign.guest_send", REMINDER_CAMPAIGN_ID, { sent, failed, mode: cfg.mode }, now.toISOString()).run();
  const where = cfg.mode === "log" ? " (mode log: lihat Outbox email)" : "";
  return failed
    ? { ok: false, results, message: `${sent} terkirim, ${failed} gagal: ${results.find((x) => !x.ok)?.error}` }
    : { ok: true, results, message: `Email tamu undangan terkirim ke ${sent} alamat${where}.` };
}

// ------------------------------------------------------------------------------------------------ test sends

export function parseAddresses(raw: string): { ok: string[]; bad: string[] } {
  const parts = raw.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const ok: string[] = [];
  const bad: string[] = [];
  for (const p of parts) (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p) ? ok : bad).push(p);
  return { ok: [...new Set(ok)], bad };
}

export async function saveTestRecipients(db: D1Database, actor: string, raw: string, now = new Date()): Promise<Result> {
  const { ok, bad } = parseAddresses(raw);
  if (bad.length) return { ok: false, message: `Alamat tidak valid: ${bad.join(", ")}` };
  if (ok.length > MAX_TEST_ADDRESSES) return { ok: false, message: `Maksimal ${MAX_TEST_ADDRESSES} alamat penguji.` };
  const nowIso = now.toISOString();
  await db.batch([
    db.prepare("UPDATE email_campaigns SET test_recipients = ?, updated_at = ? WHERE id = ?").bind(ok.join("\n"), nowIso, REMINDER_CAMPAIGN_ID),
    auditStatement(db, actor, "campaign.testers", REMINDER_CAMPAIGN_ID, { count: ok.length }, nowIso),
  ]);
  return { ok: true, message: `${ok.length} alamat penguji disimpan.` };
}

/** Send the chosen designs (default all three) to every saved test address. Sample data only. */
export async function sendTestEmails(
  db: D1Database,
  baseCfg: EmailConfig,
  event: EventRow,
  actor: string,
  variants: ReminderVariant[],
  now = new Date(),
): Promise<Result & { sent?: number; failed?: number }> {
  const campaign = await getCampaign(db);
  if (!campaign) return { ok: false, message: "Kampanye belum ada (migrasi 0025)." };
  const addresses = parseAddresses(campaign.test_recipients).ok;
  if (addresses.length === 0) return { ok: false, message: "Isi dulu alamat penguji." };
  const chosen = variants.filter(isReminderVariant);
  if (chosen.length === 0) return { ok: false, message: "Pilih minimal satu desain." };

  const cfg: EmailConfig = { ...baseCfg, mode: baseCfg.testMode ?? baseCfg.mode };
  const people = SAMPLE_PARTICIPANTS.map((p) => ({ ...p }));
  let sent = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const variant of chosen) {
    const version = await reminderVersion(event, variant, cfg.replyTo);
    const mail = await buildReminderEmail(cfg, event, variant, SAMPLE_REGISTRANT, people, { test: { version }, now });
    for (const address of addresses) {
      const nowIso = new Date().toISOString();
      const row = await db
        .prepare(
          `INSERT INTO email_campaign_deliveries
             (id, campaign_id, registration_id, test_address, wave, variant, version, status, attempts, send_count, queued_by, queued_at, updated_at)
           VALUES (?, ?, NULL, ?, 'test', ?, ?, 'pending', 1, 0, ?, ?, ?)
           ON CONFLICT (campaign_id, lower(test_address), variant, version) WHERE test_address IS NOT NULL
           DO UPDATE SET status = 'pending', attempts = attempts + 1, updated_at = excluded.updated_at
           RETURNING id, send_count`,
        )
        .bind(newId(), campaign.id, address, variant, version, actor, nowIso, nowIso)
        .first<{ id: string; send_count: number }>();
      if (!row) continue;
      try {
        const providerId = await transport(db, cfg, { ...mail, to: address }, {
          registrationId: null,
          kind: `campaign_test_${variant}`,
          idempotencyKey: `campaign:${row.id}:${row.send_count}`,
        });
        await db
          .prepare(
            `UPDATE email_campaign_deliveries SET status = 'sent', provider_id = ?, sent_at = ?, send_count = send_count + 1,
               last_error = NULL, delivery_status = NULL, delivery_detail = NULL, delivery_at = NULL, updated_at = ? WHERE id = ?`,
          )
          .bind(providerId, nowIso, nowIso, row.id)
          .run();
        sent++;
      } catch (err) {
        const message = String((err as Error)?.message ?? err).slice(0, 500);
        await db
          .prepare("UPDATE email_campaign_deliveries SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?")
          .bind(message, nowIso, row.id)
          .run();
        failed++;
        errors.push(message);
      }
      if (cfg.mode === "resend") await sleep(SEND_GAP_MS);
    }
  }
  await auditStatement(db, actor, "campaign.test", campaign.id, { variants: chosen, sent, failed, mode: cfg.mode }, now.toISOString()).run();
  const where = cfg.mode === "log" ? " (mode log: lihat /admin/outbox)" : "";
  return failed
    ? { ok: false, sent, failed, message: `${sent} terkirim, ${failed} gagal: ${errors[0]}` }
    : { ok: true, sent, failed, message: `${sent} email tes terkirim${where}.` };
}

// ------------------------------------------------------------------------------------------------ approve / status

export async function approveCampaign(
  db: D1Database,
  cfg: EmailConfig,
  event: EventRow,
  actor: string,
  variant: string,
  expectedVersion: string,
  now = new Date(),
): Promise<Result> {
  if (!isReminderVariant(variant)) return { ok: false, message: "Desain tidak dikenal." };
  const version = await reminderVersion(event, variant, cfg.replyTo);
  if (version !== expectedVersion) {
    return { ok: false, message: `Isi email sudah berubah (versi sekarang ${version}). Muat ulang halaman dan periksa lagi.` };
  }
  const nowIso = now.toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE email_campaigns SET approved_variant = ?, approved_version = ?, approved_by = ?, approved_at = ?,
           status = CASE WHEN status = 'draft' THEN 'approved' ELSE status END, updated_at = ? WHERE id = ?`,
      )
      .bind(variant, version, actor, nowIso, nowIso, REMINDER_CAMPAIGN_ID),
    auditStatement(db, actor, "campaign.approve", REMINDER_CAMPAIGN_ID, { variant, version }, nowIso),
  ]);
  return { ok: true, message: `Desain ${variant.toUpperCase()} versi ${version} disetujui.` };
}

export async function setCampaignPaused(db: D1Database, actor: string, paused: boolean, now = new Date()): Promise<Result> {
  const nowIso = now.toISOString();
  const res = await db.batch([
    db
      .prepare(
        `UPDATE email_campaigns SET status = ?, updated_at = ?
         WHERE id = ? AND approved_version IS NOT NULL AND status IN ('approved', 'sending', 'paused', 'done')`,
      )
      .bind(paused ? "paused" : "sending", nowIso, REMINDER_CAMPAIGN_ID),
    auditStatement(db, actor, paused ? "campaign.pause" : "campaign.resume", REMINDER_CAMPAIGN_ID, undefined, nowIso),
  ]);
  if ((res[0].meta.changes ?? 0) === 0) return { ok: false, message: "Setujui dulu satu desain." };
  return { ok: true, message: paused ? "Pengiriman dihentikan sementara." : "Pengiriman dilanjutkan." };
}

// ------------------------------------------------------------------------------------------------ queueing

/** Online, accepted registrations with an email and at least one ticket (invited guests have none). */
const ELIGIBLE_SQL = `r.event_id = c.event_id AND r.source = 'online' AND r.status = 'accepted' AND r.email IS NOT NULL
  AND EXISTS (SELECT 1 FROM participants p WHERE p.registration_id = r.id AND p.status = 'accepted' AND p.qr_token IS NOT NULL)`;

/**
 * Queue a wave (pilot = first PILOT_SIZE members, member, non_member) or the catch-up ("missing": registrations
 * never queued, plus sent emails that lack a participant added later). Queueing starts sending (status 'sending').
 */
export async function queueWave(
  db: D1Database,
  actor: string,
  wave: "pilot" | "member" | "non_member" | "missing",
  now = new Date(),
): Promise<Result & { queued?: number }> {
  const campaign = await getCampaign(db);
  if (!campaign?.approved_version || !campaign.approved_variant) return { ok: false, message: "Setujui dulu satu desain." };
  const nowIso = now.toISOString();
  const memberFilter = wave === "pilot" || wave === "member" ? "AND r.is_member = 1" : wave === "non_member" ? "AND r.is_member = 0" : "";
  const limit = wave === "pilot" ? PILOT_SIZE : -1;
  const insert = db
    .prepare(
      `INSERT INTO email_campaign_deliveries
         (id, campaign_id, registration_id, test_address, wave, variant, version, status, attempts, send_count, queued_by, queued_at, updated_at)
       SELECT lower(hex(randomblob(16))), c.id, r.id, NULL, ?, c.approved_variant, c.approved_version, 'pending', 0, 0, ?, ?, ?
       FROM registrations r JOIN email_campaigns c ON c.id = ?
       WHERE ${ELIGIBLE_SQL} ${memberFilter} AND c.approved_version IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM email_campaign_deliveries d WHERE d.campaign_id = c.id AND d.registration_id = r.id)
       ORDER BY r.created_at
       LIMIT ?
       ON CONFLICT DO NOTHING`,
    )
    .bind(wave === "missing" ? "single" : wave, actor, nowIso, nowIso, campaign.id, limit);
  const stmts = [insert];
  if (wave === "missing") {
    // Sent emails that do not contain every current ticket (participant added or re-issued afterwards): send again.
    stmts.push(
      db
        .prepare(
          `UPDATE email_campaign_deliveries SET status = 'pending', attempts = 0, updated_at = ?
           WHERE campaign_id = ? AND registration_id IS NOT NULL AND status = 'sent'
             AND EXISTS (SELECT 1 FROM participants p JOIN registrations r ON r.id = p.registration_id
                         WHERE p.registration_id = email_campaign_deliveries.registration_id AND r.status = 'accepted'
                           AND p.status = 'accepted' AND p.qr_token IS NOT NULL
                           AND NOT EXISTS (SELECT 1 FROM email_campaign_tickets t
                                           WHERE t.delivery_id = email_campaign_deliveries.id AND t.participant_id = p.id))`,
        )
        .bind(nowIso, campaign.id),
    );
  }
  stmts.push(
    db
      .prepare(`UPDATE email_campaigns SET status = 'sending', updated_at = ? WHERE id = ? AND status IN ('approved', 'done', 'sending')`)
      .bind(nowIso, campaign.id),
  );
  const res = await db.batch(stmts);
  const queued = (res[0].meta.changes ?? 0) + (wave === "missing" ? (res[1].meta.changes ?? 0) : 0);
  await auditStatement(db, actor, "campaign.queue", campaign.id, { wave, queued }, nowIso).run();
  const paused = campaign.status === "paused" ? " Pengiriman masih dihentikan sementara: tekan Lanjutkan pengiriman untuk mengirim." : "";
  return { ok: true, queued, message: `${queued} email akan dikirim bertahap.${paused}` };
}

/** Make failed rows sendable again (attempt counter reset). */
export async function retryFailed(db: D1Database, actor: string, now = new Date()): Promise<Result> {
  const nowIso = now.toISOString();
  const res = await db.batch([
    db
      .prepare(
        `UPDATE email_campaign_deliveries SET status = 'pending', attempts = 0, updated_at = ?
         WHERE campaign_id = ? AND registration_id IS NOT NULL
           AND (status = 'failed' OR (status = 'pending' AND attempts >= ?))`,
      )
      .bind(nowIso, REMINDER_CAMPAIGN_ID, CAMPAIGN_MAX_ATTEMPTS),
    auditStatement(db, actor, "campaign.retry", REMINDER_CAMPAIGN_ID, undefined, nowIso),
  ]);
  return { ok: true, message: `${res[0].meta.changes ?? 0} email yang gagal akan dikirim ulang secara bertahap.` };
}

// ------------------------------------------------------------------------------------------------ sending

/** Checks every live send makes first: campaign approved, and THIS code renders the approved version. */
async function guard(db: D1Database, cfg: EmailConfig, campaign: CampaignRow | null) {
  if (!campaign?.approved_variant || !campaign.approved_version) return { error: "Belum ada desain yang disetujui." } as const;
  const event = await getEventById(db, campaign.event_id);
  if (!event) return { error: "Acara tidak ditemukan." } as const;
  const current = await reminderVersion(event, campaign.approved_variant, cfg.replyTo);
  if (current !== campaign.approved_version) {
    return { error: `Isi email berubah sejak disetujui (versi ${current}, disetujui ${campaign.approved_version}). Setujui ulang.` } as const;
  }
  return { event, variant: campaign.approved_variant, version: campaign.approved_version } as const;
}

/** Send one live delivery (claim first). `force` = admin resend: ignores status, lease and attempt cap. */
async function deliverOne(
  db: D1Database,
  cfg: EmailConfig,
  g: { event: EventRow; variant: ReminderVariant; version: string },
  deliveryId: string,
  opts: { force?: boolean; now?: Date } = {},
): Promise<{ ok: boolean; skipped?: boolean; error?: string; tickets?: number }> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const force = opts.force ? 1 : 0;
  const claim = await db
    .prepare(
      `UPDATE email_campaign_deliveries SET status = 'pending',
         attempts = CASE WHEN ? = 1 THEN 1 ELSE attempts + 1 END, updated_at = ?
       WHERE id = ? AND registration_id IS NOT NULL
         AND (? = 1 OR (status IN ('pending', 'failed') AND attempts < ? AND (attempts = 0 OR updated_at <= ?)))
       RETURNING registration_id, send_count`,
    )
    .bind(force, nowIso, deliveryId, force, CAMPAIGN_MAX_ATTEMPTS, new Date(now.getTime() - CAMPAIGN_LEASE_MS).toISOString())
    .first<{ registration_id: string; send_count: number }>();
  if (!claim) return { ok: true, skipped: true };

  const skip = async (reason: string) => {
    await db
      .prepare("UPDATE email_campaign_deliveries SET status = 'skipped', last_error = ?, updated_at = ? WHERE id = ?")
      .bind(reason, nowIso, deliveryId)
      .run();
    return { ok: true, skipped: true };
  };
  try {
    const reg = await db
      .prepare("SELECT id, registrant_name, email, status FROM registrations WHERE id = ?")
      .bind(claim.registration_id)
      .first<{ id: string; registrant_name: string; email: string | null; status: string }>();
    if (!reg) return await skip("Pendaftaran sudah dihapus.");
    if (reg.status !== "accepted" || !reg.email) return await skip("Pendaftaran tidak lagi diterima.");
    const { results: people } = await db
      .prepare(
        `SELECT id, full_name, age_group, qr_token FROM participants
         WHERE registration_id = ? AND status = 'accepted' AND qr_token IS NOT NULL ORDER BY position`,
      )
      .bind(reg.id)
      .all<{ id: string; full_name: string; age_group: string; qr_token: string }>();
    if (people.length === 0) return await skip("Tidak ada peserta dengan QR code.");

    const mail = await buildReminderEmail(
      cfg,
      g.event,
      g.variant,
      reg.registrant_name,
      people.map((p) => ({ name: p.full_name, ageGroup: p.age_group, code: p.qr_token })),
      { now },
    );
    const providerId = await transport(db, cfg, { ...mail, to: reg.email }, {
      registrationId: reg.id,
      kind: "campaign_reminder",
      // Same key for retries of the same send (the provider de-duplicates), a new one for every deliberate resend.
      idempotencyKey: `campaign:${deliveryId}:${claim.send_count}`,
    });
    await db.batch([
      db
        .prepare(
          `UPDATE email_campaign_deliveries SET status = 'sent', provider_id = ?, sent_at = ?, send_count = send_count + 1,
             variant = ?, version = ?, last_error = NULL, delivery_status = NULL, delivery_detail = NULL, delivery_at = NULL,
             updated_at = ? WHERE id = ?`,
        )
        .bind(providerId, nowIso, g.variant, g.version, nowIso, deliveryId),
      ...people.map((p) =>
        db
          .prepare(
            `INSERT INTO email_campaign_tickets (delivery_id, participant_id, sent_at) VALUES (?, ?, ?)
             ON CONFLICT (delivery_id, participant_id) DO UPDATE SET sent_at = excluded.sent_at`,
          )
          .bind(deliveryId, p.id, nowIso),
      ),
    ]);
    return { ok: true, tickets: people.length };
  } catch (err) {
    const message = String((err as Error)?.message ?? err).slice(0, 500);
    await db
      .prepare("UPDATE email_campaign_deliveries SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?")
      .bind(message, nowIso, deliveryId)
      .run();
    console.error(`campaign delivery ${deliveryId} failed: ${message}`);
    return { ok: false, error: message };
  }
}

const NEXT_SQL = `SELECT d.id, (SELECT COUNT(*) FROM participants p WHERE p.registration_id = d.registration_id
                    AND p.status = 'accepted' AND p.qr_token IS NOT NULL) AS tickets
  FROM email_campaign_deliveries d
  WHERE d.campaign_id = ? AND d.registration_id IS NOT NULL AND d.status IN ('pending', 'failed') AND d.attempts < ?
    AND (d.attempts = 0 OR d.updated_at <= ?)
  ORDER BY CASE d.wave WHEN 'single' THEN 0 WHEN 'pilot' THEN 1 WHEN 'member' THEN 2 ELSE 3 END, d.queued_at, d.id
  LIMIT ?`;

export async function remainingCount(db: D1Database) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM email_campaign_deliveries
       WHERE campaign_id = ? AND registration_id IS NOT NULL AND status IN ('pending', 'failed') AND attempts < ?`,
    )
    .bind(REMINDER_CAMPAIGN_ID, CAMPAIGN_MAX_ATTEMPTS)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * The admin page's "Percepat pengiriman" loop calls this once per request: send the next queued email (one family),
 * report what is left. `stop` tells the loop to end: paused, content changed since approval, or nothing sendable now.
 */
export async function sendNext(
  db: D1Database,
  cfg: EmailConfig,
  now = new Date(),
): Promise<Result & { remaining: number; sent: boolean; stop: boolean }> {
  const campaign = await getCampaign(db);
  if (campaign?.status !== "sending") {
    return { ok: false, stop: true, sent: false, remaining: await remainingCount(db), message: "Pengiriman sedang dihentikan sementara." };
  }
  const g = await guard(db, cfg, campaign);
  if ("error" in g) return { ok: false, stop: true, sent: false, remaining: await remainingCount(db), message: g.error! };
  const next = await db
    .prepare(NEXT_SQL)
    .bind(campaign.id, CAMPAIGN_MAX_ATTEMPTS, new Date(now.getTime() - CAMPAIGN_LEASE_MS).toISOString(), 1)
    .first<{ id: string }>();
  if (!next) {
    // Nothing sendable right now: queue empty, or only emails that just failed (retried later by the 5-minute job).
    const remaining = await remainingCount(db);
    return {
      ok: true,
      stop: true,
      sent: false,
      remaining,
      message: remaining ? `Selesai untuk sekarang. ${remaining} email akan dicoba lagi otomatis.` : "Semua email sudah dikirim.",
    };
  }
  const r = await deliverOne(db, cfg, g, next.id, { now });
  const remaining = await remainingCount(db);
  // A single failure does not stop the speed-up loop: the email shows under "Perlu diperiksa" and is retried later.
  if (!r.ok) return { ok: false, stop: false, sent: false, remaining, message: `Gagal: ${r.error}` };
  return { ok: true, stop: false, sent: !r.skipped, remaining, message: r.skipped ? "Dilewati (pendaftaran berubah)." : `Terkirim (${r.tickets} QR).` };
}

/**
 * Cron fallback (5-minute job, public Worker): sends what is left while the campaign is 'sending', within the QR
 * budget the outbox sweep left over (QR rendering costs CPU). The first email of a run always goes.
 */
export async function sweepCampaign(db: D1Database, cfg: EmailConfig, now: Date, qrBudget: number): Promise<{ sent: number; deferred: number }> {
  const out = { sent: 0, deferred: 0 };
  const campaign = await getCampaign(db);
  if (campaign?.status !== "sending" || qrBudget <= 0) return out;
  const g = await guard(db, cfg, campaign);
  if ("error" in g) {
    console.error("campaign sweep stopped:", g.error);
    return out;
  }
  const { results } = await db
    .prepare(NEXT_SQL)
    .bind(campaign.id, CAMPAIGN_MAX_ATTEMPTS, new Date(now.getTime() - CAMPAIGN_LEASE_MS).toISOString(), 20)
    .all<{ id: string; tickets: number }>();
  let used = 0;
  for (const row of results) {
    if (used > 0 && used + row.tickets > qrBudget) {
      out.deferred++;
      continue;
    }
    used += row.tickets;
    const r = await deliverOne(db, cfg, g, row.id, { now });
    if (r.ok && !r.skipped) out.sent++;
    if (cfg.mode === "resend") await sleep(SEND_GAP_MS);
  }
  return out;
}

/** Admin "Kirim ulang" on one registration (also before the waves, e.g. at the desk): needs an approved design. */
export async function resendForRegistration(
  db: D1Database,
  cfg: EmailConfig,
  actor: string,
  registrationId: string,
  now = new Date(),
): Promise<Result> {
  const campaign = await getCampaign(db);
  const g = await guard(db, cfg, campaign);
  if ("error" in g) return { ok: false, message: g.error! };
  const nowIso = now.toISOString();
  const row = await db
    .prepare(
      `INSERT INTO email_campaign_deliveries
         (id, campaign_id, registration_id, test_address, wave, variant, version, status, attempts, send_count, queued_by, queued_at, updated_at)
       SELECT ?, c.id, r.id, NULL, 'single', c.approved_variant, c.approved_version, 'pending', 0, 0, ?, ?, ?
       FROM registrations r JOIN email_campaigns c ON c.id = ? WHERE r.id = ? AND ${ELIGIBLE_SQL}
       ON CONFLICT (campaign_id, registration_id) WHERE registration_id IS NOT NULL DO UPDATE SET updated_at = excluded.updated_at
       RETURNING id`,
    )
    .bind(newId(), actor, nowIso, nowIso, campaign!.id, registrationId)
    .first<{ id: string }>();
  if (!row) return { ok: false, message: "Pendaftaran ini tidak menerima email pengingat (bukan pendaftaran online yang diterima dengan QR)." };
  const r = await deliverOne(db, cfg, g, row.id, { force: true, now });
  await auditStatement(db, actor, "campaign.resend", registrationId, { ok: r.ok && !r.skipped }, nowIso).run();
  if (r.skipped) return { ok: false, message: "Tidak dikirim: pendaftaran sudah berubah." };
  return r.ok ? { ok: true, message: "Email pengingat dikirim." } : { ok: false, message: `Gagal: ${r.error}` };
}

// ------------------------------------------------------------------------------------------------ overview

export interface WaveStats {
  group: "member" | "non_member";
  registrations: number;
  tickets: number;
  notQueued: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  /** Provider reports (Resend webhook) for the latest send. */
  delivered: number;
  bounced: number;
}

export async function campaignOverview(db: D1Database) {
  const campaign = await getCampaign(db);
  if (!campaign) return null;
  const { results: groups } = await db
    .prepare(
      `SELECT r.is_member AS member, COUNT(*) AS registrations,
         SUM((SELECT COUNT(*) FROM participants p WHERE p.registration_id = r.id AND p.status = 'accepted' AND p.qr_token IS NOT NULL)) AS tickets,
         SUM(d.id IS NULL) AS notQueued,
         SUM(d.status = 'pending') AS pending, SUM(d.status = 'sent') AS sent,
         SUM(d.status = 'failed') AS failed, SUM(d.status = 'skipped') AS skipped,
         SUM(d.status = 'sent' AND d.delivery_status = 'delivered') AS delivered,
         SUM(d.status = 'sent' AND d.delivery_status IN ('bounced', 'complained')) AS bounced
       FROM registrations r JOIN email_campaigns c ON c.id = ?
       LEFT JOIN email_campaign_deliveries d ON d.campaign_id = c.id AND d.registration_id = r.id
       WHERE ${ELIGIBLE_SQL}
       GROUP BY r.is_member`,
    )
    .bind(campaign.id)
    .all<{
      member: number;
      registrations: number;
      tickets: number;
      notQueued: number;
      pending: number;
      sent: number;
      failed: number;
      skipped: number;
      delivered: number;
      bounced: number;
    }>();
  const stats = (["member", "non_member"] as const).map((group): WaveStats => {
    const row = groups.find((x) => (x.member === 1) === (group === "member"));
    return {
      group,
      registrations: row?.registrations ?? 0,
      tickets: row?.tickets ?? 0,
      notQueued: row?.notQueued ?? 0,
      pending: row?.pending ?? 0,
      sent: row?.sent ?? 0,
      failed: row?.failed ?? 0,
      skipped: row?.skipped ?? 0,
      delivered: row?.delivered ?? 0,
      bounced: row?.bounced ?? 0,
    };
  });
  const { results: problems } = await db
    .prepare(
      `SELECT d.registration_id, r.registrant_name, d.status, d.attempts, d.last_error, d.updated_at,
         d.delivery_status, d.delivery_detail, d.delivery_at
       FROM email_campaign_deliveries d LEFT JOIN registrations r ON r.id = d.registration_id
       WHERE d.campaign_id = ? AND d.registration_id IS NOT NULL
         AND (d.status IN ('failed', 'skipped') OR (d.status = 'pending' AND d.attempts >= ?)
              OR (d.status = 'sent' AND d.delivery_status IN ('bounced', 'complained')))
       ORDER BY COALESCE(d.delivery_at, d.updated_at) DESC LIMIT 100`,
    )
    .bind(campaign.id, CAMPAIGN_MAX_ATTEMPTS)
    .all<{
      registration_id: string;
      registrant_name: string | null;
      status: string;
      attempts: number;
      last_error: string | null;
      updated_at: string;
      delivery_status: string | null;
      delivery_detail: string | null;
      delivery_at: string | null;
    }>();
  const { results: tests } = await db
    .prepare(
      `SELECT test_address, variant, version, status, send_count, last_error, updated_at, delivery_status, delivery_detail
       FROM email_campaign_deliveries WHERE campaign_id = ? AND test_address IS NOT NULL
       ORDER BY updated_at DESC LIMIT 60`,
    )
    .bind(campaign.id)
    .all<{
      test_address: string;
      variant: string;
      version: string;
      status: string;
      send_count: number;
      last_error: string | null;
      updated_at: string;
      delivery_status: string | null;
      delivery_detail: string | null;
    }>();
  return { campaign, stats, problems, tests, remaining: await remainingCount(db) };
}

export interface DeliveryListRow {
  registration_id: string;
  registrant_name: string;
  email: string;
  is_member: number;
  tickets: number;
  tickets_sent: number;
  status: string | null;
  delivery_status: string | null;
  delivery_detail: string | null;
  attempts: number | null;
  send_count: number | null;
  sent_at: string | null;
  last_error: string | null;
  state: ReminderState;
}

/**
 * "Daftar pengiriman": every registration that should get the reminder (online, accepted, email, >= 1 ticket) with
 * the state of its email, sorted by name. Admin only (names and emails).
 */
export async function campaignDeliveryList(db: D1Database): Promise<DeliveryListRow[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id AS registration_id, r.registrant_name, r.email, r.is_member,
         (SELECT COUNT(*) FROM participants p WHERE p.registration_id = r.id AND p.status = 'accepted' AND p.qr_token IS NOT NULL) AS tickets,
         (SELECT COUNT(*) FROM email_campaign_tickets t WHERE t.delivery_id = d.id) AS tickets_sent,
         d.status, d.delivery_status, d.delivery_detail, d.attempts, d.send_count, d.sent_at, d.last_error
       FROM registrations r JOIN email_campaigns c ON c.id = ?
       LEFT JOIN email_campaign_deliveries d ON d.campaign_id = c.id AND d.registration_id = r.id
       WHERE ${ELIGIBLE_SQL}
       ORDER BY r.registrant_name COLLATE NOCASE, r.created_at`,
    )
    .bind(REMINDER_CAMPAIGN_ID)
    .all<Omit<DeliveryListRow, "state">>();
  return results.map((row) => ({ ...row, state: reminderState(row, CAMPAIGN_MAX_ATTEMPTS) }));
}

/** Status line for one registration (registration detail page). */
export async function campaignStatusFor(db: D1Database, registrationId: string) {
  return db
    .prepare(
      `SELECT d.status, d.sent_at, d.send_count, d.attempts, d.last_error, d.variant, d.delivery_status, d.delivery_detail,
         (SELECT COUNT(*) FROM email_campaign_tickets t WHERE t.delivery_id = d.id) AS tickets_sent,
         (SELECT COUNT(*) FROM participants p WHERE p.registration_id = d.registration_id AND p.status = 'accepted' AND p.qr_token IS NOT NULL) AS tickets_now,
         c.approved_version IS NOT NULL AS approved
       FROM email_campaigns c LEFT JOIN email_campaign_deliveries d ON d.campaign_id = c.id AND d.registration_id = ?
       WHERE c.id = ?`,
    )
    .bind(registrationId, REMINDER_CAMPAIGN_ID)
    .first<{
      status: string | null;
      sent_at: string | null;
      send_count: number | null;
      attempts: number | null;
      last_error: string | null;
      variant: string | null;
      delivery_status: string | null;
      delivery_detail: string | null;
      tickets_sent: number;
      tickets_now: number;
      approved: number;
    }>();
}
