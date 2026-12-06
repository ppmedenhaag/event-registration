// Post-event feedback (umpan balik): storage, admin switch, results. Migration 0026.
//
// ANONYMOUS BY DESIGN (user decision 6 Dec 2026). A response row holds ONLY: a random id, the event, the calendar day it
// was sent (Europe/Amsterdam, no time), the rating and the two optional texts. The public route sends no IP to Turnstile,
// logs nothing about the answers and links nothing to a registration. The table is WITHOUT ROWID, so not even the order of
// arrival is kept, and every list here is ordered by day + random id. tests/feedback.test.ts guards the column list.

import { audit, auditStatement, getEventById, type EventRow } from "./db.server";
import { deliverEmail, MAX_EMAIL_ATTEMPTS, sendDirectEmail, type EmailConfig } from "./email/send.server";
import { feedbackInviteEmail } from "./email/feedback-invite";
import { feedbackPath, INVITES_NOW } from "./feedback";

export { INVITES_NOW };
import { localDateKey } from "./format";
import { FEEDBACK_RATINGS, type FeedbackInput } from "./feedback";
import { newId } from "./ids";

/** Hard cap per event, so a bot that gets past Turnstile cannot fill the database. */
export const MAX_FEEDBACK_PER_EVENT = 5000;

/** The only columns a response may ever have (tests/feedback.test.ts compares the live table with this list). */
export const FEEDBACK_COLUMNS = ["id", "event_id", "submitted_on", "rating", "organizer_note", "speaker_note"] as const;

export type SubmitFeedbackResult = { ok: true } | { ok: false; reason: "closed" | "full" };

/** One conditional INSERT: refused when the admin switch is off or the cap is reached (no read-then-write). */
export async function submitFeedback(
  db: D1Database,
  eventId: number,
  input: FeedbackInput,
  now = new Date(),
): Promise<SubmitFeedbackResult> {
  const res = await db
    .prepare(
      `INSERT INTO feedback_responses (id, event_id, submitted_on, rating, organizer_note, speaker_note)
       SELECT ?, ?, ?, ?, ?, ?
        WHERE (SELECT feedback_open FROM events WHERE id = ?) = 1
          AND (SELECT COUNT(*) FROM feedback_responses WHERE event_id = ?) < ?`,
    )
    .bind(
      newId(),
      eventId,
      localDateKey(now),
      input.rating,
      input.organizerNote,
      input.speakerNote,
      eventId,
      eventId,
      MAX_FEEDBACK_PER_EVENT,
    )
    .run();
  if (res.meta.changes === 1) return { ok: true };
  const event = await getEventById(db, eventId);
  return { ok: false, reason: event?.feedback_open === 1 ? "full" : "closed" };
}

export type FeedbackNoteField = "organizer" | "speaker";

export interface FeedbackNote {
  id: string;
  day: string;
  rating: number;
  text: string;
}

export interface FeedbackSummary {
  total: number;
  /** Average rating with one decimal; null without responses. */
  average: number | null;
  /** Number of responses per rating, index 0 = rating 1. */
  counts: number[];
  organizerNotes: FeedbackNote[];
  speakerNotes: FeedbackNote[];
}

export async function feedbackSummary(db: D1Database, eventId: number): Promise<FeedbackSummary> {
  const [ratings, notes] = await db.batch([
    db
      .prepare("SELECT rating, COUNT(*) AS n FROM feedback_responses WHERE event_id = ? GROUP BY rating")
      .bind(eventId),
    db
      .prepare(
        `SELECT id, submitted_on, rating, organizer_note, speaker_note FROM feedback_responses
          WHERE event_id = ? AND (organizer_note IS NOT NULL OR speaker_note IS NOT NULL)
          ORDER BY submitted_on DESC, id`,
      )
      .bind(eventId),
  ]);
  const counts = FEEDBACK_RATINGS.map(() => 0);
  for (const row of ratings.results as { rating: number; n: number }[]) counts[row.rating - 1] = row.n;
  const total = counts.reduce((a, b) => a + b, 0);
  const sum = counts.reduce((a, n, i) => a + n * (i + 1), 0);
  const rows = notes.results as {
    id: string;
    submitted_on: string;
    rating: number;
    organizer_note: string | null;
    speaker_note: string | null;
  }[];
  const pick = (field: "organizer_note" | "speaker_note") =>
    rows
      .filter((r) => r[field] !== null)
      .map((r) => ({ id: r.id, day: r.submitted_on, rating: r.rating, text: r[field] as string }));
  return {
    total,
    average: total ? Math.round((sum / total) * 10) / 10 : null,
    counts,
    organizerNotes: pick("organizer_note"),
    speakerNotes: pick("speaker_note"),
  };
}

