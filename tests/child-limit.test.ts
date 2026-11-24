import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { handleAdminIntent } from "../app/lib/admin-actions.server";
import type { AppEnv } from "../app/lib/config.server";
import { childrenUsed, getParticipants, getRegistration, type EventRow } from "../app/lib/db.server";
import { planningStats } from "../app/lib/demography.server";
import { rulesSection } from "../app/lib/email/templates";
import { updateChildLimit, updateQuotas } from "../app/lib/events.server";
import { AGE_GROUPS, CHILD_AGE_GROUPS, MAX_QUOTA, QUOTA_AGE_GROUPS, childCount, seatCount } from "../app/lib/format";
import { runDeadlineJob } from "../app/lib/jobs.server";
import { confirmPayment, convertMemberToNonMember, deleteRegistration, rejectMembership, setMembershipVerified } from "../app/lib/payments.server";
import { publicChildrenLeft, quotaSummary, registerOnline } from "../app/lib/registration.server";
import { CHILD_QUOTA_FULL, childQuotaMessage, registrationRules } from "../app/lib/rules";
import { cancelOwnRegistration, updateOwnRegistration } from "../app/lib/self-service.server";
import { childLimitErrors, type SelfEditInput } from "../app/lib/validation";
import { T0, emailCfg, hours, input, resetDb, startDb } from "./helpers";

type Age = (typeof AGE_GROUPS)[number];

let db: D1Database;
let dispose: () => Promise<void>;
let event: EventRow;

beforeAll(async () => {
  ({ db, dispose } = await startDb());
});
afterAll(async () => dispose?.());

async function setEvent(sets: string, ...binds: unknown[]) {
  await db.prepare(`UPDATE events SET ${sets}`).bind(...binds).run();
  event = (await db.prepare("SELECT * FROM events LIMIT 1").first<EventRow>())!;
}
const limitTo = (n: number | null) => setEvent("quota_children = ?", n);
const used = (now = T0) => childrenUsed(db, event.id, now.toISOString());
const opts = (now = T0) => ({ now, ignoreWindow: true });
const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

/** A family: dewasa registrant + the given age groups. */
function family(ages: Age[], over: Parameters<typeof input>[0] = {}) {
  const data = input({ people: ages.length + 1, ...over });
  data.participants.forEach((p, i) => (p.ageGroup = i === 0 ? "dewasa" : ages[i - 1]));
  return data;
}
const register = (ages: Age[], over: Parameters<typeof input>[0] = {}, now = T0) => registerOnline(db, event, family(ages, over), opts(now));
async function registered(ages: Age[], over: Parameters<typeof input>[0] = {}, now = T0) {
  const data = family(ages, over);
  const res = await registerOnline(db, event, data, opts(now));
  if (!("registrationId" in res) || res.kind === "rejected_quota") throw new Error(res.kind);
  return { id: res.registrationId, email: data.email };
}
async function currentEdit(id: string): Promise<SelfEditInput> {
  const reg = (await getRegistration(db, id))!;
  const people = await getParticipants(db, id);
  return {
    registrantName: reg.registrant_name,
    whatsapp: reg.whatsapp!,
    participants: people.map((p) => ({ id: p.id, name: p.full_name, gender: p.gender!, ageGroup: p.age_group })),
  };
}

beforeEach(async () => {
  event = await resetDb(db);
  await setEvent("price_non_member_cents = 500, self_add_allowed = 0, registration_closes_at = '2026-11-27T22:59:00.000Z', status = 'open'");
});

