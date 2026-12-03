import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  approveCampaign,
  campaignDeliveryList,
  campaignOverview,
  campaignStatusFor,
  getCampaign,
  queueWave,
  reminderVersion,
  reminderVersions,
  resendForRegistration,
  retryFailed,
  saveTestRecipients,
  sendGuestEmails,
  sendNext,
  sendTestEmails,
  setCampaignPaused,
  sweepCampaign,
} from "../app/lib/campaigns.server";
import type { EventRow } from "../app/lib/db.server";
import { MAP_TEXT, MEDIA_TEXT, REMINDER_VARIANTS, eventReminderEmail, guestInvitationEmail } from "../app/lib/email/event-reminder";
import { reminderNeedsAttention, shortDeliveryDetail } from "../app/lib/delivery-text";
import { listNoQrForScanner, lookupByName, noQrCounts } from "../app/lib/checkin.server";
import { recordResendEvent, svixSignature, verifyWebhook } from "../app/lib/email/resend-webhook.server";
import type { Attachment } from "../app/lib/email/send.server";
import { deleteRegistration } from "../app/lib/payments.server";
import { adminTicket } from "../app/lib/admin.server";
import { qrPng } from "../app/lib/qr";
import { qrFileName, whatsappLink, whatsappQrMessage } from "../app/lib/whatsapp-share";
import { decodeQrPng, emailCfg, resetDb, startDb } from "./helpers";

// Final reminder campaign (pengingat akhir): test sends, approval, waves, sending, resend, catch-up, delete paths.

let db: D1Database;
let dispose: () => Promise<void>;
let event: EventRow;
const cfg = { ...emailCfg, publicUrl: "https://event.example.org" };
const ADMIN = "admin@test";

beforeAll(async () => {
  ({ db, dispose } = await startDb());
});
afterAll(async () => dispose?.());
beforeEach(async () => {
  await resetDb(db);
  await db
    .prepare("UPDATE events SET starts_at = ?, ends_at = ?, speaker = ?, theme = ?, location_name = ?, location_address = ?")
    .bind("2026-12-05T07:00:00.000Z", "2026-12-05T12:00:00.000Z", "dr. Contoh Pembicara, MKM.", "Tema Uji", "Masjid Uji", "Jalan Uji 1, Den Haag")
    .run();
  event = (await db.prepare("SELECT * FROM events LIMIT 1").first<EventRow>())!;
});

