import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { createOrg } from "../helpers/billing";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createBookableRestaurant, createOwnedRestaurant, type Restaurant } from "../helpers/fixtures";
import { request, tenantRequest } from "../helpers/http";

// Who is in the directory on platzeo.de/restaurants, and that nobody else is:
// one rule (lib/directory/entries.ts), looked at from every place that shows it.

const TOWN = "/restaurants/hildesheim";
const date = addDaysStr(todayStr(), 1);
const profile = {
  address: "Marktstraße 14, 31134 Hildesheim",
  city: "Hildesheim",
  heroImageUrl: "/photos/terrace-900.webp",
  cuisines: ["italian"],
  directoryListed: true,
};

let shown: Restaurant;

beforeAll(async () => {
  await resetDb();
  for (const name of ["Osteria Eins", "Osteria Zwei"]) await createBookableRestaurant({ ...profile, name });
  shown = (await createBookableRestaurant({ ...profile, name: "Osteria Drei" })).restaurant;
});

const set = (values: Partial<typeof schema.restaurants.$inferInsert>, id = shown.id) =>
  db.update(schema.restaurants).set(values).where(eq(schema.restaurants.id, id));

/** Everywhere a guest or a search engine can find it. */
async function places({ slug, name }: Restaurant) {
  const [town, search, own, sitemap, llms, times] = await Promise.all([
    request(TOWN),
    request("/restaurants?suche=osteria+italienisch"),
    request(`${TOWN}/${slug}`),
    request("/sitemap.xml"),
    request("/llms.txt"),
    request(`/api/directory/times?restaurants=${slug}&date=${date}&time=19:00&partySize=2`),
  ]);
  return {
    town: town.status === 200 && town.body.includes(name),
    search: search.body.includes(name),
    own: own.status,
    // The town's page, which is there from three restaurants on.
    sitemap: sitemap.body.includes(`${TOWN}<`),
    llms: llms.body.includes(slug),
    times: times.json<{ times: Record<string, { times: string[] }> }>().times[slug]?.times.length ?? null,
  };
}
const GONE = { town: false, search: false, own: 410, sitemap: false, llms: false, times: null };

describe("who is in the directory", () => {
  it("shows a restaurant that wants to be found, with its free times and without a cookie", async () => {
    expect(await places(shown)).toEqual({ town: true, search: true, own: 200, sitemap: true, llms: true, times: 4 });
    const page = await request(`${TOWN}/${shown.slug}`);
    expect(page.headers["set-cookie"]).toBeUndefined();
    expect(page.body).toMatch(new RegExp(`<link rel="canonical" href="http://${shown.slug}\\.localhost:\\d+/?"`));
  });

  it.each([
    ["switched off", { directoryListed: false }],
    ["offline", { bookingPageActive: false }],
    ["archived", { status: "archived" as const }],
    ["locked", { status: "suspended" as const }],
    ["over the plan's limit, without a paid place", { overPlanLimit: true }, true],
    ["without a kitchen", { cuisines: [] }],
  ])("%s: nowhere, at once", async (_, change, inOrg = false) => {
    if (inOrg) await set({ orgId: (await createOrg({ billingStatus: "active" })).id });
    await set(change);
    try {
      expect(await places(shown)).toEqual(GONE);
    } finally {
      await set({ directoryListed: true, bookingPageActive: true, status: "active", overPlanLimit: false, cuisines: ["italian"], orgId: null });
    }
  });

  it("no longer paid for: nowhere, at once", async () => {
    const org = await createOrg({ billingStatus: "cancelled" });
    await set({ orgId: org.id });
    try {
      expect(await places(shown)).toEqual(GONE);
    } finally {
      await set({ orgId: null });
    }
  });

  it("gives a town its page from three restaurants on; the search answers before", async () => {
    await set({ city: "Peine", address: "Am Markt 1, 31224 Peine" });
    try {
      const two = await request(TOWN);
      expect(two.status).toBe(307);
      expect(two.headers.location).toContain("/restaurants?suche=Hildesheim");
    } finally {
      await set({ city: profile.city, address: profile.address });
    }
    expect((await request("/restaurants/gibt-es-nicht")).status).toBe(404);
    expect((await request(`${TOWN}/gibt-es-nicht`)).status).toBe(404);
  });
});

it("keeps what was filled in for the directory off the booking page of a restaurant that is not in it", async () => {
  const only = { directoryText: "Nur für das Verzeichnis." };
  // Entered once, shown in both places.
  const menuUrl = "https://example.com/karte";
  const page = async () => (await tenantRequest(shown.slug, "/")).body;
  await set({ ...only, menuUrl });
  try {
    const listed = await page();
    for (const text of Object.values(only)) expect(listed).toContain(text);

    await set({ directoryListed: false });
    const off = await page();
    for (const text of Object.values(only)) expect(off).not.toContain(text);
    expect(off).toContain(`href="${menuUrl}"`);
    expect(off).toContain("application/ld+json");

    await set({ directoryListed: true, bookingPageActive: false });
    expect(await page()).not.toContain("application/ld+json");
  } finally {
    await set({ directoryText: null, menuUrl: null, directoryListed: true, bookingPageActive: true });
  }
});

it("counts a booking from the directory as one", async () => {
  const email = uniqueEmail("verzeichnis");
  const res = await tenantRequest(shown.slug, `/api/booking/${shown.slug}/reserve`, {
    method: "POST",
    json: { date, time: "12:00", partySize: 2, firstName: "Ida", lastName: "Kern", email, from: "directory" },
  });
  expect(res.status, res.body).toBe(201);
  const [stored] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, res.json<{ id: string }>().id));
  expect(stored.source).toBe("directory");
});

it("takes no other restaurant's picture, and logs what changed", async () => {
  const mine = await createOwnedRestaurant();
  const jar = await login(mine.owner.email, mine.owner.password);
  const put = (json: Record<string, unknown>) => request("/api/admin/restaurant", { method: "PUT", jar, json });

  expect((await put({ directoryImages: [`/uploads/${shown.id}/directory/a.webp`] })).status).toBe(400);
  expect((await put({ cuisines: ["german", "italian", "french", "thai"] })).status).toBe(400);
  expect((await put({ directoryListed: true, cuisines: ["german"] })).status).toBe(200);

  const [entry] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.restaurantId, mine.restaurant.id));
  expect(entry.action).toBe("settings.booking_page.updated");
  expect(JSON.stringify(entry.changes)).toContain("directoryListed");
});