describe("what counts as balita + anak", () => {
  it("every age group is either a seat or a child (people - seats relies on it)", () => {
    expect([...CHILD_AGE_GROUPS, ...QUOTA_AGE_GROUPS].sort()).toEqual([...AGE_GROUPS].sort());
    expect(CHILD_AGE_GROUPS.some((g) => QUOTA_AGE_GROUPS.includes(g))).toBe(false);
    const people = AGE_GROUPS.map((ageGroup) => ({ ageGroup }));
    expect(childCount(people) + seatCount(people)).toBe(people.length);
  });

  it("the derived number equals the balita/anak rows after register, edit, convert, reject and delete", async () => {
    await setEvent("price_non_member_cents = 0, self_add_allowed = 1");
    const same = async () => {
      const rows = await db
        .prepare(
          `SELECT COUNT(*) AS n FROM participants p JOIN registrations r ON r.id = p.registration_id
           WHERE p.age_group IN ('balita', 'anak') AND r.status IN ('accepted', 'pending_membership')`,
        )
        .first<{ n: number }>();
      expect(await used()).toBe(rows!.n);
      return rows!.n;
    };
    const a = await registered(["balita", "anak", "remaja"]);
    const b = await registered(["anak"], { membership: "Tidak" });
    const c = await registered(["balita", "balita"]);
    expect(await same()).toBe(5);
    const edit = await currentEdit(b.id);
    edit.participants.push({ name: "Bayi", gender: "perempuan", ageGroup: "balita" });
    expect((await updateOwnRegistration(db, event, b.email, "", edit, { now: T0 })).ok).toBe(true);
    expect(await same()).toBe(6);
    expect((await convertMemberToNonMember(db, a.id, "admin@test", T0)).ok).toBe(true);
    expect(await same()).toBe(6); // event-wide: moving group changes nothing
    await rejectMembership(db, c.id, "admin@test", T0);
    expect(await same()).toBe(4);
    await deleteRegistration(db, b.id, "admin@test", T0);
    expect(await same()).toBe(2);
  });

  it("members and non-members share the limit; manual registrations do not count", async () => {
    await limitTo(2);
    await registered(["balita"]);
    await registered(["anak"], { membership: "Tidak" });
    expect(await used()).toBe(2);
    expect(await register(["anak"])).toMatchObject({ kind: "children_full", left: 0, children: 1 });
    expect(await register(["balita"], { membership: "Tidak" })).toMatchObject({ kind: "children_full" });
    await db.prepare("UPDATE registrations SET source = 'manual' WHERE is_member = 1").run();
    expect(await used()).toBe(1);
  });
});

describe("public registration", () => {
  it("the column defaults to no limit, and then nothing is ever refused for children", async () => {
    expect(event.quota_children).toBeNull();
    for (let i = 0; i < 3; i++) expect((await register(["balita", "anak", "anak", "balita"])).kind).toBe("pending_membership");
    expect((await quotaSummary(db, event, T0)).children).toEqual({ quota: null, used: 12, remaining: null });
  });

  it("accepts an exact fit, refuses one too many as a whole and records nothing (no row, participant, email or ticket)", async () => {
    await limitTo(3);
    await registered(["balita", "anak"]);
    const before = [await count("registrations"), await count("participants"), await count("email_log")];
    expect(await register(["balita", "anak"])).toEqual({ kind: "children_full", left: 1, children: 2 });
    expect([await count("registrations"), await count("participants"), await count("email_log")]).toEqual(before);
    expect((await register(["anak"])).kind).toBe("pending_membership");
    expect((await quotaSummary(db, event, T0)).children).toEqual({ quota: 3, used: 3, remaining: 0 });
  });

  it("full, or limit 0: remaja and dewasa still register", async () => {
    await limitTo(0);
    expect(await register(["balita"])).toMatchObject({ kind: "children_full", left: 0 });
    expect((await register(["remaja", "dewasa"])).kind).toBe("pending_membership");
    expect((await register([], { membership: "Tidak" })).kind).toBe("pending_payment");
    expect((await quotaSummary(db, event, T0)).member.used).toBe(3); // seats are untouched by the child limit
  });

  it("free event: a non-member with children gets no ticket when it does not fit", async () => {
    await setEvent("price_non_member_cents = 0, quota_children = 1");
    expect((await register(["anak", "balita"], { membership: "Tidak" })).kind).toBe("children_full");
    expect(await count("participants")).toBe(0);
    expect(await register(["anak"], { membership: "Tidak" })).toMatchObject({ kind: "accepted" });
  });

  it("the same form (same key) goes through once the children are removed", async () => {
    await limitTo(0);
    const data = family(["anak"], { idempotencyKey: crypto.randomUUID() });
    expect((await registerOnline(db, event, data, opts())).kind).toBe("children_full");
    expect((await registerOnline(db, event, { ...data, participants: data.participants.slice(0, 1) }, opts())).kind).toBe("pending_membership");
  });

  it("when the seats are short too, it stays the ordinary quota refusal", async () => {
    event = await resetDb(db, { member: 1 });
    await limitTo(0);
    expect(await register(["dewasa", "anak"])).toMatchObject({ kind: "rejected_quota", remaining: 1, seats: 2 });
  });

  it("two families racing for the last place: exactly one wins", async () => {
    await limitTo(1);
    const results = await Promise.all([register(["balita"]), register(["anak"], { membership: "Tidak" }), register(["balita"]), register(["anak"])]);
    expect(results.filter((r) => r.kind === "children_full")).toHaveLength(3);
    expect(await used()).toBe(1);
  });

  it("the SQL refuses even when the event row was read before the limit was set", async () => {
    const stale = event;
    await limitTo(0);
    expect((await registerOnline(db, stale, family(["anak"]), opts())).kind).toBe("children_full");
  });
});

