import { auditStatement, type EventRow } from "./db.server";
import { seatCount } from "./format";
import { nameKey, parseGuestLines, type GuestGroup, type GuestLine, type GuestMember, type GuestResult } from "./guests";
import { newId } from "./ids";
import { deleteRegistration } from "./payments.server";

export { GUEST_MAX_PER_GROUP, formatGuestLines, parseGuestLines, type GuestGroup, type GuestLine, type GuestMember, type GuestResult } from "./guests";

/**
 * Invited guests (tamu undangan, decision 1 Dec 2026). The committee adds them by hand; they do not fill in the form,
 * get no QR code and no email. Stored as ordinary registrations with `source = 'manual'`, one registration per
 * organisation (registrant_name = organisation, no email/phone), participants without a qr_token. Consequences, all
 * by existing rules: outside the quota (SEATS_USED_SQL counts online only), never emailed (no outbox row, no email),
 * not self-editable (source <> 'online'), covered by deleteRegistration and the retention reminders like any registration.
 * At the door the scanner app finds them by name (`listGuestsForScanner` / `lookupGuest` in checkin.server.ts).
 */

const MAX_ORG = 80;

function cleanOrg(raw: string): { ok: true; org: string } | { ok: false; message: string } {
  const org = raw.replace(/\s+/g, " ").trim();
  if (!org) return { ok: false, message: "Nama organisasi / kelompok wajib diisi." };
  if (org.length > MAX_ORG) return { ok: false, message: `Nama organisasi terlalu panjang (maks. ${MAX_ORG} karakter).` };
  return { ok: true, org };
}

// ---------------------------------------------------------------- read

/** All invited-guest groups of an event, organisation A-Z, members in their order. */
export async function listGuestGroups(db: D1Database, eventId: number): Promise<GuestGroup[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id AS reg_id, r.registrant_name AS org, r.created_at, p.id, p.full_name, p.age_group, p.position, p.checked_in_at
       FROM registrations r JOIN participants p ON p.registration_id = r.id
       WHERE r.event_id = ? AND r.source = 'manual' AND r.status = 'accepted'
       ORDER BY r.registrant_name COLLATE NOCASE, r.created_at, p.position`,
    )
    .bind(eventId)
    .all<GuestMember & { reg_id: string; org: string; created_at: string }>();
  const groups = new Map<string, GuestGroup>();
  for (const r of results) {
    let g = groups.get(r.reg_id);
    if (!g) {
      g = { id: r.reg_id, org: r.org, created_at: r.created_at, members: [] };
      groups.set(r.reg_id, g);
    }
    g.members.push({ id: r.id, full_name: r.full_name, age_group: r.age_group, position: r.position, checked_in_at: r.checked_in_at });
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------- write

/** Adds one organisation with its guests: one registration + participants in one batch, audited (no names in the audit). */
export async function addGuestGroup(
  db: D1Database,
  event: Pick<EventRow, "id">,
  actor: string,
  input: { org: string; names: string },
  now = new Date(),
): Promise<GuestResult & { registrationId?: string }> {
  const org = cleanOrg(input.org);
  if (!org.ok) return org;
  const parsed = parseGuestLines(input.names);
  if (!parsed.ok) return parsed;
  const nowIso = now.toISOString();
  const regId = newId();
  const lines = parsed.lines;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO registrations (id, event_id, created_at, registrant_name, is_member, email, whatsapp, people, seats, source, status,
           payment_status, amount_cents, notes)
         VALUES (?, ?, ?, ?, 0, NULL, NULL, ?, ?, 'manual', 'accepted', 'manual', 0, ?)`,
      )
      .bind(regId, event.id, nowIso, org.org, lines.length, seatCount(lines), `Tamu undangan, ditambahkan oleh ${actor}`),
    ...lines.map((l, i) =>
      db
        .prepare(
          `INSERT INTO participants (id, registration_id, position, full_name, gender, status, qr_token, age_group)
           VALUES (?, ?, ?, ?, NULL, 'accepted', NULL, ?)`,
        )
        .bind(newId(), regId, i + 1, l.name, l.ageGroup),
    ),
    auditStatement(db, actor, "guest.add", regId, { org: org.org, people: lines.length }, nowIso),
  ];
  await db.batch(statements);
  return { ok: true, message: `${org.org}: ${lines.length} tamu undangan ditambahkan.`, registrationId: regId };
}

/**
 * Renames the organisation and replaces its name list. Names that stay (same spelling, case-insensitive) keep their
 * participant row, so a check-in already recorded is kept. A guest who already checked in cannot be removed.
 * One batch, gated on its own audit row, which re-checks in SQL that nobody being removed has checked in meanwhile.
 */
