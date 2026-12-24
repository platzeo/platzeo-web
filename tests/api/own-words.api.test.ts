/**
 * What restaurants write to their guests themselves: own texts in the mails
 * and the mail that asks for a review.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { testServerEnv } from "../../scripts/test-env.mjs";
import { login } from "../helpers/auth";
import { createOrg } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { auditOf } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { mailLink, mailsTo, toTestUrl, waitForMail } from "../helpers/mailpit";

// The links are made here and checked by the server.
process.env.AUTH_SECRET = String(testServerEnv().AUTH_SECRET);
const { REVIEW_NOTICE } = await import("@/lib/reviews/rules");
const { queueReviewMails } = await import("@/lib/reviews");
const { drainGuestMail } = await import("@/lib/events/mail/guest-drain");

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const DATE = addDaysStr(todayStr(), 5);

beforeAll(async () => {
  await resetDb();
}, 120_000);

async function house(name: string): Promise<{ r: OwnedRestaurant; jar: CookieJar }> {
  const org = await createOrg({ plan: "kette" });
  const r = await createOwnedRestaurant({ name, orgId: org.id, phone: "+49 30 1234567" });
  return { r, jar: await login(r.owner.email, r.owner.password) };
}
/** Each on a day of its own, so there is always a table. */
let day = 0;
function book(r: OwnedRestaurant, extra: Json = {}) {
  const body = { date: addDaysStr(DATE, day++), time: "18:30", partySize: 2, firstName: "Anna", lastName: "Becker", email: uniqueEmail("words"), ...extra };
  return request(`/api/booking/${r.restaurant.slug}/reserve`, { json: body }).then((res) => {
    expect(res.status, res.body).toBe(201);
    return { ...body, id: res.json<Json>().id as string };
  });
}

describe("own texts", () => {
  it("do not carry a link that a guest typed as their name", async () => {
    const { r, jar } = await house("Liebstöckel");
    const own = { mail: "confirmation", lang: "de", above: "Hallo {Name}!", below: "" };
    expect((await request("/api/admin/settings/guest-texts", { method: "PUT", jar, json: { texts: [own] } })).status).toBe(200);
    const { email } = await book(r, { firstName: "www.boese.example", notes: "Mehr auf https://boese.example/x" });
    const mail = await waitForMail({ to: email, subject: "Reservierung bestätigt" });
    expect(mail.text).toContain("Hallo www. boese. example Becker!");
    expect(mail.text + mail.html).not.toContain("boese.example");
  });

  it("are in the mail, filled in, in the language of the guest, and gone after a reset", async () => {
    const { r, jar } = await house("Rosmarin");
    const put = (texts: Json[]) => request("/api/admin/settings/guest-texts", { method: "PUT", jar, json: { texts } });
    const de = { mail: "confirmation", lang: "de", above: "Schön, {Name}!", below: "Bis {Datum}, {Uhrzeit} Uhr, Tisch für {Personen}." };
    const en = { mail: "confirmation", lang: "en", above: "Lovely, {name}!", below: "" };

    const refused = await put([de, { ...en, above: "Table {table}" }]);
    expect(refused.status).toBe(400);
    expect(refused.json<Json>().errors).toHaveProperty(["confirmation.en.above"]);
    expect((await put([de, en])).status).toBe(200);

    const german = await book(r);
    const mail = await waitForMail({ to: german.email, subject: "Reservierung bestätigt" });
    expect(mail.text).toContain("Schön, Anna Becker!");
    expect(mail.text).toMatch(new RegExp(`Bis \\S+, .+ \\d{4}, ${german.time} Uhr, Tisch für 2\\.`));
    const english = await book(r, { lang: "en" });
    expect((await waitForMail({ to: english.email, subject: "Reservation confirmed" })).text).toContain("Lovely, Anna Becker!");

    expect((await put([{ ...de, above: "", below: "" }])).json<Json>().texts).toEqual([en]);
    const after = await book(r);
    expect((await waitForMail({ to: after.email, subject: "Reservierung bestätigt" })).text).not.toContain("Schön");
    const log = await auditOf(r.restaurant.id, "settings.guest_texts.updated");
    expect(log.map((e) => e.summary)).toEqual([
      "Eigene Texte geändert: Bestätigung (Deutsch), Bestätigung (Englisch)",
      "Eigene Texte geändert: Bestätigung (Deutsch)",
    ]);
  });
});