/** CSV rows (Indonesian headers), same order as the results page. */
export async function feedbackExportRows(db: D1Database, eventId: number) {
  const { results } = await db
    .prepare(
      `SELECT submitted_on, rating, organizer_note, speaker_note FROM feedback_responses
        WHERE event_id = ? ORDER BY submitted_on, id`,
    )
    .bind(eventId)
    .all<{ submitted_on: string; rating: number; organizer_note: string | null; speaker_note: string | null }>();
  return results.map((r) => ({
    Tanggal: r.submitted_on,
    Penilaian: r.rating,
    "Masukan untuk panitia": r.organizer_note ?? "",
    "Pesan untuk pemateri": r.speaker_note ?? "",
  }));
}

/**
 * Admin: remove ONE text of a response (e.g. someone wrote a name in it); the rating stays. The audit row names the
 * response id and the field, never the text.
 */
export async function clearFeedbackNote(
  db: D1Database,
  actor: string,
  eventId: number,
  id: string,
  field: FeedbackNoteField,
  now = new Date(),
): Promise<{ ok: boolean; message: string }> {
  if (field !== "organizer" && field !== "speaker") return { ok: false, message: "Kolom tidak dikenal." };
  const column = field === "organizer" ? "organizer_note" : "speaker_note";
  const res = await db
    .prepare(`UPDATE feedback_responses SET ${column} = NULL WHERE id = ? AND event_id = ? AND ${column} IS NOT NULL`)
    .bind(id, eventId)
    .run();
  if (res.meta.changes !== 1) return { ok: false, message: "Pesan ini sudah dihapus atau tidak ditemukan." };
  await auditStatement(db, actor, "feedback.note_delete", null, { id, field }, now.toISOString()).run();
  return { ok: true, message: "Pesan dihapus. Penilaiannya tetap dihitung." };
}

/** Admin switch: does the public feedback page accept answers? Audited `event.feedback`. */
export async function updateFeedbackOpen(
  db: D1Database,
  actor: string,
  eventId: number,
  open: boolean,
  now = new Date(),
): Promise<{ ok: boolean; message: string }> {
  const event = await getEventById(db, eventId);
  if (!event) return { ok: false, message: "Acara tidak ditemukan." };
  const value = open ? 1 : 0;
  const text = open ? "Formulir umpan balik dibuka." : "Formulir umpan balik ditutup.";
  if (event.feedback_open === value) return { ok: true, message: text };
  await db.batch([
    db.prepare("UPDATE events SET feedback_open = ? WHERE id = ?").bind(value, eventId),
    auditStatement(db, actor, "event.feedback", event.slug, { from: event.feedback_open, to: value }, now.toISOString()),
  ]);
  return { ok: true, message: text };
}

export const feedbackIsOpen = (event: Pick<EventRow, "feedback_open">) => event.feedback_open === 1;

// ------------------------------------------------------------------------------------------- invitation email
// Sent ONLY to online registrations that ticked "informasi kegiatan berikutnya" (marketing_opt_in = 1) and had at least one
// participant checked in. Outbox rule: queueing writes one email_log row (kind 'feedback_invite') per registration in ONE
// statement; sendFeedbackInvites claims and sends them (deliverEmail), the 5-minute job sends the rest. Idempotent: a
// second click queues nothing new and an email that was sent is never sent again.

const RECIPIENTS_SQL = `r.event_id = ? AND r.source = 'online' AND r.status = 'accepted' AND r.marketing_opt_in = 1
  AND r.email IS NOT NULL
  AND EXISTS (SELECT 1 FROM participants p WHERE p.registration_id = r.id AND p.checked_in_at IS NOT NULL)`;

/** Pause between two sends (Resend allows a few requests per second; the reminder campaign uses the same gap). */
const SEND_GAP_MS = 600;
/** Invitations per 5-minute job run. */
export const INVITES_PER_RUN = 40;

export interface InviteStats {
  /** Registrations that may receive the invitation (opted in + attended). */
  eligible: number;
  queued: number;
  sent: number;
  failed: number;
}

