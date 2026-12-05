import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  admitParticipants,
  checkinStats,
  listAllForScanner,
  listGuestsForScanner,
  lookupGuest,
  lookupTicket,
  undoCheckin,
  type ScannerIdentity,
} from "../app/lib/checkin.server";
import { getParticipants, seatsUsed, type EventRow } from "../app/lib/db.server";
import {
  GUEST_MAX_PER_GROUP,
  addGuestGroup,
  deleteGuestGroup,
  formatGuestLines,
  listGuestGroups,
  parseGuestLines,
  updateGuestGroup,
} from "../app/lib/guests.server";
import { matchGuests } from "../app/lib/guest-search";
import { registerOnline } from "../app/lib/registration.server";
import { setMembershipVerified } from "../app/lib/payments.server";
import { T0, input, resetDb, startDb } from "./helpers";

let db: D1Database;
let dispose: () => Promise<void>;
let event: EventRow;

const EVENT_START = "2026-12-05T08:00:00.000Z";
const EVENT_END = "2026-12-05T13:30:00.000Z";
const DOOR = new Date("2026-12-05T08:10:00.000Z");
const EARLY = new Date("2026-12-05T05:00:00.000Z");

beforeAll(async () => {
  ({ db, dispose } = await startDb());
});
afterAll(async () => dispose?.());
beforeEach(async () => {
  await resetDb(db);
  await db
    .prepare("UPDATE events SET status = 'open', registration_closes_at = ?, starts_at = ?, ends_at = ?")
    .bind("2026-11-27T22:59:00.000Z", EVENT_START, EVENT_END)
    .run();
  event = (await db.prepare("SELECT * FROM events LIMIT 1").first<EventRow>())!;
});

let seq = 0;
async function scanner(role: "scanner" | "lead" = "scanner", participantId: string | null = null): Promise<ScannerIdentity> {
  seq++;
  const email = `petugas${seq}@example.org`;
  const row = await db
    .prepare("INSERT INTO scanners (email, name, role, participant_id, added_by, added_at) VALUES (?, ?, ?, ?, 'test', ?) RETURNING id")
    .bind(email, `Petugas ${seq}`, role, participantId, T0.toISOString())
    .first<{ id: number }>();
  return { id: row!.id, email, name: `Petugas ${seq}`, role, participantId, deviceLabel: "test" };
}

async function addGroup(org: string, names: string) {
  const res = await addGuestGroup(db, event, "admin@test", { org, names }, T0);
  expect(res.ok, res.message).toBe(true);
  return res.registrationId!;
}

describe("parsing the name list", () => {
  it("drops bullets and numbering, reads age markers, defaults to dewasa", () => {
    const res = parseGuestLines("* Budi Santoso\n- Sari Lestari\r\n\n2. Rizky Pratama (remaja)\n  Dewi   Anggraini Smit  ");
    expect(res).toEqual({
      ok: true,
      lines: [
        { name: "Budi Santoso", ageGroup: "dewasa" },
        { name: "Sari Lestari", ageGroup: "dewasa" },
        { name: "Rizky Pratama", ageGroup: "remaja" },
        { name: "Dewi Anggraini Smit", ageGroup: "dewasa" },
      ],
    });
  });

  it("refuses an empty list, duplicates and more than the per-registration maximum", () => {
    expect(parseGuestLines(" \n ").ok).toBe(false);
    expect(parseGuestLines("Fitri\nfitri").ok).toBe(false);
    const tooMany = Array.from({ length: GUEST_MAX_PER_GROUP + 1 }, (_, i) => `Tamu ${i}`).join("\n");
    const res = parseGuestLines(tooMany);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toContain("#2");
  });

  it("round-trips through the edit text", () => {
    const text = formatGuestLines([
      { full_name: "Budi Santoso", age_group: "dewasa" },
      { full_name: "Rizky Pratama", age_group: "remaja" },
    ]);
    expect(text).toBe("Budi Santoso\nRizky Pratama (remaja)");
    expect(parseGuestLines(text)).toMatchObject({ ok: true, lines: [{ ageGroup: "dewasa" }, { ageGroup: "remaja" }] });
  });
});

