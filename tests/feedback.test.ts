import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { EventRow } from "../app/lib/db.server";
import { cleanNote, FEEDBACK_NOTE_MAX, parseFeedback, speakerNoteLabel } from "../app/lib/feedback";
import {
  clearFeedbackNote,
  FEEDBACK_COLUMNS,
  feedbackInviteStats,
  queueFeedbackInvites,
  sendFeedbackInvites,
  feedbackExportRows,
  feedbackSummary,
  MAX_FEEDBACK_PER_EVENT,
  submitFeedback,
  updateFeedbackOpen,
} from "../app/lib/feedback.server";
import { feedbackInviteEmail } from "../app/lib/email/feedback-invite";
import { registerOnline } from "../app/lib/registration.server";
import { runDeadlineJob } from "../app/lib/jobs.server";
import { emailCfg, input, resetDb, startDb } from "./helpers";

let db: D1Database;
let dispose: () => Promise<void>;
let event: EventRow;

const form = (fields: Record<string, string>) => ({ get: (k: string) => fields[k] ?? null });
const answer = (rating: number, organizerNote: string | null = null, speakerNote: string | null = null) => ({
  rating,
  organizerNote,
  speakerNote,
});

beforeAll(async () => {
  ({ db, dispose } = await startDb());
});
afterAll(async () => dispose?.());
beforeEach(async () => {
  event = await resetDb(db);
  await db.prepare("UPDATE events SET status = 'open', registration_closes_at = NULL").run();
});