let seq = 0;
/** Accepted online registration with `ages` participants (each with a ticket code). */
async function addReg(member: boolean, ages: string[] = ["dewasa"], opts: { source?: "online" | "manual"; status?: string } = {}) {
  seq++;
  const id = `reg${String(seq).padStart(4, "0")}`;
  const name = `Pendaftar Nyata ${seq}`;
  await db
    .prepare(
      `INSERT INTO registrations (id, event_id, created_at, registrant_name, is_member, email, people, seats, source, status, payment_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      event.id,
      new Date(Date.UTC(2026, 10, 1, 0, seq)).toISOString(),
      name,
      member ? 1 : 0,
      opts.source === "manual" ? null : `nyata${seq}@example.com`,
      ages.length,
      ages.filter((a) => a === "dewasa" || a === "remaja").length,
      opts.source ?? "online",
      opts.status ?? "accepted",
      opts.source === "manual" ? "manual" : "free",
    )
    .run();
  for (const [i, age] of ages.entries()) {
    await db
      .prepare(
        "INSERT INTO participants (id, registration_id, position, full_name, age_group, status, qr_token) VALUES (?, ?, ?, ?, ?, 'accepted', ?)",
      )
      .bind(`${id}p${i + 1}`, id, i + 1, i === 0 ? name : `${name} anggota ${i + 1}`, age, opts.source === "manual" ? null : `TICKET${seq}X${i + 1}`.padEnd(26, "0"))
      .run();
  }
  return { id, name, email: `nyata${seq}@example.com` };
}

async function approve(variant: "a" | "b" | "c" = "a") {
  const version = await reminderVersion(event, variant, cfg.replyTo);
  const res = await approveCampaign(db, cfg, event, ADMIN, variant, version);
  expect(res.ok, res.message).toBe(true);
  return version;
}

const outbox = async () =>
  (
    await db.prepare("SELECT kind, to_address, subject, html, attachments_json FROM dev_outbox ORDER BY id").all<{
      kind: string;
      to_address: string;
      subject: string;
      html: string;
      attachments_json: string;
    }>()
  ).results;

async function drain() {
  for (let i = 0; i < 50; i++) {
    const r = await sendNext(db, cfg);
    if (r.stop || r.remaining === 0) return r;
  }
  throw new Error("queue did not drain");
}

describe("designs and versions", () => {
  it("renders all three designs with every section, the wristband rule and no fixed-width overflow", () => {
    for (const variant of REMINDER_VARIANTS) {
      const { html, subject, text } = eventReminderEmail({
        variant,
        event,
        registrantName: "Ahmad Contoh",
        participants: [
          { name: "Ahmad Contoh", ageGroup: "dewasa", cid: "qr1" },
          { name: "Nadia Contoh", ageGroup: "anak", cid: "qr2" },
          { name: "Rafi Contoh", ageGroup: "balita", cid: "qr3" },
        ],
        calendar: { google: "https://calendar.google.com/x", outlook: "https://outlook.live.com/x" },
        contact: "event@ppmedenhaag.nl",
        images: { poster: "https://x/poster.jpg", map: "https://x/map.jpg", mapFull: "https://x/map.jpg" },
      });
      expect(subject).toBe("Pengingat: Kajian bersama dr. Contoh Pembicara – Sabtu, 5 Desember 2026 (Informasi Penting & Kode QR)");
      expect(html).toContain("cid:qr1");
      expect(html).toContain("cid:qr3");
      expect(html).toContain("Gelang oranye"); // anak
      expect(html).toContain("Gelang biru"); // dewasa
      expect(html).toContain("tram 16 arah Wateringen");
      expect(html).toContain("Shalat Dzuhur berjamaah");
      expect(html).toContain("event@ppmedenhaag.nl");
      // Documentation / live stream notice (same promise as the registration form), in every design and the text part.
      if (MEDIA_TEXT) {
        expect(html).toContain("disiarkan langsung");
        expect(html).toContain("event@ppmedenhaag.nl");
        expect(text).toContain("disiarkan langsung");
      }
      // The map section follows the switch in event-reminder-content.ts (commented-out `map` = no map anywhere).
      if (MAP_TEXT) expect(html).toContain("https://x/map.jpg");
      else {
        expect(html).not.toContain("https://x/map.jpg");
        expect(html).not.toContain("Peta Alur");
      }
      expect(html).toContain("08.00");
      expect(html).toContain("13.00");
      expect(html.length).toBeLessThan(102_000); // Gmail clips bigger HTML
      expect(text).toContain("Nadia Contoh (Anak, gelang oranye)");
      expect(text).toContain("Rafi Contoh (Balita)");
    }
  });

  it("gives each design its own version and changes it when the event changes", async () => {
    const v = await reminderVersions(event, cfg.replyTo);
    expect(new Set(Object.values(v)).size).toBe(3);
    expect(await reminderVersion(event, "a", cfg.replyTo)).toBe(v.a); // deterministic
    expect(await reminderVersion({ ...event, ends_at: "2026-12-05T13:00:00.000Z" }, "a", cfg.replyTo)).not.toBe(v.a);
  });
});

describe("test sends", () => {
  it("sends every chosen design to every tester with sample data only", async () => {
    const real = await addReg(true, ["dewasa", "anak"]);
    expect((await saveTestRecipients(db, ADMIN, "a@example.org\nB@example.org, bad")).ok).toBe(false);
    expect((await saveTestRecipients(db, ADMIN, "a@example.org\nB@example.org")).ok).toBe(true);
    const res = await sendTestEmails(db, cfg, event, ADMIN, ["a", "b", "c"]);
    expect(res).toMatchObject({ ok: true, sent: 6, failed: 0 });
    const mails = await outbox();
    expect(mails).toHaveLength(6);
    expect(mails.map((m) => m.to_address).sort()).toEqual(["a@example.org", "a@example.org", "a@example.org", "b@example.org", "b@example.org", "b@example.org"]);
    for (const m of mails) {
      expect(m.subject).toMatch(/^\[TES [ABC] v·[0-9a-f]{6}\] Pengingat:/);
      expect(m.html).toContain("Ahmad Contoh");
      expect(m.html).not.toContain(real.name);
      expect(m.attachments_json).not.toContain("TICKET");
    }
    // Re-sending the same version to the same tester reuses the row (no duplicates in the list).
    await sendTestEmails(db, cfg, event, ADMIN, ["a"]);
    const rows = await db.prepare("SELECT COUNT(*) AS n FROM email_campaign_deliveries WHERE test_address IS NOT NULL").first<{ n: number }>();
    expect(rows!.n).toBe(6);
  });
});

describe("approval and waves", () => {
  it("refuses to queue before approval and refuses a stale version", async () => {
    await addReg(true);
    expect((await queueWave(db, ADMIN, "member")).ok).toBe(false);
    expect((await approveCampaign(db, cfg, event, ADMIN, "a", "000000")).ok).toBe(false);
    await approve("b");
    expect((await getCampaign(db))!).toMatchObject({ status: "approved", approved_variant: "b" });
  });

  it("queues members and non-members separately, the pilot first, never twice, and skips invited guests", async () => {
    for (let i = 0; i < 7; i++) await addReg(true);
    for (let i = 0; i < 3; i++) await addReg(false);
    await addReg(false, ["dewasa"], { source: "manual" });
    await addReg(true, ["dewasa"], { status: "pending_membership" });
    await approve();
    expect(await queueWave(db, ADMIN, "pilot")).toMatchObject({ ok: true, queued: 5 });
    expect(await queueWave(db, ADMIN, "member")).toMatchObject({ ok: true, queued: 2 });
    expect(await queueWave(db, ADMIN, "member")).toMatchObject({ ok: true, queued: 0 });
    expect((await getCampaign(db))!.status).toBe("sending");
    const before = await campaignOverview(db);
    expect(before!.stats.find((s) => s.group === "non_member")).toMatchObject({ registrations: 3, notQueued: 3 });
    expect(await queueWave(db, ADMIN, "non_member")).toMatchObject({ ok: true, queued: 3 });
  });
});

describe("sending", () => {
  it("sends one family per call with every QR code and the .ics, records the tickets", async () => {
    const fam = await addReg(true, ["dewasa", "remaja", "anak", "balita"]);
    await approve("c");
    await queueWave(db, ADMIN, "member");
    const r = await sendNext(db, cfg);
    expect(r).toMatchObject({ ok: true, sent: true, remaining: 0 });
    const [mail] = await outbox();
    expect(mail.to_address).toBe(fam.email);
    expect(mail.subject.startsWith("Pengingat:")).toBe(true);
    expect(mail.html).toContain(fam.name);
    // Participants never see the test banner, the [TES] subject prefix or the sample family.
    expect(mail.subject).not.toContain("TES");
    expect(mail.html).not.toContain("TES &middot;");
    expect(mail.html).not.toContain("data rekaan");
    expect(mail.html).not.toContain("desain favorit");
    expect(mail.html).not.toContain("Ahmad Contoh");
    const atts = JSON.parse(mail.attachments_json) as Attachment[];
    expect(atts.filter((a) => a.contentType === "image/png")).toHaveLength(4);
    const ics = atts.find((a) => a.filename.endsWith(".ics"))!;
    expect(Buffer.from(ics.contentBase64, "base64").toString()).toContain("SEQUENCE:1");
    const status = await campaignStatusFor(db, fam.id);
    expect(status).toMatchObject({ status: "sent", tickets_sent: 4, tickets_now: 4, send_count: 1, variant: "c" });
  });

  it("never sends the same email twice when two senders race", async () => {
    await addReg(true);
    await approve();
    await queueWave(db, ADMIN, "member");
    await Promise.all([sendNext(db, cfg), sendNext(db, cfg), sendNext(db, cfg)]);
    expect(await outbox()).toHaveLength(1);
  });

  it("stops when paused and when the content changed after approval", async () => {
    await addReg(true);
    await addReg(true);
    await approve();
    await queueWave(db, ADMIN, "member");
    await setCampaignPaused(db, ADMIN, true);
    expect(await sendNext(db, cfg)).toMatchObject({ ok: false, sent: false, remaining: 2 });
    await setCampaignPaused(db, ADMIN, false);
    await db.prepare("UPDATE events SET ends_at = ?").bind("2026-12-05T13:00:00.000Z").run();
    const r = await sendNext(db, cfg);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("Setujui ulang");
    expect(await outbox()).toHaveLength(0);
  });

  it("speed-up loop: one failure does not stop it, it stops when nothing is sendable right now", async () => {
    await addReg(true);
    await addReg(true);
    await approve();
    await queueWave(db, ADMIN, "member");
    const broken = { ...cfg, mode: "resend" as const, resendApiKey: undefined }; // every send fails
    expect(await sendNext(db, broken)).toMatchObject({ ok: false, stop: false, remaining: 2 });
    expect(await sendNext(db, cfg)).toMatchObject({ ok: true, stop: false, sent: true, remaining: 1 });
    const r = await sendNext(db, cfg); // only the failed one is left, still within its 60 s lease
    expect(r).toMatchObject({ ok: true, stop: true, sent: false, remaining: 1 });
    expect(r.message).toContain("dicoba lagi otomatis");
  });

  it("shows a send that died 5 times as a problem and lets 'retry' send it again", async () => {
    const reg = await addReg(true);
    await approve();
    await queueWave(db, ADMIN, "member");
    // Worker killed after the claim, five times: the row stays 'pending' with the attempts used up.
    await db.prepare("UPDATE email_campaign_deliveries SET attempts = 5 WHERE registration_id = ?").bind(reg.id).run();
    expect((await sendNext(db, cfg)).remaining).toBe(0);
    expect((await campaignOverview(db))!.problems).toHaveLength(1);
    await retryFailed(db, ADMIN);
    await drain();
    expect((await campaignStatusFor(db, reg.id))!.status).toBe("sent");
  });

  it("skips a registration that is no longer accepted", async () => {
    const reg = await addReg(false);
    await approve();
    await queueWave(db, ADMIN, "non_member");
    await db.prepare("UPDATE registrations SET status = 'expired' WHERE id = ?").bind(reg.id).run();
    expect(await sendNext(db, cfg)).toMatchObject({ ok: true, sent: false });
    expect((await campaignStatusFor(db, reg.id))!.status).toBe("skipped");
    expect(await outbox()).toHaveLength(0);
  });

  it("cron sweep sends within the QR budget (first email always goes)", async () => {
    await addReg(true, ["dewasa", "dewasa", "dewasa"]);
    await addReg(true, ["dewasa", "dewasa", "dewasa"]);
    await approve();
    await queueWave(db, ADMIN, "member");
    expect(await sweepCampaign(db, cfg, new Date(), 4)).toEqual({ sent: 1, deferred: 1 });
    expect(await sweepCampaign(db, cfg, new Date(), 4)).toEqual({ sent: 1, deferred: 0 });
  });
});

describe("Resend webhook (bounces)", () => {
  const SECRET = "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
  const headersFor = async (body: string, ts = Math.floor(Date.now() / 1000), secret = SECRET) =>
    new Headers({
      "svix-id": "msg_test",
      "svix-timestamp": String(ts),
      "svix-signature": `v1,${await svixSignature(secret, "msg_test", String(ts), body)}`,
    });

  it("shortens Resend's bounce text to type, subtype and the first sentence", () => {
    const full =
      "Permanent · General · The recipient's email provider sent a hard bounce message, but didn't specify the reason for the hard bounce. We recommend removing the recipient's email address from your mailing list. Sending messages to addresses that produce hard bounces can have a negative impact on your reputation.";
    expect(shortDeliveryDetail(full)).toBe(
      "Permanent · General · The recipient's email provider sent a hard bounce message, but didn't specify the reason for the hard bounce.",
    );
    expect(shortDeliveryDetail("mailbox does not exist")).toBe("mailbox does not exist");
    expect(shortDeliveryDetail(null)).toBe("");
    expect(shortDeliveryDetail("x ".repeat(200), 20).endsWith("…")).toBe(true);
  });

  it("accepts only a correctly signed, fresh call", async () => {
    const body = JSON.stringify({ type: "email.bounced", data: { email_id: "x" } });
    expect(await verifyWebhook(SECRET, await headersFor(body), body)).toBe(true);
    expect(await verifyWebhook(SECRET, await headersFor(body), body + " ")).toBe(false); // body changed
    expect(await verifyWebhook(SECRET, await headersFor(body, Math.floor(Date.now() / 1000) - 600), body)).toBe(false); // too old
    const other = "whsec_" + Buffer.from("another-secret-another-secret!!").toString("base64");
    expect(await verifyWebhook(SECRET, await headersFor(body, undefined, other), body)).toBe(false);
    expect(await verifyWebhook(SECRET, new Headers(), body)).toBe(false);
  });

  it("marks the email, keeps a bounce over a later 'delivered', lists it, and resets on a resend", async () => {
    const reg = await addReg(true);
    await approve();
    await queueWave(db, ADMIN, "member");
    await drain();
    const providerId = async () =>
      (await db.prepare("SELECT provider_id FROM email_campaign_deliveries WHERE registration_id = ?").bind(reg.id).first<{ provider_id: string }>())!
        .provider_id;
    const id = await providerId();

    expect(await recordResendEvent(db, { type: "email.delivered", data: { email_id: id } })).toMatchObject({ matched: 1 });
    expect((await campaignOverview(db))!.stats.find((s) => s.group === "member")).toMatchObject({ delivered: 1, bounced: 0 });

    await recordResendEvent(db, { type: "email.bounced", data: { email_id: id, bounce: { type: "Permanent", subType: "General", message: "mailbox does not exist" } } });
    await recordResendEvent(db, { type: "email.delivered", data: { email_id: id } }); // late, weaker: ignored
    const st = await campaignStatusFor(db, reg.id);
    expect(st).toMatchObject({ delivery_status: "bounced" });
    expect(st!.delivery_detail).toContain("mailbox does not exist");
    const ov = await campaignOverview(db);
    expect(ov!.stats.find((s) => s.group === "member")).toMatchObject({ bounced: 1 });
    expect(ov!.problems.map((p) => p.registration_id)).toEqual([reg.id]);

    // Unknown ids and unrelated events change nothing.
    expect(await recordResendEvent(db, { type: "email.bounced", data: { email_id: "unknown" } })).toMatchObject({ matched: 0 });
    expect(await recordResendEvent(db, { type: "email.opened", data: { email_id: id } })).toMatchObject({ matched: 0 });

    // A resend (e.g. after correcting the address) starts clean; events for the old message no longer match.
    expect((await resendForRegistration(db, cfg, ADMIN, reg.id)).ok).toBe(true);
    expect((await campaignStatusFor(db, reg.id))!.delivery_status).toBeNull();
    expect(await recordResendEvent(db, { type: "email.bounced", data: { email_id: id } })).toMatchObject({ matched: 0 });
  });
});

describe("invited-guest email (tamu undangan)", () => {
  it("is generic: no name, no QR code, asks for name + organisation, QR rule replaced", () => {
    const { subject, html, text } = guestInvitationEmail({
      event,
      calendar: { google: "https://calendar.google.com/x", outlook: "https://outlook.live.com/x" },
      contact: "event@ppmedenhaag.nl",
      images: { poster: "https://x/poster.jpg", map: null, mapFull: null },
    });
    expect(subject).toBe("Informasi Tamu Undangan: Kajian bersama dr. Contoh Pembicara – Sabtu, 5 Desember 2026");
    expect(html).toContain("Yth. Bapak/Ibu tamu undangan,");
    expect(html).toContain("Untuk perwakilan organisasi");
    expect(html).toContain("Tamu undangan tidak memerlukan kode QR.");
    expect(html).toContain("Sebutkan nama lengkap dan nama organisasi");
    expect(html).toContain("disiarkan langsung");
    expect(html).toContain("tram 16 arah Wateringen");
    expect(html).toContain("Gelang akses");
    expect(html).not.toContain("cid:qr");
    expect(html).not.toContain("Siapkan kode QR");
    expect(html).not.toContain("Kode QR Peserta");
    expect(html).not.toContain("Ahmad Contoh");
    expect(html).not.toContain("TES &middot;");
    expect(html.length).toBeLessThan(102_000);
    expect(text).toContain("Tamu undangan tidak memerlukan kode QR.");
    expect(text).not.toContain("Siapkan kode QR");
    // Capacity almost full: changing names / fewer guests yes, more guests no (HTML and plain text).
    expect(html).toContain("<strong>penambahan jumlah tamu</strong>");
    expect(text).toContain("penggantian nama atau pengurangan jumlah tamu masih dapat kami bantu");
  });

  it("sends the same generic email to the given panitia, tracks nothing per address, calendar line for guests", async () => {
    await addReg(true);
    const bad = await sendGuestEmails(db, cfg, event, ADMIN, "a@example.org\nnot-an-address");
    expect(bad.ok).toBe(false);
    const res = await sendGuestEmails(db, cfg, event, ADMIN, "a@example.org, b@example.org");
    expect(res).toMatchObject({ ok: true });
    const mails = await outbox();
    expect(mails.map((m) => m.kind)).toEqual(["guest_invitation", "guest_invitation"]);
    expect(mails[0].subject.startsWith("Informasi Tamu Undangan:")).toBe(true);
    const atts = JSON.parse(mails[0].attachments_json) as Attachment[];
    expect(atts.filter((a) => a.contentType === "image/png" && a.contentId?.startsWith("qr"))).toHaveLength(0);
    const ics = Buffer.from(atts.find((a) => a.filename.endsWith(".ics"))!.contentBase64, "base64").toString().replace(/\r\n /g, "");
    expect(ics).toContain("Tamu undangan: sebutkan nama lengkap");
    expect(ics).not.toContain("Tunjukkan QR Code");
    const rows = await db.prepare("SELECT COUNT(*) AS n FROM email_campaign_deliveries").first<{ n: number }>();
    expect(rows!.n).toBe(0);
    const audit = await db.prepare("SELECT detail FROM audit_log WHERE action = 'campaign.guest_send'").first<{ detail: string }>();
    expect(JSON.parse(audit!.detail)).toMatchObject({ sent: 2, failed: 0 });
    expect(audit!.detail).not.toContain("@");
  });

  it("leaves the registrants' calendar line unchanged", async () => {
    await addReg(true);
    await approve();
    await queueWave(db, ADMIN, "member");
    await sendNext(db, cfg);
    const [mail] = await outbox();
    const atts = JSON.parse(mail.attachments_json) as Attachment[];
    const ics = Buffer.from(atts.find((a) => a.filename.endsWith(".ics"))!.contentBase64, "base64").toString().replace(/\r\n /g, "");
    expect(ics).toContain("Tunjukkan QR Code");
  });
});

describe("delivery list (Daftar pengiriman)", () => {
  it("lists every eligible registration once with its state, and leaves invited guests out", async () => {
    const sent = await addReg(true, ["dewasa", "anak"]);
    const bounced = await addReg(true);
    const waiting = await addReg(true);
    const notQueued = await addReg(false);
    await addReg(false, ["dewasa"], { source: "manual" }); // invited guest: never in the list
    await approve();
    // Send to two specific registrations, then queue the rest of the members (only `waiting` is left to queue).
    expect((await resendForRegistration(db, cfg, ADMIN, sent.id)).ok).toBe(true);
    expect((await resendForRegistration(db, cfg, ADMIN, bounced.id)).ok).toBe(true);
    await setCampaignPaused(db, ADMIN, true); // queued but not sent
    await queueWave(db, ADMIN, "member");
    const id = (await db.prepare("SELECT provider_id FROM email_campaign_deliveries WHERE registration_id = ?").bind(bounced.id).first<{ provider_id: string }>())!
      .provider_id;
    await recordResendEvent(db, { type: "email.bounced", data: { email_id: id } });

    const list = await campaignDeliveryList(db);
    expect(list).toHaveLength(4);
    const state = Object.fromEntries(list.map((r) => [r.registration_id, r.state]));
    expect(state).toEqual({ [sent.id]: "terkirim", [bounced.id]: "bounce", [waiting.id]: "menunggu", [notQueued.id]: "belum" });
    expect(list.find((r) => r.registration_id === sent.id)).toMatchObject({ tickets: 2, tickets_sent: 2, email: sent.email });
  });
});

describe("resend, catch-up and delete", () => {
  it("resends one registration on request and catches up a participant added later", async () => {
    const reg = await addReg(true, ["dewasa"]);
    await approve();
    expect((await resendForRegistration(db, cfg, ADMIN, reg.id)).ok).toBe(true); // before any wave
    expect((await resendForRegistration(db, cfg, ADMIN, reg.id)).ok).toBe(true);
    for (const m of await outbox()) {
      expect(m.subject).not.toContain("TES");
      expect(m.html).not.toContain("data rekaan");
    }
    expect((await campaignStatusFor(db, reg.id))!.send_count).toBe(2);

    await db
      .prepare("INSERT INTO participants (id, registration_id, position, full_name, age_group, status, qr_token) VALUES (?, ?, 2, 'Baru', 'anak', 'accepted', ?)")
      .bind(`${reg.id}p9`, reg.id, "TICKETNEW".padEnd(26, "0"))
      .run();
    expect((await campaignStatusFor(db, reg.id))!).toMatchObject({ tickets_sent: 1, tickets_now: 2 });
    expect(await queueWave(db, ADMIN, "missing")).toMatchObject({ ok: true, queued: 1 });
    await drain();
    expect((await campaignStatusFor(db, reg.id))!).toMatchObject({ tickets_sent: 2, tickets_now: 2, send_count: 3 });
  });

  it("does not offer the reminder to an invited guest", async () => {
    const guest = await addReg(false, ["dewasa"], { source: "manual" });
    await approve();
    expect((await resendForRegistration(db, cfg, ADMIN, guest.id)).ok).toBe(false);
  });

  it("deleting a registration removes its campaign rows", async () => {
    const reg = await addReg(true, ["dewasa", "anak"]);
    await approve();
    await queueWave(db, ADMIN, "member");
    await drain();
    expect((await deleteRegistration(db, reg.id, ADMIN)).ok).toBe(true);
    const left = await db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM email_campaign_deliveries WHERE registration_id = ?) AS d, (SELECT COUNT(*) FROM email_campaign_tickets) AS t",
      )
      .bind(reg.id)
      .first<{ d: number; t: number }>();
    expect(left).toEqual({ d: 0, t: 0 });
  });
});

describe("QR untuk WhatsApp (admin registration page)", () => {
  it("serves a ticket only for a valid ticket of that registration", async () => {
    const reg = await addReg(false, ["dewasa", "anak"]);
    const other = await addReg(false, ["dewasa"]);
    const guest = await addReg(false, ["dewasa"], { source: "manual" });
    const rejected = await addReg(true, ["dewasa"], { status: "rejected_membership" });

    const t = await adminTicket(db, reg.id, `${reg.id}p2`);
    expect(t).toMatchObject({ position: 2, qr_token: expect.stringMatching(/^TICKET\d+X2/) });
    expect(decodeQrPng(await qrPng(t!.qr_token, { scale: 10 }))).toBe(t!.qr_token);

    expect(await adminTicket(db, other.id, `${reg.id}p1`)).toBeNull(); // participant of another registration
    expect(await adminTicket(db, guest.id, `${guest.id}p1`)).toBeNull(); // invited guest: no ticket
    expect(await adminTicket(db, rejected.id, `${rejected.id}p1`)).toBeNull();
    await db.prepare("UPDATE participants SET qr_token = NULL WHERE id = ?").bind(`${reg.id}p1`).run();
    expect(await adminTicket(db, reg.id, `${reg.id}p1`)).toBeNull();
  });

  it("builds the chat link and the message", () => {
    expect(whatsappLink("+31 6 1234 5678")).toBe("https://wa.me/31612345678");
    expect(whatsappLink("0031612345678")).toBe("https://wa.me/31612345678");
    expect(whatsappLink("0612345678")).toBe("https://wa.me/31612345678");
    expect(whatsappLink("+62 812 3456 7890", "a b")).toBe("https://wa.me/6281234567890?text=a%20b");
    expect(whatsappLink("0812345678901")).toBeNull(); // no country code, not a Dutch mobile
    expect(whatsappLink(null)).toBeNull();

    const message = whatsappQrMessage({
      registrantName: "Pendaftar Uji",
      event: {
        title: "Kajian Uji",
        speaker: "dr. Contoh Pembicara, MKM.",
        dateLong: "Sabtu, 5 Desember 2026",
        opens: "08.00",
        programmeStart: "09.00",
        place: "Masjid Uji, Jalan Uji 1",
      },
      tickets: [
        { position: 1, full_name: "Pendaftar Uji", age_group: "dewasa" },
        { position: 2, full_name: "Anak Uji", age_group: "anak" },
        { position: 3, full_name: "Bayi Uji", age_group: "balita" },
      ],
      contact: "event@example.org",
      emailProblem: true,
    });
    expect(message).toContain("*Kajian bersama dr. Contoh Pembicara*");
    expect(message).toContain("Email kami tidak dapat terkirim");
    expect(message).toContain("1. Pendaftar Uji (Dewasa), gelang biru");
    expect(message).toContain("2. Anak Uji (Anak), gelang oranye");
    expect(message).toContain("3. Bayi Uji (Balita)\n");
    expect(message).toContain("*Kode QR (3 gambar, 1 per peserta):*");
    expect(message).not.toContain("TICKET");

    expect(qrFileName({ position: 2, full_name: "Siti 'Ã'ishah Rahmán" })).toBe("QR-2-Siti-A-ishah-Rahman.png");
  });
});

describe("email issues: report, WhatsApp panel and scanner name list", () => {
  const NOW = new Date("2026-12-04T12:00:00.000Z");
  const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
  async function delivery(regId: string, d: { status: string; delivery_status?: string | null; sent_at?: string | null; attempts?: number }) {
    await db
      .prepare(
        `INSERT INTO email_campaign_deliveries (id, campaign_id, registration_id, wave, variant, version, status, attempts, send_count, sent_at, delivery_status, queued_by, queued_at, updated_at)
         VALUES (?, 'pengingat-akhir-2026', ?, 'member', 'a', 'v1', ?, ?, 1, ?, ?, 'admin@test', ?, ?)`,
      )
      .bind(`del-${regId}`, regId, d.status, d.attempts ?? 1, d.sent_at ?? null, d.delivery_status ?? null, ago(300), ago(300))
      .run();
  }
  async function scannerId(email = "petugas@example.org") {
    const row = await db
      .prepare("INSERT INTO scanners (email, name, role, added_by, added_at) VALUES (?, 'Petugas', 'scanner', 'test', ?) RETURNING id")
      .bind(email, NOW.toISOString())
      .first<{ id: number }>();
    return { id: row!.id, email, name: "Petugas", role: "scanner" as const, participantId: null, deviceLabel: "test" };
  }

  it("lists only registrants whose email did not (verifiably) arrive, and checks them in like a scanned ticket", async () => {
    const delivered = await addReg(true);
    const bounced = await addReg(true, ["dewasa", "anak"]);
    const delayed = await addReg(false);
    const silentOld = await addReg(false);
    const silentNew = await addReg(false);
    const failed = await addReg(true);
    await delivery(delivered.id, { status: "sent", delivery_status: "delivered", sent_at: ago(200) });
    await delivery(bounced.id, { status: "sent", delivery_status: "bounced", sent_at: ago(200) });
    await delivery(delayed.id, { status: "sent", delivery_status: "delayed", sent_at: ago(200) });
    await delivery(silentOld.id, { status: "sent", sent_at: ago(120) }); // no report after 2 h
    await delivery(silentNew.id, { status: "sent", sent_at: ago(10) }); // too early to tell
    await delivery(failed.id, { status: "failed", attempts: 5 });

    const groups = await listNoQrForScanner(db, event.id, NOW);
    expect(groups.map((g) => g.org).sort()).toEqual([bounced.name, delayed.name, failed.name, silentOld.name].sort());
    expect(groups.every((g) => g.kind === "no_qr")).toBe(true);
    expect(await noQrCounts(db, event.id, NOW)).toEqual({ expected: 5, inside: 0 }); // home-screen button of the scanner app
    expect(groups.find((g) => g.org === bounced.name)!.members.map((m) => m.name)).toEqual([bounced.name, `${bounced.name} anggota 2`]);
    // No email, phone or ticket code in the scanner payload.
    const json = JSON.stringify(groups);
    expect(json).not.toContain("@");
    expect(json).not.toContain("TICKET");

    // Same rule in the page code (report / WhatsApp panel).
    const rows = await campaignDeliveryList(db);
    const flagged = rows.filter((r) => reminderNeedsAttention(r.state, r.sent_at, NOW)).map((r) => r.registration_id);
    expect(flagged.sort()).toEqual([bounced.id, delayed.id, failed.id, silentOld.id].sort());

    // Tapping a listed name = the normal ticket verdict; a registrant who is not listed is unknown by name.
    await db.prepare("UPDATE events SET checkin_enabled = 1, checkin_opens_at = NULL, checkin_closes_at = NULL").run();
    const ev = (await db.prepare("SELECT * FROM events LIMIT 1").first<EventRow>())!;
    const door = new Date(Date.parse(ev.starts_at) - 30 * 60_000);
    const s = await scannerId();
    // Real ticket format (Crockford base32) so the ticket rules accept the code.
    for (const [i, code] of ["0123456789ABCDEFGHJKMNPQRS", "1123456789ABCDEFGHJKMNPQRS"].entries()) {
      await db.prepare("UPDATE participants SET qr_token = ? WHERE id = ?").bind(code, `${bounced.id}p${i + 1}`).run();
    }
    expect(await lookupByName(db, ev, s, `${bounced.id}p2`, door)).toMatchObject({ verdict: "green", total: 2 });
    expect(await lookupByName(db, ev, s, `${delivered.id}p1`, door)).toMatchObject({ verdict: "red", reason: "unknown_code" });
    // Own registration is refused like a scanned ticket.
    const own = await scannerId(bounced.email);
    expect(await lookupByName(db, ev, own, `${bounced.id}p1`, door)).toMatchObject({ verdict: "red", reason: "own_ticket" });

    // A resend that gets delivered takes the registration off the list.
    await db.prepare("UPDATE email_campaign_deliveries SET delivery_status = 'delivered' WHERE registration_id = ?").bind(bounced.id).run();
    expect((await listNoQrForScanner(db, event.id, NOW)).map((g) => g.org)).not.toContain(bounced.name);
  });
});