describe("places are freed by themselves", () => {
  it("rejection, cancellation and deletion", async () => {
    await limitTo(3);
    const a = await registered(["balita"]);
    const b = await registered(["anak"]);
    const c = await registered(["anak"]);
    expect((await register(["anak"])).kind).toBe("children_full");
    expect((await rejectMembership(db, a.id, "admin@test", T0)).ok).toBe(true);
    expect(await used()).toBe(2);
    expect((await cancelOwnRegistration(db, event, b.email, "", { now: T0 })).ok).toBe(true);
    expect(await used()).toBe(1);
    expect((await deleteRegistration(db, c.id, "admin@test", T0)).ok).toBe(true);
    expect(await used()).toBe(0);
    expect((await register(["anak", "balita", "anak"])).kind).toBe("pending_membership");
  });

  it("an unpaid registration holds its places until the deadline, also before the cron runs", async () => {
    await limitTo(1);
    await registered(["anak"], { membership: "Tidak" });
    expect((await register(["anak"], {}, hours(1))).kind).toBe("children_full");
    expect(await used(hours(7))).toBe(0);
    expect((await register(["anak"], {}, hours(7))).kind).toBe("pending_membership");
    await runDeadlineJob(db, emailCfg, hours(7));
    expect(await used(hours(7))).toBe(1);
  });

  it("confirming a payment or validating a pending member never changes the number", async () => {
    await limitTo(2);
    const paid = await registered(["anak"], { membership: "Tidak" });
    const member = await registered(["balita"]);
    expect((await confirmPayment(db, paid.id, "admin@test", hours(1))).ok).toBe(true);
    expect((await setMembershipVerified(db, member.id, "admin@test", true, hours(1))).ok).toBe(true);
    expect(await used(hours(1))).toBe(2);
  });
});