describe("feedback form parsing", () => {
  it("needs a rating from 1 to 5; both texts are optional", () => {
    expect(parseFeedback(form({ rating: "4" }))).toEqual({ ok: true, value: answer(4) });
    for (const bad of ["", "0", "6", "3.5", "abc"]) {
      const res = parseFeedback(form({ rating: bad }));
      expect(res.ok, bad).toBe(false);
      if (!res.ok) expect(res.errors.rating).toBeTruthy();
    }
  });

  it("cleans the texts and refuses text over the limit", () => {
    expect(cleanNote("  Bagus\r\n\r\n\r\n\r\nsekali \u0007 ")).toBe("Bagus\n\nsekali");
    expect(cleanNote("   ")).toBeNull();
    const res = parseFeedback(form({ rating: "5", organizerNote: "x".repeat(FEEDBACK_NOTE_MAX + 1) }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.organizerNote).toContain(String(FEEDBACK_NOTE_MAX));
  });

  it("names the speaker when the event has one", () => {
    expect(speakerNoteLabel("dr. Contoh Pemateri, MKM.")).toBe("Pesan untuk dr. Contoh Pemateri");
    expect(speakerNoteLabel(null)).toBe("Pesan untuk pemateri");
  });
});

describe("anonymous feedback storage", () => {
  it("refuses answers while the admin switch is off (the default)", async () => {
    expect(event.feedback_open).toBe(0);
    expect(await submitFeedback(db, event.id, answer(5))).toEqual({ ok: false, reason: "closed" });
    const n = await db.prepare("SELECT COUNT(*) AS n FROM feedback_responses").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it("the switch is audited and opens the form", async () => {
    const res = await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    expect(res.ok).toBe(true);
    const audit = await db.prepare("SELECT detail FROM audit_log WHERE action = 'event.feedback'").first<{ detail: string }>();
    expect(JSON.parse(audit!.detail)).toEqual({ from: 0, to: 1 });
    expect(await submitFeedback(db, event.id, answer(5, "Tempatnya nyaman"))).toEqual({ ok: true });
  });

  it("stores ONLY the allowed columns: no time, no person, nothing linkable to a registration", async () => {
    const columns = (await db.prepare("SELECT name FROM pragma_table_info('feedback_responses')").all<{ name: string }>()).results
      .map((c) => c.name)
      .sort();
    expect(columns).toEqual([...FEEDBACK_COLUMNS].sort());

    // A registration with recognisable personal data exists; none of it may show up in a feedback row.
    const reg = await registerOnline(
      db,
      event,
      input({ registrantName: "Siti Contohwati", email: "siti.contoh@example.com", whatsapp: "+31600000001" }),
      { ignoreWindow: true },
    );
    expect(reg.kind).not.toBe("closed");
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await submitFeedback(db, event.id, answer(4, "Masukan", "Pesan"), new Date("2026-12-07T21:30:00.000Z"));

    const row = await db.prepare("SELECT * FROM feedback_responses").first<Record<string, unknown>>();
    expect(row).toMatchObject({ event_id: event.id, submitted_on: "2026-12-07", rating: 4, organizer_note: "Masukan", speaker_note: "Pesan" });
    const text = JSON.stringify(row);
    for (const secret of ["Siti", "siti.contoh", "+31600000001", "T21:30", (reg as { registrationId?: string }).registrationId ?? "-"]) {
      expect(text).not.toContain(secret);
    }
    // Submitting writes nothing to the audit log (that would reveal the time).
    const audits = await db.prepare("SELECT action FROM audit_log WHERE action LIKE 'feedback.%'").all();
    expect(audits.results).toEqual([]);
  });

  it("the day follows Amsterdam time (late evening UTC on 31 Dec is already 1 Jan)", async () => {
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await submitFeedback(db, event.id, answer(3), new Date("2026-12-31T23:30:00.000Z"));
    const row = await db.prepare("SELECT submitted_on FROM feedback_responses").first<{ submitted_on: string }>();
    expect(row?.submitted_on).toBe("2027-01-01");
  });

  it("closing the form again stops new answers", async () => {
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await updateFeedbackOpen(db, "admin@x.nl", event.id, false);
    expect(await submitFeedback(db, event.id, answer(2))).toEqual({ ok: false, reason: "closed" });
  });

  it("refuses answers beyond the cap per event", async () => {
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO feedback_responses (id, event_id, submitted_on, rating) SELECT 'seed-' || i, ?, '2026-12-07', 5 FROM n`,
      )
      .bind(MAX_FEEDBACK_PER_EVENT, event.id)
      .run();
    expect(await submitFeedback(db, event.id, answer(5))).toEqual({ ok: false, reason: "full" });
  });

  it("the CHECK constraints back up the server validation", async () => {
    await expect(
      db.prepare("INSERT INTO feedback_responses (id, event_id, submitted_on, rating) VALUES ('x', ?, '2026-12-07', 6)").bind(event.id).run(),
    ).rejects.toThrow();
  });
});

describe("feedback results", () => {
  beforeEach(async () => {
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await submitFeedback(db, event.id, answer(5, "Sangat bermanfaat", "Terima kasih ustadzah"));
    await submitFeedback(db, event.id, answer(4, null, "Semoga sehat selalu"));
    await submitFeedback(db, event.id, answer(4));
    await submitFeedback(db, event.id, answer(2, "Antrean check-in lama"));
  });

  it("counts per rating, average, and the texts per field", async () => {
    const s = await feedbackSummary(db, event.id);
    expect(s.total).toBe(4);
    expect(s.counts).toEqual([0, 1, 0, 2, 1]);
    expect(s.average).toBe(3.8);
    expect(s.organizerNotes.map((n) => n.text).sort()).toEqual(["Antrean check-in lama", "Sangat bermanfaat"]);
    expect(s.speakerNotes.map((n) => n.text).sort()).toEqual(["Semoga sehat selalu", "Terima kasih ustadzah"]);
  });

  it("an admin can remove one text; the rating stays and the audit has no text", async () => {
    const s = await feedbackSummary(db, event.id);
    const note = s.organizerNotes.find((n) => n.text === "Antrean check-in lama")!;
    const res = await clearFeedbackNote(db, "admin@x.nl", event.id, note.id, "organizer");
    expect(res.ok).toBe(true);
    const after = await feedbackSummary(db, event.id);
    expect(after.total).toBe(4);
    expect(after.organizerNotes.map((n) => n.text)).toEqual(["Sangat bermanfaat"]);
    const audit = await db.prepare("SELECT detail FROM audit_log WHERE action = 'feedback.note_delete'").first<{ detail: string }>();
    expect(JSON.parse(audit!.detail)).toEqual({ id: note.id, field: "organizer" });
    expect(audit!.detail).not.toContain("Antrean");
    // A second click finds nothing to remove.
    expect((await clearFeedbackNote(db, "admin@x.nl", event.id, note.id, "organizer")).ok).toBe(false);
  });

  it("refuses an unknown field instead of building SQL from it", async () => {
    const res = await clearFeedbackNote(db, "admin@x.nl", event.id, "x", "rating" as never);
    expect(res.ok).toBe(false);
  });

  it("exports one CSV row per response with Indonesian headers", async () => {
    const rows = await feedbackExportRows(db, event.id);
    expect(rows).toHaveLength(4);
    expect(Object.keys(rows[0])).toEqual(["Tanggal", "Penilaian", "Masukan untuk panitia", "Pesan untuk pemateri"]);
  });
});

describe("feedback invitation email", () => {
  const URL = "https://event.example/e/kajian/feedback";
  const mail = () =>
    feedbackInviteEmail({
      event: { title: "Kajian Contoh 2026", speaker: "dr. Contoh Pemateri, MKM.", theme: "Tema <Contoh>", starts_at: "2026-12-05T08:00:00.000Z" },
      registrantName: "Siti <b>Contohwati</b>",
      feedbackUrl: URL,
      contact: "event@example.org",
      origin: "https://event.example",
    });

  it("every link is the shared form URL (optionally with ?nilai=1..5): nothing identifies the recipient", () => {
    const { html } = mail();
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    const form = hrefs.filter((h) => h.startsWith(URL));
    expect(new Set(form)).toEqual(new Set([URL, ...[1, 2, 3, 4, 5].map((n) => `${URL}?nilai=${n}`)]));
    for (const h of hrefs) expect(h.startsWith(URL) || h.startsWith("mailto:event@example.org") || h === "https://www.ppmedenhaag.nl/").toBe(true);
    expect(hrefs.join(" ")).not.toMatch(/siti|contohwati/i);
  });

  it("escapes the name and the theme, shortens the speaker, explains why it arrived", () => {
    const { html, text, subject } = mail();
    expect(html).toContain("Siti &lt;b&gt;Contohwati&lt;/b&gt;");
    expect(html).toContain("Tema &lt;Contoh&gt;");
    expect(subject).toBe("Bagaimana kesan Anda tentang kajian bersama dr. Contoh Pemateri?");
    expect(html).toContain("Pesan untuk dr. Contoh Pemateri");
    for (const part of [html, text]) {
      expect(part).toContain("bersedia menerima informasi kegiatan PPME Den Haag");
      expect(part).toContain("berhenti");
      expect(part).toContain("Anonim");
    }
    expect(text).toContain(URL);
  });
});

describe("feedback invitations (outbox kind 'feedback_invite')", () => {
  const cfg = { ...emailCfg, publicUrl: "https://event.example" };

  /** Free-event member registration, accepted, optionally opted in and checked in. */
  async function attendee(opts: { optIn: boolean; checkedIn: boolean }) {
    const reg = await registerOnline(db, event, input({ marketingOptIn: opts.optIn }), { ignoreWindow: true });
    const id = (reg as { registrationId: string }).registrationId;
    await db.prepare("UPDATE registrations SET status = 'accepted' WHERE id = ?").bind(id).run();
    if (opts.checkedIn) {
      await db
        .prepare("UPDATE participants SET status = 'accepted', checked_in_at = '2026-12-05T08:30:00.000Z' WHERE registration_id = ? AND position = 1")
        .bind(id)
        .run();
    }
    return id;
  }

  it("queues only opted-in attendees, only while the form is open, and never twice", async () => {
    const yes = await attendee({ optIn: true, checkedIn: true });
    await attendee({ optIn: false, checkedIn: true }); // did not agree to receive email
    await attendee({ optIn: true, checkedIn: false }); // agreed, but did not come

    expect((await queueFeedbackInvites(db, "admin@x.nl", event.id)).ok).toBe(false); // form still closed
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    expect(await feedbackInviteStats(db, event.id)).toEqual({ eligible: 1, queued: 0, sent: 0, failed: 0 });

    const first = await queueFeedbackInvites(db, "admin@x.nl", event.id);
    expect(first.queued).toBe(1);
    const rows = await db.prepare("SELECT registration_id FROM email_log WHERE kind = 'feedback_invite'").all();
    expect(rows.results).toEqual([{ registration_id: yes }]);
    expect((await queueFeedbackInvites(db, "admin@x.nl", event.id)).queued).toBe(0);
  });

  it("sends the queued invitation once, with the shared link and the registrant's name", async () => {
    await attendee({ optIn: true, checkedIn: true });
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await queueFeedbackInvites(db, "admin@x.nl", event.id);
    expect(await sendFeedbackInvites(db, cfg, 10)).toEqual({ sent: 1, failed: 0 });
    expect(await sendFeedbackInvites(db, cfg, 10)).toEqual({ sent: 0, failed: 0 });
    const mail = await db.prepare("SELECT kind, html FROM dev_outbox WHERE kind = 'feedback_invite'").all<{ html: string }>();
    expect(mail.results).toHaveLength(1);
    expect(mail.results[0].html).toContain(`https://event.example/e/${event.slug}/feedback`);
    expect((await feedbackInviteStats(db, event.id)).sent).toBe(1);
  });

  it("closing the form holds queued invitations back (also in the 5-minute job)", async () => {
    await attendee({ optIn: true, checkedIn: true });
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    await queueFeedbackInvites(db, "admin@x.nl", event.id);
    await updateFeedbackOpen(db, "admin@x.nl", event.id, false);
    const report = await runDeadlineJob(db, cfg, new Date(Date.now() + 120_000));
    expect(report.feedbackInvites).toBeUndefined();
    expect((await feedbackInviteStats(db, event.id)).sent).toBe(0);
    await updateFeedbackOpen(db, "admin@x.nl", event.id, true);
    const later = await runDeadlineJob(db, cfg, new Date(Date.now() + 120_000));
    expect(later.feedbackInvites).toEqual({ sent: 1, failed: 0 });
  });
});