describe("adding guests (admin)", () => {
  it("creates one accepted manual registration without email, QR, payment or quota use", async () => {
    const before = await seatsUsed(db, event.id, false, T0.toISOString());
    const id = await addGroup("Sapta #2", "Joko\nAgus\nBudi Santoso\nSari Lestari\nRizky Pratama (remaja)");
    const reg = await db.prepare("SELECT * FROM registrations WHERE id = ?").bind(id).first<Record<string, unknown>>();
    expect(reg).toMatchObject({
      registrant_name: "Sapta #2",
      source: "manual",
      status: "accepted",
      payment_status: "manual",
      email: null,
      whatsapp: null,
      people: 5,
      seats: 5,
      payment_code: null,
    });
    const parts = await getParticipants(db, id);
    expect(parts.map((p) => p.full_name)).toEqual(["Joko", "Agus", "Budi Santoso", "Sari Lestari", "Rizky Pratama"]);
    expect(parts.every((p) => p.qr_token === null && p.status === "accepted")).toBe(true);
    expect(parts[4].age_group).toBe("remaja");
    expect(await seatsUsed(db, event.id, false, T0.toISOString())).toBe(before);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM email_log").first<{ n: number }>())!.n).toBe(0);
    const audit = await db.prepare("SELECT action, detail FROM audit_log").first<{ action: string; detail: string }>();
    expect(audit!.action).toBe("guest.add");
    expect(audit!.detail).not.toContain("Budi"); // no guest names in the audit log
  });

  it("lists groups A-Z with members in order", async () => {
    await addGroup("PPME", "Bapak Iwan\nBapak Harun");
    await addGroup("Forum Uji", "Bapak Dodi Kurnia\nIbu Wati");
    const groups = await listGuestGroups(db, event.id);
    expect(groups.map((g) => g.org)).toEqual(["Forum Uji", "PPME"]);
    expect(groups[0].members.map((m) => m.full_name)).toEqual(["Bapak Dodi Kurnia", "Ibu Wati"]);
  });

  it("an edit keeps unchanged names (and their check-in), adds and removes others", async () => {
    const id = await addGroup("Kelompok B", "Fitri\nRina\nYuli");
    const s = await scanner();
    const [fitri] = await getParticipants(db, id);
    expect((await admitParticipants(db, event, s, { participantIds: [fitri.id], requestId: "req-guest-1" }, DOOR)).ok).toBe(true);

    const res = await updateGuestGroup(db, event, "admin@test", { registrationId: id, org: "Perwakilan Kelompok B", names: "Fitri\nYuli\nMelati" }, DOOR);
    expect(res.ok, res.message).toBe(true);
    const parts = await getParticipants(db, id);
    expect(parts.map((p) => p.full_name)).toEqual(["Fitri", "Yuli", "Melati"]);
    expect(parts[0].id).toBe(fitri.id);
    expect(parts[0].checked_in_at).not.toBeNull();
    const reg = await db.prepare("SELECT registrant_name, people FROM registrations WHERE id = ?").bind(id).first();
    expect(reg).toEqual({ registrant_name: "Perwakilan Kelompok B", people: 3 });
  });

  it("refuses to remove a guest who already checked in, and to delete the group then", async () => {
    const id = await addGroup("Masjid Uji", "Bapak Hadi\nTamu Kedua");
    const s = await scanner();
    const [hadi] = await getParticipants(db, id);
    await admitParticipants(db, event, s, { participantIds: [hadi.id], requestId: "req-guest-2" }, DOOR);
    const res = await updateGuestGroup(db, event, "admin@test", { registrationId: id, org: "Masjid Uji", names: "Tamu Kedua" }, DOOR);
    expect(res.ok).toBe(false);
    expect((await getParticipants(db, id)).length).toBe(2);
    expect((await deleteGuestGroup(db, event, "admin@test", id)).ok).toBe(false);
  });

  it("deletes a group nobody of has checked in; never touches an online registration", async () => {
    const id = await addGroup("Organisasi Uji", "Nadia Rahman\nLaila Rahman");
    const online = await registerOnline(db, event, input(), { now: T0, ignoreWindow: true });
    if (online.kind !== "pending_membership") throw new Error(online.kind);
    expect((await deleteGuestGroup(db, event, "admin@test", online.registrationId)).ok).toBe(false);
    expect((await updateGuestGroup(db, event, "admin@test", { registrationId: online.registrationId, org: "x", names: "y" })).ok).toBe(false);
    expect((await deleteGuestGroup(db, event, "admin@test", id)).ok).toBe(true);
    expect(await listGuestGroups(db, event.id)).toEqual([]);
  });
});