export async function updateGuestGroup(
  db: D1Database,
  event: Pick<EventRow, "id">,
  actor: string,
  input: { registrationId: string; org: string; names: string },
  now = new Date(),
): Promise<GuestResult> {
  const org = cleanOrg(input.org);
  if (!org.ok) return org;
  const parsed = parseGuestLines(input.names);
  if (!parsed.ok) return parsed;
  const reg = await db
    .prepare("SELECT id FROM registrations WHERE id = ? AND event_id = ? AND source = 'manual'")
    .bind(input.registrationId, event.id)
    .first<{ id: string }>();
  if (!reg) return { ok: false, message: "Kelompok tamu undangan tidak ditemukan." };

  const { results: current } = await db
    .prepare("SELECT id, full_name, checked_in_at FROM participants WHERE registration_id = ? ORDER BY position")
    .bind(reg.id)
    .all<{ id: string; full_name: string; checked_in_at: string | null }>();
  const pool = new Map<string, { id: string; full_name: string; checked_in_at: string | null }[]>();
  for (const p of current) pool.set(nameKey(p.full_name), [...(pool.get(nameKey(p.full_name)) ?? []), p]);

  const kept: { id: string; line: GuestLine; position: number }[] = [];
  const added: { line: GuestLine; position: number }[] = [];
  parsed.lines.forEach((line, i) => {
    const match = pool.get(nameKey(line.name))?.shift();
    if (match) kept.push({ id: match.id, line, position: i + 1 });
    else added.push({ line, position: i + 1 });
  });
  const removed = [...pool.values()].flat();
  const blocked = removed.filter((p) => p.checked_in_at);
  if (blocked.length) {
    return { ok: false, message: `${blocked.map((p) => p.full_name).join(", ")} sudah check-in dan tidak dapat dihapus dari daftar.` };
  }

  const nowIso = now.toISOString();
  const detail = JSON.stringify({ org: org.org, people: parsed.lines.length, added: added.length, removed: removed.length });
  const removedIds = removed.map((p) => p.id);
  const noneRemovedInside = removedIds.length
    ? `AND NOT EXISTS (SELECT 1 FROM participants WHERE id IN (${removedIds.map(() => "?").join(", ")}) AND checked_in_at IS NOT NULL)`
    : "";
  const logged = `EXISTS (SELECT 1 FROM audit_log WHERE at = ? AND actor = ? AND action = 'guest.update' AND target = ?)`;
  const gate = [nowIso, actor, reg.id] as const;

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO audit_log (at, actor, action, target, detail)
         SELECT ?, ?, 'guest.update', ?, ? WHERE EXISTS (SELECT 1 FROM registrations WHERE id = ? AND source = 'manual') ${noneRemovedInside}`,
      )
      .bind(nowIso, actor, reg.id, detail, reg.id, ...removedIds),
    ...removedIds.map((id) =>
      db.prepare(`DELETE FROM participants WHERE id = ? AND registration_id = ? AND checked_in_at IS NULL AND ${logged}`).bind(id, reg.id, ...gate),
    ),
    ...kept.map((k) =>
      db
        .prepare(`UPDATE participants SET full_name = ?, age_group = ?, position = ? WHERE id = ? AND registration_id = ? AND ${logged}`)
        .bind(k.line.name, k.line.ageGroup, k.position, k.id, reg.id, ...gate),
    ),
    ...added.map((a) =>
      db
        .prepare(
          `INSERT INTO participants (id, registration_id, position, full_name, gender, status, qr_token, age_group)
           SELECT ?, ?, ?, ?, NULL, 'accepted', NULL, ? WHERE ${logged}`,
        )
        .bind(newId(), reg.id, a.position, a.line.name, a.line.ageGroup, ...gate),
    ),
    db
      .prepare(`UPDATE registrations SET registrant_name = ?, people = ?, seats = ?, updated_at = ? WHERE id = ? AND source = 'manual' AND ${logged}`)
      .bind(org.org, parsed.lines.length, seatCount(parsed.lines), nowIso, reg.id, ...gate),
  ];
  const res = await db.batch(statements);
  if ((res[0].meta.changes ?? 0) !== 1) {
    return { ok: false, message: "Tidak dapat disimpan: ada tamu yang baru saja check-in. Muat ulang halaman dan coba lagi." };
  }
  return { ok: true, message: `${org.org} disimpan (${parsed.lines.length} orang).` };
}

/** Deletes a whole guest group (refused once anyone in it checked in; reuses deleteRegistration and its audit). */
export async function deleteGuestGroup(db: D1Database, event: Pick<EventRow, "id">, actor: string, registrationId: string): Promise<GuestResult> {
  const reg = await db
    .prepare("SELECT id FROM registrations WHERE id = ? AND event_id = ? AND source = 'manual'")
    .bind(registrationId, event.id)
    .first();
  if (!reg) return { ok: false, message: "Kelompok tamu undangan tidak ditemukan." };
  const res = await deleteRegistration(db, registrationId, actor);
  return res.ok ? { ok: true, message: "Kelompok tamu undangan dihapus." } : res;
}
