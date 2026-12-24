/**
 * The calendar feed, read by a parser that is not ours: right times across
 * midnight and in summer and winter, names only when chosen, and an address
 * that ends with its renewal and with the person's place in the team.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_ORIGIN, uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import ICAL from "../vendor/ical.min.mjs";

const PATH = "/api/admin/connections/calendar";
let home: OwnedRestaurant;
let owner: CookieJar;
let guestId: string;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
  const [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId: home.restaurant.id,
      firstName: "Jörg",
      lastName: "Müller; Söhne, GmbH & Co. mit einem Namen, der über eine Zeile hinausgeht",
      email: uniqueEmail("kalender"),
      phone: "+49 30 7654321",
    })
    .returning();
  guestId = guest.id;
});

async function reserve(over: Partial<typeof schema.reservations.$inferInsert>) {
  const [row] = await db
    .insert(schema.reservations)
    .values({
      restaurantId: home.restaurant.id,
      guestId,
      tableId: home.tables[1].id,
      date: todayStr(),
      time: "19:00",
      partySize: 4,
      durationMinutes: 120,
      status: "confirmed",
      notes: "Nussallergie",
      ...over,
    })
    .returning();
  return row;
}

type Answer = { feed: { url: string; showNames: boolean } | null };
const setUp = async (jar: CookieJar, showNames: boolean) => {
  const res = await request(PATH, { jar, method: "PUT", json: { showNames } });
  expect(res.status, res.body).toBe(200);
  return res.json<Answer>().feed!.url;
};
const read = (url: string) => request(url.replace(TEST_ORIGIN, ""));
async function events(url: string) {
  const res = await read(url);
  expect(res.status, res.body).toBe(200);
  expect(res.headers["content-type"]).toContain("text/calendar");
  const calendar = new ICAL.Component(ICAL.parse(res.body));
  return { text: res.body, all: calendar.getAllSubcomponents("vevent").map((c) => ({ status: c.getFirstPropertyValue("status"), event: new ICAL.Event(c) })) };
}

/** The next day ahead in one of these months. */
const inMonth = (months: number[]) => {
  for (let i = 1; i < 390; i++) {
    const day = addDaysStr(todayStr(), i);
    if (months.includes(Number(day.slice(5, 7)))) return day;
  }
  throw new Error("no such month ahead");
};

describe("the feed", () => {
  it("gives every visit its real time, in summer, in winter and across midnight", async () => {
    const summer = await reserve({ date: inMonth([7]), time: "19:00" });
    const winter = await reserve({ date: inMonth([1]), time: "19:00" });
    const late = await reserve({ date: addDaysStr(todayStr(), 3), time: "23:30" });
    const request_ = await reserve({ date: addDaysStr(todayStr(), 4), status: "pending" });
    const gone = await reserve({ date: addDaysStr(todayStr(), 4), status: "cancelled" });

    const { all } = await events(await setUp(owner, false));
    const of = (id: string) => all.find((e) => e.event.uid === `${id}@platzeo.de`);
    // Seven in the evening in Berlin: 17:00 UTC in July, 18:00 in January.
    expect(of(summer.id)!.event.startDate.toJSDate().toISOString()).toBe(`${summer.date}T17:00:00.000Z`);
    expect(of(winter.id)!.event.startDate.toJSDate().toISOString()).toBe(`${winter.date}T18:00:00.000Z`);
    expect(of(late.id)!.event.endDate.toJSDate()).toEqual(zonedDateTime(addDaysStr(late.date, 1), "01:30"));
    expect(of(request_.id)).toMatchObject({ status: "TENTATIVE", event: { summary: "Anfrage: 4 Personen" } });
    expect(of(summer.id)).toMatchObject({ status: "CONFIRMED", event: { summary: "4 Personen", description: "Tisch T2" } });
    expect(of(gone.id)).toBeUndefined();
  });

  it("names the guest only when chosen, and never says more", async () => {
    const plain = await events(await setUp(owner, false));
    expect(plain.text).not.toContain("rg M");
    const named = await events(await setUp(owner, true));
    expect(named.all[0].event.summary).toBe("Jörg Müller; Söhne, GmbH & Co. mit einem Namen, der über eine Zeile hinausgeht, 4 Personen");
    for (const line of named.text.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    for (const { text } of [plain, named]) expect(text).not.toMatch(/7654321|kalender|Nussallergie/);
  });
});

describe("the address", () => {
  it("a new one ends the old one, a changed one is worth nothing", async () => {
    const old = await setUp(owner, false);
    const renewed = (await request(PATH, { jar: owner, method: "POST" })).json<Answer>().feed!.url;
    expect(renewed).not.toBe(old);
    expect((await read(old)).status).toBe(404);
    expect((await read(renewed)).status).toBe(200);
    // Not the last character: it holds bits that belong to no byte.
    const flipped = renewed.replace(/(.)(.{9}\.ics)$/, (_, c: string, rest: string) => `${c === "A" ? "B" : "A"}${rest}`);
    expect((await read(flipped)).status).toBe(404);
    expect((await request(PATH, { jar: owner, method: "DELETE" })).json()).toEqual({ feed: null });
    expect((await read(renewed)).status).toBe(404);
  });

  it("follows what the person may see and ends with their membership", async () => {
    const waiter = await createUser({ restaurantId: home.restaurant.id, role: "service" });
    const tomorrow = await reserve({ date: addDaysStr(todayStr(), 1), time: "12:00" });
    const today = await reserve({ time: "12:00" });
    const url = await setUp(await login(waiter.email, waiter.password), false);
    const uids = (await events(url)).all.map((e) => e.event.uid);
    // Service sees the plan of the day, not the days ahead.
    expect(uids).toContain(`${today.id}@platzeo.de`);
    expect(uids).not.toContain(`${tomorrow.id}@platzeo.de`);

    await db.delete(schema.userRestaurants).where(eq(schema.userRestaurants.userId, waiter.user.id));
    expect((await read(url)).status).toBe(404);
  });
});
