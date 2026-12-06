// Post-event feedback (umpan balik): shared, client-safe parts (labels, limits, form parsing).
// Anonymous by design: the form asks for a rating and two optional texts, never for a name, email or anything that
// identifies the sender. The server stores only these three answers plus the event and the day (feedback.server.ts).

export const FEEDBACK_RATINGS = [
  { value: 1, label: "Sangat kurang" },
  { value: 2, label: "Kurang" },
  { value: 3, label: "Cukup" },
  { value: 4, label: "Baik" },
  { value: 5, label: "Sangat baik" },
] as const;

export const FEEDBACK_NOTE_MAX = 2000;

/** Invitation emails sent right away by the admin click; the 5-minute job sends the rest. */
export const INVITES_NOW = 15;

export const feedbackPath = (slug: string) => `/e/${slug}/feedback`;

export const ratingLabel = (rating: number) => FEEDBACK_RATINGS.find((r) => r.value === rating)?.label ?? String(rating);

/** "dr. Aisah Dahlan, MKM., CCHt., CI." -> "dr. Aisah Dahlan" (titles after the first comma are left out). */
export const speakerShort = (speaker: string | null | undefined) => speaker?.split(",")[0]?.trim() || "pemateri";

/** "Pesan untuk dr. Aisah Dahlan" when the event has a speaker, otherwise the generic "Pesan untuk pemateri". */
export const speakerNoteLabel = (speaker: string | null | undefined) => `Pesan untuk ${speakerShort(speaker)}`;

export interface FeedbackInput {
  rating: number;
  organizerNote: string | null;
  speakerNote: string | null;
}

export type FeedbackErrors = Partial<Record<keyof FeedbackInput, string>>;

/** Trims, unifies line breaks and drops control characters; empty = null. */
export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text : null;
}

export function parseFeedback(
  form: { get(name: string): unknown },
): { ok: true; value: FeedbackInput } | { ok: false; errors: FeedbackErrors } {
  const errors: FeedbackErrors = {};
  const rating = Number(form.get("rating"));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.rating = "Pilih salah satu penilaian.";
  const organizerNote = cleanNote(form.get("organizerNote"));
  const speakerNote = cleanNote(form.get("speakerNote"));
  const tooLong = `Maksimal ${FEEDBACK_NOTE_MAX} karakter.`;
  if (organizerNote && organizerNote.length > FEEDBACK_NOTE_MAX) errors.organizerNote = tooLong;
  if (speakerNote && speakerNote.length > FEEDBACK_NOTE_MAX) errors.speakerNote = tooLong;
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { rating, organizerNote, speakerNote } };
}