describe("Pendaftaran Saya", () => {
  it("changing an adult or teen into a child needs a place; the message is the committee's text", async () => {
    await limitTo(1);
    const a = await registered(["anak"]);
    const b = await registered(["remaja"]);
    const edit = await currentEdit(b.id);
    edit.participants[1].ageGroup = "anak";
    expect(await updateOwnRegistration(db, event, b.email, "", edit, { now: T0 })).toEqual({
      ok: false,
      reason: "children_quota",
      message: CHILD_QUOTA_FULL,
      childrenLeft: 0,
    });
    expect((await getRegistration(db, b.id))!).toMatchObject({ seats: 2, edit_rev: null });
    expect((await getParticipants(db, b.id))[1].age_group).toBe("remaja");
    // freeing a place elsewhere makes the very same edit possible
    expect((await cancelOwnRegistration(db, event, a.email, "", { now: T0 })).ok).toBe(true);
    expect((await updateOwnRegistration(db, event, b.email, "", edit, { now: T0 })).ok).toBe(true);
    expect(await used()).toBe(1);
  });

  it("own children keep their place when full: rename, balita <-> anak, remove, child to remaja", async () => {
    await limitTo(2);
    const a = await registered(["balita", "anak"]);
    let edit = await currentEdit(a.id);
    edit.participants[1] = { ...edit.participants[1], ageGroup: "anak", name: "Nama Baru" };
    edit.participants[2].ageGroup = "balita";
    expect((await updateOwnRegistration(db, event, a.email, "", edit, { now: T0 })).ok).toBe(true);
    edit = await currentEdit(a.id);
    edit.participants[2].ageGroup = "remaja";
    const rev = (await getRegistration(db, a.id))!.edit_rev!;
    expect((await updateOwnRegistration(db, event, a.email, rev, edit, { now: T0 })).ok).toBe(true);
    expect(await used()).toBe(1);
    edit = await currentEdit(a.id);
    edit.participants.splice(1, 1);
    const rev2 = (await getRegistration(db, a.id))!.edit_rev!;
    expect((await updateOwnRegistration(db, event, a.email, rev2, edit, { now: T0 })).ok).toBe(true);
    expect(await used()).toBe(0);
  });

  it("adding a child (switch on) is checked, adding a teen is not", async () => {
    await setEvent("quota_children = 1, self_add_allowed = 1");
    await registered(["anak"]);
    const b = await registered([]);
    const edit = await currentEdit(b.id);
    edit.participants.push({ name: "Bayi", gender: "perempuan", ageGroup: "balita" });
    expect(await updateOwnRegistration(db, event, b.email, "", edit, { now: T0 })).toMatchObject({ ok: false, reason: "children_quota" });
    edit.participants[1].ageGroup = "remaja";
    expect((await updateOwnRegistration(db, event, b.email, "", edit, { now: T0 })).ok).toBe(true);
  });

  it("partly fitting: refused with the number left", async () => {
    await limitTo(2);
    await registered(["anak"]);
    const b = await registered(["remaja", "remaja"]);
    const edit = await currentEdit(b.id);
    edit.participants[1].ageGroup = "anak";
    edit.participants[2].ageGroup = "anak";
    const res = await updateOwnRegistration(db, event, b.email, "", edit, { now: T0 });
    expect(res).toMatchObject({ ok: false, reason: "children_quota", childrenLeft: 1 });
    if (!res.ok) expect(res.message).toContain("tersisa 1, Anda menambah 2");
  });

  it("two edits racing for the last place: exactly one wins", async () => {
    await limitTo(1);
    const a = await registered(["remaja"]);
    const b = await registered(["remaja"]);
    const [ea, eb] = [await currentEdit(a.id), await currentEdit(b.id)];
    ea.participants[1].ageGroup = "anak";
    eb.participants[1].ageGroup = "balita";
    const res = await Promise.all([
      updateOwnRegistration(db, event, a.email, "", ea, { now: T0 }),
      updateOwnRegistration(db, event, b.email, "", eb, { now: T0 }),
    ]);
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    expect(await used()).toBe(1);
  });
});

