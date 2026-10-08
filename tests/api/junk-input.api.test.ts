/**
 * Junk that used to come back as a 500 on routes anybody can call (finding
 * VG-06): a NUL byte in a name or a note, a NUL byte in a path, a
 * percent-escape that does not decode. Every one is a 400 or a 404 now, and
 * nothing is written.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { apiKeyRequest } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createApiKey, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest } from "../helpers/http";

let home: OwnedRestaurant;
let key: string;
const day = addDaysStr(todayStr(), 2);

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  key = await createApiKey(home.owner.user.id, home.restaurant.id);
  await db.insert(schema.events).values({
    restaurantId: home.restaurant.id,
    title: "Weinabend",
    slug: "weinabend",
    startsAt: new Date(Date.now() + 5 * 86_400_000),
    endsAt: new Date(Date.now() + 5 * 86_400_000 + 3 * 3_600_000),
    published: true,
    signupEnabled: true,
    signupCapacity: 20,
  });
});

const NUL = "\u0000";

describe("a NUL byte in a body", () => {
  it("is refused by the booking, the activity booking and the event sign-up, in every text field", async () => {
    const slug = home.restaurant.slug;
    const guest = { firstName: "Nina", lastName: "Null", email: "nina.null@platzeo-test.example", phone: "+49 30 5550000" };
    const bodies: [string, string, Record<string, unknown>][] = [];
    for (const field of ["firstName", "lastName", "notes", "occasion"]) {
      bodies.push([
        `reserve ${field}`,
        `/api/booking/${slug}/reserve`,
        { date: day, time: "12:00", partySize: 2, ...guest, notes: "", occasion: "", [field]: `Ni${NUL}na` },
      ]);
    }
    for (const field of ["firstName", "lastName", "notes"]) {
      bodies.push([
        `activity ${field}`,
        `/api/booking/${slug}/resources/book`,
        { resourceId: "00000000-0000-4000-8000-000000000000", date: day, time: "18:00", durationMinutes: 60, partySize: 2, ...guest, [field]: `x${NUL}y` },
      ]);
      bodies.push([
        `sign-up ${field}`,
        `/api/booking/${slug}/events/weinabend/signup`,
        { partySize: 2, ...guest, [field]: `x${NUL}y` },
      ]);
    }
    // Nested and as a key, too.
    bodies.push(["reserve nested", `/api/booking/${slug}/reserve`, { date: day, time: "12:00", partySize: 2, ...guest, customFields: [{ id: "f", value: `a${NUL}` }] }]);
    bodies.push(["reserve key", `/api/booking/${slug}/reserve`, { date: day, time: "12:00", partySize: 2, ...guest, [`k${NUL}`]: 1 }]);

    for (const [what, path, json] of bodies) {
      const res = await request(path, { json });
      expect(res.status, `${what}: ${res.body.slice(0, 120)}`).toBe(400);
      expect(res.json<{ code: string }>().code, what).toBe("INVALID_JSON");
    }
    expect(await db.select().from(schema.reservations)).toEqual([]);
    expect(await db.select().from(schema.eventSignups)).toEqual([]);
    expect(await db.select().from(schema.guests)).toEqual([]);

    // The same body without the byte is taken.
    const ok = await request(`/api/booking/${slug}/reserve`, { json: { date: day, time: "12:00", partySize: 2, ...guest } });
    expect(ok.status, ok.body).toBe(201);
  });
});

describe("a path that cannot be one", () => {
  it("is a 400 or a 404 on every public route, never a 500", async () => {
    const paths = [
      "/%E0%A4%A",
      "/a%00b",
      "/dokumentation/%E0%A4%A",
      "/dokumentation/a%00b",
      "/api/booking/a%00b",
      "/api/booking/a%00b/slots?date=2026-10-09&partySize=2",
      "/api/booking/a%00b/events",
      "/api/booking/a%00b/resources",
      "/api/booking/a%00b/availability?month=2026-10&partySize=2",
      "/api/booking/a%00b/manage?token=x",
      "/api/booking/a%00b/verify?token=x",
      "/api/booking/%E0%A4%A",
      `/api/booking/${home.restaurant.slug}/events/%00/signup`,
      "/api/a%00b/loyalty/program",
      "/api/a%00b/loyalty/cards/abc/apple.pkpass",
      "/api/a%00b/loyalty/cards/abc/google-save",
      "/api/v1/restaurant/a%00b/info",
      "/api/v1/restaurant/%E0%A4%A/availability",
      "/api/oauth/fonts/a%00b",
      "/my/a%00b",
    ];
    for (const path of paths) {
      for (const method of ["GET", "POST"] as const) {
        const res = await apiKeyRequest(key, path, method === "POST" ? { method, json: {} } : {});
        expect(res.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
        expect(res.status, `${method} ${path}`).toBeLessThan(500);
      }
    }
    // On a restaurant's own host as well.
    for (const path of ["/%E0%A4%A", "/a%00b", "/manage%00", "/api/booking/a%00b"]) {
      const res = await tenantRequest(home.restaurant.slug, path);
      expect([400, 404], `tenant ${path} -> ${res.status}`).toContain(res.status);
    }
  });

  it("a NUL byte in what an OAuth client sends is a 400", async () => {
    for (const json of [
      { grant_type: "refresh_token", client_id: `wordpress-plugin${NUL}`, refresh_token: "plz_rt_x" },
      { grant_type: "refresh_token", client_id: "wordpress-plugin", refresh_token: `plz_rt_${NUL}` },
      { grant_type: "authorization_code", client_id: "wordpress-plugin", code: `c${NUL}`, code_verifier: "v".repeat(43), redirect_uri: "https://x.example/cb" },
    ]) {
      const res = await request("/api/oauth/token", { method: "POST", json });
      expect(res.status, JSON.stringify(json)).toBe(400);
    }
  });
});
