import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getParticipants, getRegistration, type EventRow } from "../app/lib/db.server";
import { deliverEmail } from "../app/lib/email/send.server";
import { TICKET_TOKEN_PATTERN } from "../app/lib/ids";
import { convertMemberToNonMember, rejectMembership, setMembershipVerified } from "../app/lib/payments.server";
import { quotaSummary, registerOnline } from "../app/lib/registration.server";
import { T0, emailCfg, hours, input, resetDb, startDb } from "./helpers";

let db: D1Database;
let dispose: () => Promise<void>;
let event: EventRow;

beforeAll(async () => {
  ({ db, dispose } = await startDb());
});
afterAll(async () => dispose?.());

const opts = (now = T0) => ({ now, ignoreWindow: true });
async function setPrice(cents: number) {
  await db.prepare("UPDATE events SET price_non_member_cents = ?").bind(cents).run();
  event = (await db.prepare("SELECT * FROM events").first<EventRow>())!;
}
async function member(people = 2) {
  const res = await registerOnline(db, event, input({ people, membership: "Ya" }), opts());
  if (res.kind !== "pending_membership") throw new Error(res.kind);
  return res.registrationId;
}

describe("accept a member claim as non-member (free event)", () => {
  beforeEach(async () => {
    event = await resetDb(db);
    await setPrice(0);
  });

  it("moves the registration to the non-member group, issues tickets, queues the QR email and audits it", async () => {
    const id = await member(3);
    expect((await quotaSummary(db, event, T0)).member.used).toBe(3);
    const res = await convertMemberToNonMember(db, id, "admin@test", hours(1));
    expect(res.ok).toBe(true);

    expect(await getRegistration(db, id)).toMatchObject({
      is_member: 0,
      status: "accepted",
      payment_status: "free",
      converted_by: "admin@test",
      payment_code: null,
      pay_deadline: null,
    });
    const people = await getParticipants(db, id);
    expect(people.every((p) => p.status === "accepted" && TICKET_TOKEN_PATTERN.test(p.qr_token ?? ""))).toBe(true);
    const q = await quotaSummary(db, event, hours(1));
    expect(q.member.used).toBe(0); // member seat released
    expect(q.nonMember.used).toBe(3); // dewasa + remaja + dewasa
    const kinds = await db.prepare("SELECT kind, status FROM email_log WHERE registration_id = ? ORDER BY kind").bind(id).all<{ kind: string; status: string }>();
    expect(kinds.results).toContainEqual({ kind: "confirmation", status: "pending" });
    const audit = await db.prepare("SELECT action, detail FROM audit_log WHERE target = ?").bind(id).all<{ action: string; detail: string }>();
    expect(audit.results.map((a) => a.action)).toContain("membership.convert");
    expect(JSON.stringify(audit.results)).not.toContain("Peserta Uji");
  });

  it("the QR email says it is accepted as non-member, explains why, and the subject is marked", async () => {
    const id = await member(2);
    await convertMemberToNonMember(db, id, "admin@test", hours(1));
    expect((await deliverEmail(db, emailCfg, id, "confirmation", { now: hours(2) })).ok).toBe(true);
    const mail = await db.prepare("SELECT subject, html FROM dev_outbox WHERE registration_id = ?").bind(id).first<{ subject: string; html: string }>();
    expect(mail!.subject).toContain("(sebagai Non-anggota)");
    expect(mail!.subject).not.toContain("Pembaruan");
    expect(mail!.html).toContain("DITERIMA sebagai non-anggota");
    expect(mail!.html).toContain("belum dapat kami validasi");
    expect(mail!.html).toContain("Non-anggota");
    expect(mail!.html).not.toContain("Keanggotaan Anda telah divalidasi");
  });

  it("refuses a paid event", async () => {
    await setPrice(1000);
    const id = await member(1);
    const res = await convertMemberToNonMember(db, id, "admin@test", hours(1));
    expect(res.ok).toBe(false);
    expect(await getRegistration(db, id)).toMatchObject({ is_member: 1, status: "pending_membership" });
  });

  it("refuses when the non-member quota cannot hold all seats, accepts when it fits exactly", async () => {
    await db.prepare("UPDATE events SET quota_non_member = 3").run();
    event = (await db.prepare("SELECT * FROM events").first<EventRow>())!;
    const filler = await registerOnline(db, event, input({ people: 1, membership: "Tidak" }), opts()); // 1 seat
    expect(filler.kind).toBe("accepted");
    const big = await member(3); // 3 seats, only 2 left
    const no = await convertMemberToNonMember(db, big, "admin@test", hours(1));
    expect(no.ok).toBe(false);
    expect(no.message).toContain("Kuota non-anggota tidak cukup");
    expect(await getRegistration(db, big)).toMatchObject({ is_member: 1, status: "pending_membership" });
    expect((await getParticipants(db, big)).every((p) => p.qr_token === null)).toBe(true);

    const small = await member(2); // 2 seats = exactly what is left
    expect((await convertMemberToNonMember(db, small, "admin@test", hours(1))).ok).toBe(true);
    expect((await quotaSummary(db, event, hours(1))).nonMember.remaining).toBe(0);
  });

  it("is a one-time action: a second click, or a validated / non-pending registration, is refused", async () => {
    const id = await member(1);
    expect((await convertMemberToNonMember(db, id, "admin@test", hours(1))).ok).toBe(true);
    expect((await convertMemberToNonMember(db, id, "admin@test", hours(2))).ok).toBe(false);

    const v = await member(1);
    await setMembershipVerified(db, v, "admin@test", true, hours(1));
    expect((await convertMemberToNonMember(db, v, "admin@test", hours(2))).ok).toBe(false);
    expect(await getRegistration(db, v)).toMatchObject({ is_member: 1 });
  });

  it("a concurrent self-edit (edit_rev changed) makes the conversion a no-op", async () => {
    const id = await member(1);
    // simulate: the admin read the registration, then the registrant edited it before the batch ran
    const real = db.prepare.bind(db);
    let bumped = false;
    const wrapped = new Proxy(db, {
      get(t, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (!bumped) {
              bumped = true;
              await db.prepare("UPDATE registrations SET edit_rev = 'other' WHERE id = ?").bind(id).run();
            }
            return t.batch(stmts);
          };
        }
        if (prop === "prepare") return real;
        const v = (t as never)[prop];
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as D1Database;
    const res = await convertMemberToNonMember(wrapped, id, "admin@test", hours(1));
    expect(res.ok).toBe(false);
    expect(await getRegistration(db, id)).toMatchObject({ is_member: 1, status: "pending_membership" });
    expect((await getParticipants(db, id)).every((p) => p.qr_token === null && p.status === "pending_membership")).toBe(true);
  });
});

describe("accept a REJECTED member claim as non-member (free event)", () => {
  beforeEach(async () => {
    event = await resetDb(db);
    await setPrice(0);
  });

  async function rejected(people = 2, email?: string) {
    const res = await registerOnline(db, event, input({ people, membership: "Ya", ...(email ? { email } : {}) }), opts());
    if (res.kind !== "pending_membership") throw new Error(res.kind);
    expect((await rejectMembership(db, res.registrationId, "admin@test", hours(1))).ok).toBe(true);
    return res.registrationId;
  }

  it("revives it as an accepted non-member with new ticket codes and a marked QR email", async () => {
    const id = await rejected(3);
    expect((await quotaSummary(db, event, hours(1))).nonMember.used).toBe(0); // the seat was released
    const res = await convertMemberToNonMember(db, id, "admin@test", hours(2));
    expect(res.ok).toBe(true);
    expect(await getRegistration(db, id)).toMatchObject({ is_member: 0, status: "accepted", payment_status: "free", converted_by: "admin@test" });
    const people = await getParticipants(db, id);
    expect(people.every((p) => p.status === "accepted" && TICKET_TOKEN_PATTERN.test(p.qr_token ?? ""))).toBe(true);
    expect((await quotaSummary(db, event, hours(2))).nonMember.used).toBe(3);
    const audit = await db.prepare("SELECT detail FROM audit_log WHERE target = ? AND action = 'membership.convert'").bind(id).first<{ detail: string }>();
    expect(JSON.parse(audit!.detail)).toMatchObject({ from: "rejected_membership" });
    expect((await deliverEmail(db, emailCfg, id, "confirmation", { now: hours(3) })).ok).toBe(true);
    const mail = await db.prepare("SELECT subject, html FROM dev_outbox WHERE registration_id = ?").bind(id).first<{ subject: string; html: string }>();
    expect(mail!.subject).toContain("(sebagai Non-anggota)");
    expect(mail!.html).toContain("DITERIMA sebagai non-anggota");
  });

  it("refuses when the email was taken by another active registration meanwhile", async () => {
    const id = await rejected(1, "taken@example.com");
    const other = await registerOnline(db, event, input({ people: 1, membership: "Ya", email: "taken@example.com" }), opts(hours(2)));
    expect(other.kind).toBe("pending_membership");
    const res = await convertMemberToNonMember(db, id, "admin@test", hours(3));
    expect(res.ok).toBe(false);
    expect(res.message).toContain("Email ini sudah dipakai");
    expect(await getRegistration(db, id)).toMatchObject({ is_member: 1, status: "rejected_membership" });
  });

  it("refuses when the non-member quota was filled meanwhile, and on a paid event", async () => {
    const id = await rejected(2);
    await db.prepare("UPDATE events SET quota_non_member = 1").run();
    event = (await db.prepare("SELECT * FROM events").first<EventRow>())!;
    const no = await convertMemberToNonMember(db, id, "admin@test", hours(2));
    expect(no.ok).toBe(false);
    expect(no.message).toContain("Kuota non-anggota tidak cukup");
    await db.prepare("UPDATE events SET quota_non_member = 150").run();
    await setPrice(500);
    expect((await convertMemberToNonMember(db, id, "admin@test", hours(2))).ok).toBe(false);
    expect(await getRegistration(db, id)).toMatchObject({ is_member: 1, status: "rejected_membership" });
    expect((await getParticipants(db, id)).every((p) => p.status === "rejected" && p.qr_token === null)).toBe(true);
  });
});
