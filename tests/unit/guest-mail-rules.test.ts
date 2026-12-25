/** Whether a queued mail to a guest is still true, and when it is given up. */
import { describe, expect, it } from "vitest";
import { givenUpAt, type GuestMailKind } from "@/lib/events/mail/guest-kinds";
import { guestMailForChange, holdUntilLinkIsSent } from "@/lib/events/mail/guest-queue";
import { decide, type EarlierMail } from "@/lib/events/mail/guest-rules";

const A = "2030-05-10T18:00";
const B = "2030-05-11T19:00";
const C = "2030-05-12T20:00";
const QUEUED = new Date("2030-05-01T10:00:00Z");
const minutes = (n: number) => new Date(QUEUED.getTime() + n * 60_000);

const mail = (kind: GuestMailKind, about: string, extra: { previous?: string; again?: boolean } = {}) => ({
  kind,
  about,
  createdAt: QUEUED,
  ...extra,
});
const sent = (kind: GuestMailKind, about: string, processedAt = minutes(-60)): EarlierMail => ({ kind, about, status: "sent", processedAt });
const dropped = (kind: GuestMailKind, about: string): EarlierMail => ({ kind, about, status: "skipped", processedAt: minutes(5) });

describe("a mail that waited", () => {
  it("is dropped when the booking changed its state meanwhile", () => {
    const cancelled = { status: "cancelled", about: A };
    for (const kind of ["reservation.confirmed", "reservation.received", "reservation.changed", "reservation.reminder", "reservation.verify"] as const) {
      expect(decide(mail(kind, A), cancelled, [])).toEqual({ send: false, reason: "outdated" });
    }
    expect(decide(mail("reservation.cancelled", A), cancelled, [])).toEqual({ send: true });
    expect(decide(mail("reservation.cancelled", A), { status: "confirmed", about: A }, [])).toMatchObject({ send: false });
  });

  it("a reminder is about one visit; a confirmation says what is true now", () => {
    const moved = { status: "confirmed", about: B };
    expect(decide(mail("reservation.reminder", A), moved, [])).toMatchObject({ send: false, reason: "outdated" });
    expect(decide(mail("reservation.confirmed", A), moved, [])).toEqual({ send: true });
  });

  it("the link to confirm goes out only while the guest has to confirm, the others not until then", () => {
    const waiting = { status: "pending", about: A, awaitingGuest: true };
    const open = { status: "pending", about: A };
    expect(decide(mail("reservation.verify", A), waiting, [])).toEqual({ send: true });
    expect(decide(mail("reservation.verify", A), open, [])).toMatchObject({ send: false });
    expect(decide(mail("reservation.unanswered", A), waiting, [])).toMatchObject({ send: false });
    expect(decide(mail("reservation.unanswered", A), open, [])).toEqual({ send: true });
  });

  it("the receipt and the reminder of a request are over with the yes, also while the payment is missing", () => {
    const accepted = { status: "pending", about: A, awaitingPayment: true };
    expect(decide(mail("reservation.received", A), accepted, [])).toEqual({ send: false, reason: "outdated" });
    expect(decide(mail("reservation.unanswered", A), accepted, [])).toEqual({ send: false, reason: "outdated" });
    expect(decide(mail("reservation.invited", A), accepted, [])).toEqual({ send: true });
  });
});

describe("a changed time", () => {
  const now = (about: string) => ({ status: "confirmed", about });

  it("names the time the guest knew", () => {
    expect(decide(mail("reservation.changed", B, { previous: A }), now(B), [sent("reservation.confirmed", A)])).toEqual({
      send: true,
      previous: A,
    });
  });

  it("is not said twice when the confirmation left after the change and named the new time", () => {
    const history = [sent("reservation.confirmed", B, minutes(3))];
    expect(decide(mail("reservation.changed", B, { previous: A }), now(B), history)).toEqual({ send: false, reason: "told" });
  });

  it("moved twice while no mail got through: one mail, from the first time to the last", () => {
    // A to B to C: the first mail already says C.
    expect(decide(mail("reservation.changed", B, { previous: A }), now(C), [sent("reservation.confirmed", A)])).toEqual({
      send: true,
      previous: A,
    });
    const history = [sent("reservation.confirmed", A), sent("reservation.changed", C, minutes(3))];
    expect(decide(mail("reservation.changed", C, { previous: B }), now(C), history)).toMatchObject({ send: false, reason: "told" });
  });

  it("moved away and back while no mail got through: none", () => {
    expect(decide(mail("reservation.changed", B, { previous: A }), now(A), [sent("reservation.confirmed", A)])).toMatchObject({ send: false });
    const history = [sent("reservation.confirmed", A), dropped("reservation.changed", B)];
    expect(decide(mail("reservation.changed", A, { previous: B }), now(A), history)).toMatchObject({ send: false, reason: "told" });
  });

  it("staff moved it silently before: the time staff see is the time before", () => {
    // Told A, moved to B without a mail (the guest was called), then back to A with one.
    expect(decide(mail("reservation.changed", A, { previous: B }), now(A), [sent("reservation.confirmed", A)])).toEqual({
      send: true,
      previous: B,
    });
  });
});