describe("reviving a rejected registration must fit the limit", () => {
  async function rejectedWithChildren(ages: Age[]) {
    const r = await registered(ages);
    expect((await rejectMembership(db, r.id, "admin@test", hours(1))).ok).toBe(true);
    return r.id;
  }

  it("validate again: refused while full, works after the admin raises the limit", async () => {
    await limitTo(2);
    const id = await rejectedWithChildren(["balita", "anak"]);
    await registered(["anak"]);
    const no = await setMembershipVerified(db, id, "admin@test", true, hours(2));
    expect(no.ok).toBe(false);
    expect(no.message).toContain("tersisa 1, dibutuhkan 2");
    expect(no.message).toContain("Naikkan batas balita + anak terlebih dahulu");
    expect(await getRegistration(db, id)).toMatchObject({ status: "rejected_membership" });
    expect((await getParticipants(db, id)).every((p) => p.qr_token === null)).toBe(true);
    expect((await updateChildLimit(db, "admin@test", event.id, "3", hours(2))).ok).toBe(true);
    expect((await setMembershipVerified(db, id, "admin@test", true, hours(2))).ok).toBe(true);
    expect(await used(hours(2))).toBe(3);
  });

  it("accept as non-member: refused while full, and adults-only families are never blocked", async () => {
    await setEvent("price_non_member_cents = 0, quota_children = 1");
    const id = await rejectedWithChildren(["anak"]);
    const adults = await rejectedWithChildren(["remaja"]);
    await registered(["anak"]);
    const no = await convertMemberToNonMember(db, id, "admin@test", hours(2));
    expect(no.ok).toBe(false);
    expect(no.message).toContain("Naikkan batas");
    expect((await convertMemberToNonMember(db, adults, "admin@test", hours(2))).ok).toBe(true);
    await limitTo(2);
    expect((await convertMemberToNonMember(db, id, "admin@test", hours(2))).ok).toBe(true);
  });

  it("a PENDING member is accepted or converted at the full limit (the places are already held)", async () => {
    await setEvent("price_non_member_cents = 0, quota_children = 2");
    const a = await registered(["anak"]);
    const b = await registered(["balita"]);
    expect((await setMembershipVerified(db, a.id, "admin@test", true, hours(1))).ok).toBe(true);
    expect((await convertMemberToNonMember(db, b.id, "admin@test", hours(1))).ok).toBe(true);
    expect(await used(hours(1))).toBe(2);
  });
});

describe("admin setting", () => {
  it("never below the registered number (pending included), equal is fine, can be raised and cleared, audited", async () => {
    await registered(["balita", "anak"]);
    await registered(["anak"], { membership: "Tidak" });
    const low = await updateChildLimit(db, "a@x.nl", event.id, "2", T0);
    expect(low).toEqual({ ok: false, message: "Batas tidak boleh lebih kecil dari jumlah balita + anak yang sudah terdaftar (3)." });
    expect((await db.prepare("SELECT quota_children q FROM events").first<{ q: number | null }>())!.q).toBeNull();
    for (const v of ["3", "40", null, "3"] as const) {
      expect((await updateChildLimit(db, "a@x.nl", event.id, v, T0)).ok).toBe(true);
      expect((await db.prepare("SELECT quota_children q FROM events").first<{ q: number | null }>())!.q).toBe(v === null ? null : Number(v));
    }
    const log = await db.prepare("SELECT detail FROM audit_log WHERE action = 'event.child_limit' ORDER BY id").all<{ detail: string }>();
    expect(log.results.map((r) => JSON.parse(r.detail))).toEqual([
      { from: null, to: 3 },
      { from: 3, to: 40 },
      { from: 40, to: null },
      { from: null, to: 3 },
    ]);
    // the unpaid child's place expires: then 2 is allowed
    expect((await updateChildLimit(db, "a@x.nl", event.id, "2", hours(7))).ok).toBe(true);
  });

  it("refuses invalid input; an empty field with the switch on is never read as 'no limit'", async () => {
    for (const bad of ["", "  ", "-1", "1.5", "abc", String(MAX_QUOTA + 1), "99999"]) {
      expect((await updateChildLimit(db, "a@x.nl", event.id, bad, T0)).ok, JSON.stringify(bad)).toBe(false);
    }
    expect((await updateChildLimit(db, "a@x.nl", event.id, "0", T0)).ok).toBe(true); // nobody registered: no children at all
    await expect(db.prepare("UPDATE events SET quota_children = -1").run()).rejects.toThrow();
  });

  it("the admin action: switch on + number, switch on + empty, switch off", async () => {
    const env = { DB: db, DEFAULT_EVENT_SLUG: event.slug } as unknown as AppEnv;
    const post = (fields: Record<string, string>) => {
      const form = new FormData();
      for (const [k, v] of Object.entries({ intent: "save-child-limit", ...fields })) form.set(k, v);
      return handleAdminIntent(env, "a@x.nl", form);
    };
    const value = async () => (await db.prepare("SELECT quota_children q FROM events").first<{ q: number | null }>())!.q;
    expect((await post({ enabled: "1", childLimit: "25" })).ok).toBe(true);
    expect(await value()).toBe(25);
    expect((await post({ enabled: "1", childLimit: "" })).ok).toBe(false);
    expect((await post({ enabled: "1" })).ok).toBe(false);
    expect(await value()).toBe(25);
    expect((await post({ enabled: "0", childLimit: "25" })).ok).toBe(true);
    expect(await value()).toBeNull();
  });

  it("saving the seat quotas is independent of the child limit", async () => {
    await registered(["anak"]);
    await limitTo(1);
    expect((await updateQuotas(db, "a@x.nl", event.id, "50", "50", T0)).ok).toBe(true);
    expect((await db.prepare("SELECT quota_children q FROM events").first<{ q: number }>())!.q).toBe(1);
  });

  it("lowering the limit and a registration at the same moment can never end above the limit", async () => {
    await limitTo(5);
    await registered(["anak"]);
    await Promise.all([updateChildLimit(db, "a@x.nl", event.id, "1", T0), register(["anak"]), register(["balita"])]);
    const q = (await db.prepare("SELECT quota_children q FROM events").first<{ q: number }>())!.q;
    expect(await used()).toBeLessThanOrEqual(q);
  });

  it("the panitia dashboard carries the limit as numbers only", async () => {
    await limitTo(4);
    await registered(["anak"]);
    expect((await planningStats(db, event, T0)).quota.children).toEqual({ quota: 4, used: 1, remaining: 3 });
  });
});

