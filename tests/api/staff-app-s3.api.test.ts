/**
 * Staff app, session 3: the restaurant colour in the session answer (R2-02)
 * and who a walk-in is when staff typed a name and a phone number (S3CA-1).
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { timeStrInTz, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { pairDevice } from "../helpers/roles";

let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant({ primaryColor: "#7a1f3d" });
  owner = await login(home.owner.email, home.owner.password);
});

describe("the session answer carries the restaurant colour (R2-02)", () => {
  it("sends primaryColor with the restaurant, also after it changed", async () => {
    const device = await pairDevice(home.owner.user.id, home.restaurant.id);
    const first = await request("/api/admin/staff-app/session", { bearer: device.token });
    expect(first.status, first.body).toBe(200);
    expect(first.json<{ restaurant: { primaryColor: string | null } }>().restaurant.primaryColor).toBe("#7a1f3d");

    await db.update(schema.restaurants).set({ primaryColor: null }).where(eq(schema.restaurants.id, home.restaurant.id));
    const second = await request("/api/admin/staff-app/session", { bearer: device.token });
    expect(second.json<{ restaurant: Record<string, unknown> }>().restaurant).toHaveProperty("primaryColor", null);
    await db
      .update(schema.restaurants)
      .set({ primaryColor: "#7a1f3d" })
      .where(eq(schema.restaurants.id, home.restaurant.id));
  });
});

it("the session answer says what there is to do with vouchers, as the menu of the admin hears it", async () => {
  const device = await pairDevice(home.owner.user.id, home.restaurant.id);
  const vouchers = async () => (await request("/api/admin/staff-app/session", { bearer: device.token })).json<{ vouchers: string }>().vouchers;
  expect(await vouchers()).toBe("none");
  await db.insert(schema.voucherSettings).values({ restaurantId: home.restaurant.id, enabled: true });
  expect(await vouchers()).toBe("live");
});

describe("a walk-in keeps who it is when staff typed a contact (S3CA-1)", () => {
  const walkIn = (tableId: string, guest: Record<string, string>) =>
    request("/api/admin/reservations", {
      method: "POST",
      jar: owner,
      json: {
        date: todayStr(),
        time: timeStrInTz(new Date()),
        partySize: 2,
        tableId,
        source: "walkin",
        status: "seated",
        notifyGuest: false,
        ...guest,
      },
    });
  const guestOf = async (res: Awaited<ReturnType<typeof walkIn>>) => {
    expect(res.status, res.body).toBe(201);
    const [row] = await db
      .select()
      .from(schema.guests)
      .where(eq(schema.guests.id, res.json<{ guestId: string }>().guestId));
    return row;
  };
  const leave = (res: Awaited<ReturnType<typeof walkIn>>) =>
    request(`/api/admin/reservations/${res.json<{ id: string }>().id}`, {
      method: "PATCH",
      jar: owner,
      json: { status: "completed" },
    });

  it("books a walk-in with name and phone on that guest, and finds them again", async () => {
    const [t1, t2] = home.tables;
    const first = await walkIn(t1.id, { guestFirstName: "Vera", guestLastName: "Vorort", guestPhone: "+49 170 5550303" });
    const guest = await guestOf(first);
    expect(guest).toMatchObject({ firstName: "Vera", lastName: "Vorort", phone: "+49 170 5550303" });
    expect(guest.email).not.toBe("walk-in@platzeo.invalid");
    await leave(first);

    const again = await walkIn(t2.id, { guestFirstName: "Vera", guestLastName: "Vorort", guestPhone: "0170 5550303" });
    expect((await guestOf(again)).id).toBe(guest.id);
    await leave(again);
  });

  it("still books a walk-in without any contact on the one anonymous guest", async () => {
    const [t1, t2] = home.tables;
    const before = await db.select().from(schema.guests).where(eq(schema.guests.restaurantId, home.restaurant.id));
    const a = await walkIn(t1.id, { guestFirstName: "Walk-in", guestLastName: "" });
    const b = await walkIn(t2.id, { guestFirstName: "Walk-in", guestLastName: "", guestPhone: "" });
    const ga = await guestOf(a);
    expect(ga.email).toBe("walk-in@platzeo.invalid");
    expect((await guestOf(b)).id).toBe(ga.id);
    const after = await db.select().from(schema.guests).where(eq(schema.guests.restaurantId, home.restaurant.id));
    expect(after.length - before.length).toBeLessThanOrEqual(1);
    await leave(a);
    await leave(b);
  });
});