describe("guests at the door (scanner)", () => {
  it("the scanner list holds guests only, with full names and no registrant data", async () => {
    await addGroup("Komunitas Uji", "Ahmad Fauzi\nAni Rahayu");
    const data = input();
    await registerOnline(db, event, data, { now: T0, ignoreWindow: true });
    const groups = await listGuestsForScanner(db, event.id);
    expect(groups).toEqual([
      {
        kind: "guest",
        org: "Komunitas Uji",
        members: [
          expect.objectContaining({ name: "Ahmad Fauzi", ageGroup: "dewasa", insideAt: null }),
          expect.objectContaining({ name: "Ani Rahayu", ageGroup: "dewasa", insideAt: null }),
        ],
      },
    ]);
    const json = JSON.stringify(groups);
    expect(json).not.toContain(data.email);
    expect(json).not.toContain(data.registrantName);
  });

  it("green verdict with full name and organisation, the whole group admitted in one tap, counted in the stats", async () => {
    const id = await addGroup("Harmoni", "Indah Pratiwi\nAndi Pratiwi\nAyu Pratiwi\nDewi Anggraini Smit");
    const parts = await getParticipants(db, id);
    const s = await scanner();
    const res = await lookupGuest(db, event, s, parts[1].id, DOOR);
    expect(res).toMatchObject({ verdict: "green", reason: null, guest: { org: "Harmoni" }, person: { name: "Andi Pratiwi" }, total: 4, inside: 0 });
    expect(res.group?.map((m) => m.name)).toContain("Dewi Anggraini Smit");

    const admit = await admitParticipants(db, event, s, { participantIds: parts.map((p) => p.id), requestId: "req-guest-3" }, DOOR);
    expect(admit).toMatchObject({ ok: true });
    if (admit.ok) expect(admit.items.every((i) => i.status === "admitted")).toBe(true);

    const stats = await checkinStats(db, event.id);
    expect(stats.guests).toEqual({ expected: 4, inside: 4 });
    expect(stats.inside).toBe(4);

    const again = await lookupGuest(db, event, await scanner(), parts[0].id, at(60_000));
    expect(again).toMatchObject({ verdict: "red", reason: "already_in" });
    const dup = await db.prepare("SELECT COUNT(*) AS n FROM checkin_log WHERE action = 'duplicate'").first<{ n: number }>();
    expect(dup!.n).toBe(1);
  });

  it("follows the gate: amber before opening (lead may override), red when check-in is off", async () => {
    const id = await addGroup("Kelompok Sosial", "Hana Wijaya");
    const [p] = await getParticipants(db, id);
    expect(await lookupGuest(db, event, await scanner(), p.id, EARLY)).toMatchObject({ verdict: "amber", reason: "gate_before", overridable: false });
    const lead = await scanner("lead");
    expect(await lookupGuest(db, event, lead, p.id, EARLY)).toMatchObject({ verdict: "amber", overridable: true });
    const blocked = await admitParticipants(db, event, await scanner(), { participantIds: [p.id], requestId: "req-guest-4" }, EARLY);
    if (blocked.ok) expect(blocked.items[0]).toMatchObject({ status: "blocked", reason: "gate_before" });
    const ok = await admitParticipants(db, event, lead, { participantIds: [p.id], requestId: "req-guest-5", override: true }, EARLY);
    if (ok.ok) expect(ok.items[0].status).toBe("admitted");

    await db.prepare("UPDATE events SET checkin_enabled = 0").run();
    event = (await db.prepare("SELECT * FROM events LIMIT 1").first<EventRow>())!;
    const id2 = await addGroup("Forum Uji", "Ibu Wati");
    const [p2] = await getParticipants(db, id2);
    expect(await lookupGuest(db, event, await scanner(), p2.id, DOOR)).toMatchObject({ verdict: "red", reason: "checkin_off" });
  });

  it("a scanner who is on the guest list cannot admit themselves", async () => {
    const id = await addGroup("PPME", "Bapak Iwan");
    const [p] = await getParticipants(db, id);
    const s = await scanner("scanner", p.id);
    expect(await lookupGuest(db, event, s, p.id, DOOR)).toMatchObject({ verdict: "red", reason: "own_ticket" });
    const res = await admitParticipants(db, event, s, { participantIds: [p.id], requestId: "req-guest-6" }, DOOR);
    if (res.ok) expect(res.items[0]).toMatchObject({ status: "blocked", reason: "own_ticket" });
  });

  it("an online participant is never reachable through the guest path, and still needs a ticket to be admitted", async () => {
    const online = await registerOnline(db, event, input(), { now: T0, ignoreWindow: true });
    if (online.kind !== "pending_membership") throw new Error(online.kind);
    const [p] = await getParticipants(db, online.registrationId);
    const s = await scanner();
    expect(await lookupGuest(db, event, s, p.id, DOOR)).toMatchObject({ verdict: "red", reason: "unknown_code" });
    expect(await lookupGuest(db, event, s, p.id, DOOR)).not.toHaveProperty("person");
    // Accept it by hand without ticket codes: the admit step must still refuse a non-guest without a QR.
    await db.prepare("UPDATE registrations SET status = 'accepted', payment_status = 'free' WHERE id = ?").bind(online.registrationId).run();
    await db.prepare("UPDATE participants SET status = 'accepted' WHERE id = ?").bind(p.id).run();
    const res = await admitParticipants(db, event, s, { participantIds: [p.id], requestId: "req-guest-7" }, DOOR);
    if (res.ok) expect(res.items[0].status).not.toBe("admitted");
    expect((await getParticipants(db, online.registrationId))[0].checked_in_at).toBeNull();
  });

  it("search matches every word in name or organisation, accent-insensitive", () => {
    const groups = [
      { kind: "guest" as const, org: "Sapta #2", members: [{ id: "1", name: "Budi Santoso", ageGroup: "dewasa" as const, insideAt: null }, { id: "2", name: "Sari Lestari", ageGroup: "dewasa" as const, insideAt: "x" }] },
      { kind: "guest" as const, org: "Harmoni", members: [{ id: "3", name: "Dewi Anggraini Smít", ageGroup: "dewasa" as const, insideAt: null }] },
    ];
    expect(matchGuests(groups, "smit").map((g) => g.members.map((m) => m.id))).toEqual([["3"]]);
    expect(matchGuests(groups, "sapta sari")[0].members.map((m) => m.id)).toEqual(["2"]);
    expect(matchGuests(groups, "sapta")[0]).toMatchObject({ inside: 1, total: 2 });
    expect(matchGuests(groups, "")).toHaveLength(2);
    expect(matchGuests(groups, "zzz")).toEqual([]);
  });
});