describe("a yes or a no that is taken back", () => {
  const open = { status: "pending", about: A };
  it("needs no mail when the first one never left", () => {
    expect(decide(mail("reservation.unconfirmed", A), open, [dropped("reservation.confirmed", A)])).toMatchObject({ send: false });
    expect(decide(mail("reservation.reopened", A), open, [dropped("reservation.declined", A)])).toMatchObject({ send: false });
  });
  it("is said when it did, or when nothing is known about it", () => {
    expect(decide(mail("reservation.unconfirmed", A), open, [sent("reservation.confirmed", A)])).toEqual({ send: true });
    expect(decide(mail("reservation.reopened", A), open, [])).toEqual({ send: true });
  });
  it("confirmed, taken back, confirmed: a second confirmation only if the mail in between left", () => {
    const confirmed = { status: "confirmed", about: A };
    const again = mail("reservation.confirmed", A);
    expect(decide(again, confirmed, [sent("reservation.confirmed", A), dropped("reservation.unconfirmed", A)])).toMatchObject({ send: false });
    expect(decide(again, confirmed, [sent("reservation.confirmed", A), sent("reservation.unconfirmed", A)])).toEqual({ send: true });
    // Asked for again: always.
    expect(
      decide(mail("reservation.confirmed", A, { again: true }), confirmed, [sent("reservation.confirmed", A), dropped("reservation.unconfirmed", A)]),
    ).toEqual({ send: true });
  });
});

describe("which mail a change causes", () => {
  const r = (status: string, date = "2030-05-10", time = "18:00:00") =>
    ({ status, date, time }) as Parameters<typeof guestMailForChange>[0];
  it.each([
    ["pending", "confirmed", "confirmed"],
    ["cancelled", "confirmed", "confirmed"],
    ["pending", "cancelled", "declined"],
    ["confirmed", "cancelled", "cancelled"],
    ["cancelled", "pending", "reopened"],
    ["confirmed", "pending", "unconfirmed"],
    ["confirmed", "seated", null],
    ["seated", "confirmed", null],
    ["confirmed", "no_show", null],
  ])("%s to %s: %s", (from, to, expected) => {
    expect(guestMailForChange(r(from), r(to))).toBe(expected);
  });
  it("another time only while the visit is ahead", () => {
    expect(guestMailForChange(r("confirmed"), r("confirmed", "2030-05-10", "19:00"))).toBe("changed");
    expect(guestMailForChange(r("confirmed"), r("confirmed", "2030-05-10", "18:00"))).toBeNull();
    expect(guestMailForChange(r("completed"), r("completed", "2030-05-11"))).toBeNull();
  });
});

describe("how long a mail is tried", () => {
  const now = new Date("2030-05-10T10:00:00Z");
  const visit = (hours: number) => new Date(now.getTime() + hours * 3_600_000);
  const hours = (kind: GuestMailKind, v: Date | null) => (givenUpAt(kind, v, now).getTime() - now.getTime()) / 3_600_000;
  it("a sign-in link a quarter of an hour, a reminder until the visit, the rest two days at most", () => {
    expect(hours("account.link", null)).toBe(0.25);
    expect(hours("links.requested", null)).toBe(0.25);
    expect(hours("account.password", null)).toBe(0.25);
    expect(hours("account.password_changed", null)).toBe(48);
    expect(hours("reservation.reminder", visit(24))).toBe(24);
    expect(hours("reservation.verify", visit(100))).toBe(24);
    expect(hours("reservation.confirmed", visit(100))).toBe(48);
    expect(hours("reservation.confirmed", visit(5))).toBe(5);
    // Cancelled when the visit is about to begin, or has begun.
    expect(hours("reservation.cancelled", visit(0.1))).toBe(1);
    expect(hours("reservation.cancelled", visit(-2))).toBe(1);
  });
});

describe("the table held for a guest who has no link yet", () => {
  it("is held for a day at most, and not beyond the start of the visit", () => {
    const now = new Date("2030-05-10T10:00:00Z"); // 12:00 in Berlin
    const hours = (date: string, time: string) =>
      (holdUntilLinkIsSent({ date, time }, now).getTime() - now.getTime()) / 3_600_000;
    expect(hours("2030-06-10", "18:00:00")).toBe(24);
    expect(hours("2030-05-10", "17:00:00")).toBe(5);
    // Never shorter than the half hour every guest gets.
    expect(hours("2030-05-10", "12:10:00")).toBe(0.5);
  });
});