export async function feedbackInviteStats(db: D1Database, eventId: number): Promise<InviteStats> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS eligible,
              COUNT(l.registration_id) AS queued,
              COALESCE(SUM(l.status = 'sent'), 0) AS sent,
              COALESCE(SUM(l.status = 'failed' AND l.attempts >= ?), 0) AS failed
         FROM registrations r
         LEFT JOIN email_log l ON l.registration_id = r.id AND l.kind = 'feedback_invite'
        WHERE ${RECIPIENTS_SQL}`,
    )
    .bind(MAX_EMAIL_ATTEMPTS, eventId)
    .first<InviteStats>();
  return row ?? { eligible: 0, queued: 0, sent: 0, failed: 0 };
}

/** Admin: queue the invitation for every eligible registration that has none yet (only while the form is open). */
export async function queueFeedbackInvites(
  db: D1Database,
  actor: string,
  eventId: number,
  now = new Date(),
): Promise<{ ok: boolean; message: string; queued: number }> {
  const nowIso = now.toISOString();
  const res = await db
    .prepare(
      `INSERT INTO email_log (registration_id, kind, status, attempts, updated_at)
       SELECT r.id, 'feedback_invite', 'pending', 0, ? FROM registrations r
        WHERE ${RECIPIENTS_SQL} AND (SELECT feedback_open FROM events WHERE id = ?) = 1
       ON CONFLICT (registration_id, kind) DO NOTHING`,
    )
    .bind(nowIso, eventId, eventId)
    .run();
  const queued = res.meta.changes ?? 0;
  if (queued === 0) {
    const event = await getEventById(db, eventId);
    if (event?.feedback_open !== 1) return { ok: false, queued, message: "Buka formulir umpan balik terlebih dahulu." };
    const stats = await feedbackInviteStats(db, eventId);
    if (stats.eligible === 0) return { ok: false, queued, message: "Belum ada penerima: tidak ada pendaftar yang hadir dan bersedia menerima informasi." };
    return { ok: true, queued, message: "Semua undangan sudah diantrekan sebelumnya; tidak ada yang dikirim ulang." };
  }
  await audit(db, actor, "feedback.invite_queue", null, { queued }, nowIso);
  return { ok: true, queued, message: `${queued} undangan diantrekan.` };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Send up to `limit` queued invitations (pending, or failed with attempts left), oldest first, paced. Skipped entirely
 * while the form is closed (the rows wait). Used by the admin click and by the 5-minute job.
 */
export async function sendFeedbackInvites(
  db: D1Database,
  cfg: EmailConfig,
  limit: number,
  now = new Date(),
): Promise<{ sent: number; failed: number }> {
  const { results } = await db
    .prepare(
      `SELECT l.registration_id FROM email_log l
         JOIN registrations r ON r.id = l.registration_id
         JOIN events e ON e.id = r.event_id
        WHERE l.kind = 'feedback_invite' AND l.status IN ('pending', 'failed') AND l.attempts < ?
          AND (l.attempts = 0 OR l.updated_at <= ?) AND e.feedback_open = 1
        ORDER BY l.updated_at
        LIMIT ?`,
    )
    .bind(MAX_EMAIL_ATTEMPTS, new Date(now.getTime() - 60_000).toISOString(), limit)
    .all<{ registration_id: string }>();
  let sent = 0;
  let failed = 0;
  for (const [i, row] of results.entries()) {
    if (i > 0 && cfg.mode === "resend") await sleep(SEND_GAP_MS);
    const r = await deliverEmail(db, cfg, row.registration_id, "feedback_invite", { now });
    if (!r.ok) failed++;
    else if (!r.skipped) sent++;
  }
  return { sent, failed };
}

/** Admin: send the invitation with a made-up name to the admin's own address, to check it in a real inbox. */
export async function sendFeedbackInviteTest(
  db: D1Database,
  cfg: EmailConfig,
  actor: string,
  event: EventRow,
): Promise<{ ok: boolean; message: string }> {
  if (!cfg.publicUrl) return { ok: false, message: "PUBLIC_APP_URL belum diatur (tautan formulir)." };
  const mail = feedbackInviteEmail({
    event,
    registrantName: "Contoh Peserta",
    feedbackUrl: `${cfg.publicUrl}${feedbackPath(event.slug)}`,
    contact: cfg.replyTo,
    origin: cfg.publicUrl,
    assetOrigin: cfg.assetUrl,
  });
  try {
    await sendDirectEmail(
      db,
      cfg,
      { to: actor, subject: `[UJI] ${mail.subject}`, html: mail.html, text: mail.text, attachments: [] },
      { kind: "feedback_invite_test", idempotencyKey: `feedback-test:${actor}:${Date.now()}` },
    );
  } catch (err) {
    return { ok: false, message: `Email uji gagal dikirim: ${String((err as Error)?.message ?? err).slice(0, 200)}` };
  }
  await audit(db, actor, "feedback.invite_test", null, null);
  return { ok: true, message: `Email uji dikirim ke ${actor}.` };
}