describe("name search and the lead's manual check-in (scanner app)", () => {
  async function family(people: number) {
    const data = input({ people });
    const res = await registerOnline(db, event, data, { now: T0, ignoreWindow: true });
    if (res.kind !== "pending_membership") throw new Error(res.kind);
    expect((await setMembershipVerified(db, res.registrationId, "admin@test", true, T0)).ok).toBe(true);
    return { data, id: res.registrationId, parts: await getParticipants(db, res.registrationId) };
  }

  it("lists everybody who may come in (registrants and guests) by full name with status, never email or ticket codes", async () => {
    const fam = await family(3);
    await addGroup("Komunitas Uji", "Ahmad Fauzi");
    const pending = await registerOnline(db, event, input(), { now: T0, ignoreWindow: true });
    if (pending.kind !== "pending_membership") throw new Error(pending.kind);
    const s = await scanner();
    await admitParticipants(db, event, s, { participantIds: [fam.parts[0].id], requestId: "req-search-1" }, DOOR);

    const groups = await listAllForScanner(db, event.id);
    expect(groups.map((g) => g.org).sort()).toEqual(["Komunitas Uji", fam.data.registrantName].sort());
    const g = groups.find((x) => x.org === fam.data.registrantName)!;
    expect(g.kind).toBe("all");
    expect(g.members.map((m) => m.name)).toEqual(fam.parts.map((p) => p.full_name));
    expect(g.members[0].insideAt).toBe(DOOR.toISOString());
    expect(g.members[1].insideAt).toBeNull();
    const json = JSON.stringify(groups);
    expect(json).not.toContain(fam.data.email);
    expect(json).not.toContain("+3161");
    for (const p of fam.parts) expect(json).not.toContain(p.qr_token!);
    expect(matchGuests(groups, fam.parts[2].full_name)[0].members.map((m) => m.id)).toEqual([fam.parts[2].id]);
  });

  it("the lead checks in family members missed at another lane, even when the scanned one is inside and before the gate", async () => {
    const fam = await family(3);
    const s = await scanner();
    await admitParticipants(db, event, s, { participantIds: [fam.parts[0].id], requestId: "req-search-2" }, DOOR);
    // The red already_in screen: the scanner could not admit the rest of the family from here.
    expect(await lookupTicket(db, event, s, fam.parts[0].qr_token!, at(120_000))).toMatchObject({ verdict: "red", reason: "already_in" });

    const lead = await scanner("lead");
    const rest = [fam.parts[1].id, fam.parts[2].id];
    const res = await admitParticipants(db, event, lead, { participantIds: rest, requestId: "req-manual-1", manual: true }, EARLY);
    expect(res.ok && res.items.map((i) => i.status)).toEqual(["admitted", "admitted"]);
    const log = await db
      .prepare("SELECT action, reason, scanner_id FROM checkin_log WHERE request_id = 'req-manual-1' ORDER BY id")
      .all<{ action: string; reason: string; scanner_id: number }>();
    expect(log.results).toEqual(rest.map(() => ({ action: "admin_admit", reason: "manual", scanner_id: lead.id })));
    const parts = await getParticipants(db, fam.id);
    expect(parts.every((p) => p.checked_in_at)).toBe(true);
    expect(parts[1].checked_in_by).toBe(`scanner:${lead.id}`);

    // A retry with the same request id (lost response) is not a duplicate; a new tap on someone inside is.
    const retry = await admitParticipants(db, event, lead, { participantIds: rest, requestId: "req-manual-1", manual: true }, EARLY);
    expect(retry.ok && retry.items.map((i) => i.status)).toEqual(["admitted", "admitted"]);
    const again = await admitParticipants(db, event, lead, { participantIds: [rest[0]], requestId: "req-manual-2", manual: true }, EARLY);
    expect(again.ok && again.items[0].status).toBe("duplicate");

    // Undo from the toast works for the lead's manual entry.
    expect(await undoCheckin(db, event, lead, rest[0], EARLY)).toEqual({ ok: true });
  });

  it("manual is a lead power: from a plain scanner it is a normal admit that follows the gate; other rules still apply to the lead", async () => {
    const fam = await family(2);
    const s = await scanner();
    const res = await admitParticipants(db, event, s, { participantIds: [fam.parts[1].id], requestId: "req-manual-3", manual: true }, EARLY);
    expect(res.ok && res.items[0]).toMatchObject({ status: "blocked", reason: "gate_before" });

    await db.prepare("UPDATE events SET checkin_enabled = 0").run();
    event = (await db.prepare("SELECT * FROM events LIMIT 1").first<EventRow>())!;
    const lead = await scanner("lead");
    const off = await admitParticipants(db, event, lead, { participantIds: [fam.parts[1].id], requestId: "req-manual-4", manual: true }, DOOR);
    expect(off.ok && off.items[0]).toMatchObject({ status: "blocked", reason: "checkin_off" });
  });
});

function at(ms: number) {
  return new Date(DOOR.getTime() + ms);
}
