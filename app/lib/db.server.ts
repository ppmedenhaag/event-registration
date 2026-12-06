// Row types and small query helpers shared by the server modules.

export interface EventRow {
  id: number;
  slug: string;
  title: string;
  speaker: string | null;
  theme: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  registration_opens_at: string | null;
  non_member_opens_at: string | null;
  registration_closes_at: string | null;
  quota_member: number;
  quota_non_member: number;
  /** Limit on balita + anak together (members and non-members). NULL = no limit. */
  quota_children: number | null;
  price_non_member_cents: number;
  max_family: number;
  pay_window_min: number;
  reminder_after_min: number;
  payment_prefix: string;
  payment_counter: number;
  privacy_version: string;
  info_url: string | null;
  location_name: string | null;
  location_address: string | null;
  location_map_url: string | null;
  /** Voluntary infaq payment link (https). NULL = no infaq block in the confirmation email. */
  infaq_url: string | null;
  /** 1 = registrants may add NEW participants in "Pendaftaran Saya" (default 0, quota control). */
  self_add_allowed: number;
  /** Check-in kill switch (1 = scanners may admit people). */
  checkin_enabled: number;
  /** Optional override of the check-in gate (UTC ISO). NULL = 1 h before start .. 1 h after end. */
  checkin_opens_at: string | null;
  checkin_closes_at: string | null;
  /** 1 = the automatic data deletion (event end + 90 days) is paused by an admin. */
  retention_hold: number;
  /** 1 = the public feedback page (umpan balik) accepts answers (migration 0026, default 0). */
  feedback_open: number;
  status: "draft" | "open" | "closed";
}

export type RegistrationStatus =
  | "accepted"
  | "pending_payment"
  | "pending_membership"
  | "expired" | "rejected_quota"
  | "rejected_membership";

export interface RegistrationRow {
  id: string;
  event_id: number;
  created_at: string;
  registrant_name: string;
  is_member: number;
  email: string | null;
  whatsapp: string | null;
  people: number;
  /** People that count toward the quota (remaja + dewasa; balita and anak do not). */
  seats: number;
  source: "online" | "manual";
  status: RegistrationStatus;
  payment_status: string;
  payment_code: string | null;
  amount_cents: number;
  pay_deadline: string | null;
  paid_at: string | null;
  confirmed_by: string | null;
  membership_verified_at: string | null;
  membership_verified_by: string | null;
  /** Set when an admin accepted a member claim as a non-member (free event only); is_member is 0 from then on. */
  converted_from_member_at: string | null;
  converted_by: string | null;
  consent_at: string | null;
  privacy_version: string | null;
  media_consent_at: string | null;
  media_notice_version: string | null;
  marketing_opt_in: number;
  idempotency_key: string | null;
  notes: string | null;
  /** Random revision written by every self-service edit (null = never edited). */
  edit_rev: string | null;
  updated_at: string | null;
}

export interface ParticipantRow {
  id: string;
  registration_id: string;
  position: number;
  full_name: string;
  age_group: "balita" | "anak" | "remaja" | "dewasa";
  gender: "laki-laki" | "perempuan" | null;
  status: "accepted" | "pending_payment" | "pending_membership" | "expired" | "rejected";
  qr_token: string | null;
  checked_in_at: string | null;
  checked_in_by: string | null;
}

export async function getEventBySlug(db: D1Database, slug: string) {
  return db.prepare("SELECT * FROM events WHERE slug = ?").bind(slug).first<EventRow>();
}

export async function getEventById(db: D1Database, id: number) {
  return db.prepare("SELECT * FROM events WHERE id = ?").bind(id).first<EventRow>();
}

export async function getRegistration(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM registrations WHERE id = ?").bind(id).first<RegistrationRow>();
}

export async function getParticipants(db: D1Database, registrationId: string) {
  const { results } = await db
    .prepare("SELECT * FROM participants WHERE registration_id = ? ORDER BY position")
    .bind(registrationId)
    .all<ParticipantRow>();
  return results;
}

/**
 * Seats held in one quota group: online registrations that are accepted, waiting for member validation, or pending
 * payment with a deadline still in the future. Manual registrations never count (decision 11 Nov 2026). A seat is a
 * remaja or dewasa (`registrations.seats`); balita and anak never count (decision 14 Nov 2026).
 * Expects binds: event_id, is_member, now.
 */
export const SEATS_USED_SQL = `
  SELECT COALESCE(SUM(seats), 0) FROM registrations
  WHERE event_id = ? AND is_member = ? AND source = 'online'
    AND (status IN ('accepted', 'pending_membership') OR (status = 'pending_payment' AND pay_deadline > ?))`;

export async function seatsUsed(db: D1Database, eventId: number, isMember: boolean, nowIso: string) {
  const row = await db
    .prepare(`SELECT (${SEATS_USED_SQL}) AS used`)
    .bind(eventId, isMember ? 1 : 0, nowIso)
    .first<{ used: number }>();
  return row?.used ?? 0;
}

/**
 * Balita + anak currently registered for the event (members and non-members together), with the same statuses as
 * SEATS_USED_SQL. Derived: `seats` counts remaja + dewasa only, so the rest of `people` is balita + anak.
 * Expects binds: event_id, now.
 */
export const CHILDREN_USED_SQL = `
  SELECT COALESCE(SUM(people - seats), 0) FROM registrations
  WHERE event_id = ? AND source = 'online'
    AND (status IN ('accepted', 'pending_membership') OR (status = 'pending_payment' AND pay_deadline > ?))`;

export async function childrenUsed(db: D1Database, eventId: number, nowIso: string) {
  const row = await db.prepare(`SELECT (${CHILDREN_USED_SQL}) AS used`).bind(eventId, nowIso).first<{ used: number }>();
  return row?.used ?? 0;
}

/**
 * Condition for a write that puts `added` more balita/anak in the event: true when nothing is added, when the event has
 * no limit, or when they fit. Put it INSIDE the conditional INSERT/UPDATE. Binds: `childLimitBinds`.
 */
export const CHILD_LIMIT_SQL = `(? <= 0 OR (SELECT quota_children FROM events WHERE id = ?) IS NULL
    OR (${CHILDREN_USED_SQL}) + ? <= (SELECT quota_children FROM events WHERE id = ?))`;
export const childLimitBinds = (eventId: number, nowIso: string, added: number) => [added, eventId, eventId, nowIso, added, eventId];

/** Balita/anak places left; null = the event has no limit. */
export async function childrenRemaining(db: D1Database, event: Pick<EventRow, "id" | "quota_children">, nowIso: string) {
  if (event.quota_children === null) return null;
  return Math.max(0, event.quota_children - (await childrenUsed(db, event.id, nowIso)));
}

export async function audit(
  db: D1Database,
  actor: string,
  action: string,
  target: string | null,
  detail?: unknown,
  nowIso = new Date().toISOString(),
) {
  await auditStatement(db, actor, action, target, detail, nowIso).run();
}

export function auditStatement(
  db: D1Database,
  actor: string,
  action: string,
  target: string | null,
  detail: unknown,
  nowIso: string,
) {
  return db
    .prepare("INSERT INTO audit_log (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)")
    .bind(nowIso, actor, action, target, detail === undefined ? null : JSON.stringify(detail));
}
