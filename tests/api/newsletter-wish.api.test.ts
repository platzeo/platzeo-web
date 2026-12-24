// V2A-301: a known guest who ticks the newsletter box at an online booking
// is not subscribed (the address is not confirmed); the wish was one entry in
// the activity log, which only the owner may read. The guest record now says
// it for everybody who may see the guest.
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { connectNewsletter } from "../helpers/connections";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

const DATE = addDaysStr(todayStr(), 3);

let home: OwnedRestaurant;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ newsletterEnabled: true });
  await connectNewsletter(home.restaurant.id);
}, 120_000);

const book = (email: string, time: string, newsletterOptIn: boolean) =>
  request(`/api/booking/${home.restaurant.slug}/reserve`, {
    json: { date: DATE, time, partySize: 2, firstName: "Nora", lastName: "Neugier", email, newsletterOptIn },
  });

async function guestId(email: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.guests.id })
    .from(schema.guests)
    .where(and(eq(schema.guests.restaurantId, home.restaurant.id), eq(schema.guests.email, email)));
  return row.id;
}

describe("the guest record", () => {
  it("shows manager and host that a returning guest asked for the newsletter", async () => {
    const email = uniqueEmail("nora");
    expect((await book(email, "12:00", false)).status).toBe(201);
    const id = await guestId(email);

    const host = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const manager = await createUser({ role: "manager", restaurantId: home.restaurant.id });
    const read = async (who: { email: string; password: string }) => {
      const res = await request(`/api/admin/guests/${id}`, { jar: await login(who.email, who.password) });
      expect(res.status, res.body).toBe(200);
      return res.json<{ marketingConsent: boolean; newsletterWishAt: string | null }>();
    };

    // No wish yet.
    expect((await read(host)).newsletterWishAt).toBeNull();

    const before = Date.now();
    expect((await book(email, "14:00", true)).status).toBe(201);
    for (const who of [host, manager, home.owner]) {
      const guest = await read(who);
      expect(guest.marketingConsent).toBe(false);
      expect(guest.newsletterWishAt).not.toBeNull();
      expect(new Date(guest.newsletterWishAt!).getTime()).toBeGreaterThanOrEqual(before - 5_000);
    }

    // Once the guest is subscribed, the line has no point any more.
    await db.update(schema.guests).set({ marketingConsent: true }).where(eq(schema.guests.id, id));
    expect((await read(host)).newsletterWishAt).toBeNull();
  });
});