describe("the mail that asks for a review", () => {
  /** 11:30 on the day after a visit. */
  const morningAfter = (date: string) => zonedDateTime(addDaysStr(date, 1), "11:30");
  const in_ = (days: number) => addDaysStr(DATE, days);
  const set = (jar: CookieJar, body: Json) => request("/api/admin/settings/reviews", { method: "PUT", jar, json: body });
  const ON = { enabled: true, url: "https://g.page/r/x/review" };

  async function guestOf(r: OwnedRestaurant, firstName: string) {
    const [row] = await db
      .insert(schema.guests)
      .values({ restaurantId: r.restaurant.id, firstName, lastName: "Gast", email: uniqueEmail("review") })
      .returning();
    return row;
  }
  type Status = "confirmed" | "completed" | "no_show" | "cancelled";
  async function visit(r: OwnedRestaurant, guestId: string, date: string, status: Status = "confirmed", time = "19:00") {
    const [row] = await db
      .insert(schema.reservations)
      .values({ restaurantId: r.restaurant.id, guestId, date, time, partySize: 2, durationMinutes: 90, status, source: "online", reviewNotice: REVIEW_NOTICE })
      .returning();
    return row;
  }
  const send = (now: Date) => drainGuestMail({ now });
  const run = async (now: Date) => {
    const queued = await queueReviewMails(now);
    await send(now);
    return queued;
  };
  const askedAt = async (id: string) => (await db.select().from(schema.guests).where(eq(schema.guests.id, id)))[0].reviewAskedAt;

  it("goes only to who read about it in the form", async () => {
    const { r, jar } = await house("Estragon");
    expect((await set(jar, { enabled: true })).status).toBe(400);
    expect((await set(jar, { ...ON, url: "http://g.page/r/x" })).status).toBe(400);
    expect((await set(jar, ON)).status).toBe(200);

    const told = await book(r, { reviewNotice: REVIEW_NOTICE });
    const openBefore = await book(r);
    const unknown = await book(r, { reviewNotice: "2020-01" });
    const byStaff = { date: in_(day++), email: uniqueEmail("staff") };
    const made = await request("/api/admin/reservations", {
      jar,
      json: { date: byStaff.date, time: "18:30", partySize: 2, guestFirstName: "Vom", guestLastName: "Team", guestEmail: byStaff.email, source: "online" },
    });
    expect(made.status, made.body).toBe(201);

    const queued: number[] = [];
    for (const { date } of [told, openBefore, unknown, byStaff]) queued.push(await run(morningAfter(date)));
    expect(queued).toEqual([1, 0, 0, 0]);
    const mail = await waitForMail({ to: told.email, subject: "Wie war Ihr Besuch?" });
    expect(mail.html).toContain('href="https://g.page/r/x/review"');
  });

  it("comes once in 90 days, counted from the mail that was sent", async () => {
    const { r, jar } = await house("Thymian");
    await set(jar, ON);
    const guest = await guestOf(r, "Kam");
    const dropped = await visit(r, guest.id, in_(0));
    await visit(r, guest.id, in_(10), "completed", "12:00");
    await visit(r, guest.id, in_(10), "completed");
    await visit(r, guest.id, in_(40));
    await visit(r, guest.id, in_(105));
    const noShow = await guestOf(r, "Kamnicht");
    await visit(r, noShow.id, in_(0), "no_show");
    await visit(r, noShow.id, in_(10), "cancelled");

    expect(await run(zonedDateTime(in_(1), "10:45"))).toBe(0);
    // Marked as a no-show while the mail waits: it is dropped and uses nothing up.
    expect(await queueReviewMails(morningAfter(in_(0)))).toBe(1);
    expect(await askedAt(guest.id)).toBeNull();
    await db.update(schema.reservations).set({ status: "no_show" }).where(eq(schema.reservations.id, dropped.id));
    expect(await send(morningAfter(in_(0)))).toMatchObject({ sent: 0, skipped: 1 });
    expect(await askedAt(guest.id)).toBeNull();

    expect(await run(morningAfter(in_(10)))).toBe(1);
    expect(await askedAt(guest.id)).toEqual(morningAfter(in_(10)));
    expect(await run(morningAfter(in_(10)))).toBe(0);
    expect(await run(morningAfter(in_(40)))).toBe(0);
    expect(await run(morningAfter(in_(105)))).toBe(1);
    expect(await mailsTo(guest.email)).toHaveLength(2);
  });

  it("asks again right before it leaves whether the guest and the restaurant still want it", async () => {
    const { r, jar } = await house("Lavendel");
    await set(jar, ON);
    const [ended, off] = [await guestOf(r, "Endet"), await guestOf(r, "Aus")];
    await visit(r, ended.id, in_(0));
    expect(await queueReviewMails(morningAfter(in_(0)))).toBe(1);
    await db.update(schema.guests).set({ reviewEndedAt: new Date() }).where(eq(schema.guests.id, ended.id));
    expect(await send(morningAfter(in_(0)))).toMatchObject({ sent: 0, skipped: 1 });

    await visit(r, off.id, in_(1));
    expect(await queueReviewMails(morningAfter(in_(1)))).toBe(1);
    await set(jar, { enabled: false });
    expect(await send(morningAfter(in_(1)))).toMatchObject({ sent: 0, skipped: 1 });
  });

  it("is ended by the link in it, also after the guest was merged into another record", async () => {
    const { r, jar } = await house("Bohnenkraut");
    await set(jar, ON);
    const [mailed, kept, last] = [await guestOf(r, "Alt"), await guestOf(r, "Neu"), await guestOf(r, "Letzte")];
    await visit(r, mailed.id, in_(0));
    expect(await run(morningAfter(in_(0)))).toBe(1);
    const mail = await waitForMail({ to: mailed.email, subject: "Wie war Ihr Besuch?" });

    // Twice: the record of the mail goes into one that goes into the last.
    for (const [keep, gone] of [[kept, mailed], [last, kept]]) {
      const merged = await request(`/api/admin/guests/${keep.id}/merge`, { jar, json: { otherId: gone.id } });
      expect(merged.status, merged.body).toBe(200);
    }
    const ended = async () => (await db.select().from(schema.guests).where(eq(schema.guests.id, last.id)))[0].reviewEndedAt;

    // Opening the link ends nothing, mail scanners do that too.
    const link = new URL(toTestUrl(mailLink(mail, "/manage/reviews")));
    expect((await request(link.pathname + link.search)).status).toBe(200);
    expect(await ended()).toBeNull();
    const end = (token: string) =>
      request(`/api/booking/${r.restaurant.slug}/reviews/end?token=${encodeURIComponent(token)}`, { method: "POST", form: { "List-Unsubscribe": "One-Click" } });
    expect((await end(`${last.id}.x`)).status).toBe(404);
    expect((await end(link.searchParams.get("token")!)).status).toBe(200);
    expect(await ended()).not.toBeNull();
    await visit(r, last.id, in_(200));
    expect(await run(morningAfter(in_(200)))).toBe(0);
  });
});