describe("texts and the public number", () => {
  it("the warning is the committee's text, word for word", () => {
    expect(CHILD_QUOTA_FULL).toBe("Kuota balita + anak sudah penuh, registrasi hanya memungkinkan untuk remaja dan dewasa");
    expect(childQuotaMessage(0, 2)).toBe(CHILD_QUOTA_FULL);
    expect(childQuotaMessage(2, 3)).toContain("tersisa 2, pendaftaran Anda berisi 3");
    expect(childQuotaMessage(3, 3)).not.toContain("tersisa");
  });

  it("the rule appears on the form and in emails only when a limit is set", () => {
    const base = { maxFamily: 8, priceCents: 0, payWindowHours: 6 };
    expect(registrationRules({ ...base, childLimited: false }).some((r) => r.key === "children")).toBe(false);
    const rule = registrationRules({ ...base, childLimited: true }).find((r) => r.key === "children")!;
    expect(rule.parts.map((p) => (typeof p === "string" ? p : p.b)).join("")).toBe(
      "Demi kenyamanan balita, anak, dan jamaah masjid, jumlah balita dan anak dibatasi tersendiri. Bila kuotanya sudah penuh, pendaftaran hanya untuk remaja dan dewasa.",
    );
    expect(rulesSection({ ...event, quota_children: null })).not.toContain("dibatasi tersendiri");
    expect(rulesSection({ ...event, quota_children: 0 })).toContain("dibatasi tersendiri");
  });

  it("the public pages get at most the family maximum, never the real number", () => {
    expect(publicChildrenLeft(event, null)).toBeNull();
    expect(publicChildrenLeft(event, 0)).toBe(0);
    expect(publicChildrenLeft(event, 3)).toBe(3);
    expect(publicChildrenLeft(event, 120)).toBe(event.max_family);
  });

  it("the form marks only the balita/anak that do not fit", () => {
    const people = (["dewasa", "anak", "balita", "remaja", "anak"] as const).map((ageGroup) => ({ ageGroup }));
    expect(childLimitErrors(people, null)).toEqual({});
    expect(childLimitErrors(people, 3)).toEqual({});
    expect(Object.keys(childLimitErrors(people, 1))).toEqual(["participants.2.ageGroup", "participants.4.ageGroup"]);
    expect(Object.keys(childLimitErrors(people, 0))).toHaveLength(3);
  });
});
