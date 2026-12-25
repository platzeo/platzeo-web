/**
 * Pictures of events and activities (finding V2G-604).
 *
 * The admin forms took the address of a picture on any server, and every
 * guest's browser then fetched it from there. A picture is now an upload:
 * the two upload routes store a file of this app, the admin API refuses an
 * address on another server, and the public routes hand out nothing but
 * pictures this app serves itself (also for rows stored before).
 */
import { rm } from "fs/promises";
import path from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let host: CookieJar;
let foreign: CookieJar;
let png: Buffer;

const FOREIGN = "Bitte laden Sie das Bild hier hoch. Verwenden lassen sich nur Bilder, die für dieses Restaurant hochgeladen wurden.";

function multipart(content: Buffer, type = "image/png", name = "bild.png") {
  const boundary = "----platzeo-test-boundary";
  const head = Buffer.from(
    [`--${boundary}`, `Content-Disposition: form-data; name="file"; filename="${name}"`, `Content-Type: ${type}`, "", ""].join("\r\n"),
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([head, content, tail]),
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
  };
}

const upload = (route: "events" | "resources", jar: CookieJar, content: Buffer = png, type?: string) =>
  request(`/api/admin/${route}/image`, { method: "POST", jar, ...multipart(content, type) });

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  host = await sessionOf(world.members.host);
  foreign = await sessionOf(world.foreignOwner);
  png = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: "#14422b" } }).png().toBuffer();
}, 120_000);

afterAll(async () => {
  // The test server writes into web/public/uploads.
  for (const id of [world.a1.restaurant.id, world.b1.restaurant.id]) {
    for (const folder of ["events", "activities"]) {
      await rm(path.join(process.cwd(), "public", "uploads", id, folder), { recursive: true, force: true });
    }
  }
});

describe("uploading a picture", () => {
  it("stores it as a file of this app, in the restaurant's own folder, and serves it", async () => {
    for (const [route, folder] of [["events", "events"], ["resources", "activities"]] as const) {
      const res = await upload(route, owner);
      expect(res.status, res.body).toBe(201);
      const { url } = res.json<{ url: string }>();
      expect(url).toMatch(new RegExp(`^/uploads/${world.a1.restaurant.id}/${folder}/[0-9a-f-]{36}\\.webp$`));
      const file = await request(url);
      expect(file.status).toBe(200);
      expect(file.headers["content-type"]).toBe("image/webp");
      // Scaled down, never up.
      const meta = await sharp(file.buffer).metadata();
      expect([meta.format, meta.width]).toEqual(["webp", 1200]);
    }
  });

  it("refuses what is not a picture, with a German sentence", async () => {
    const text = await upload("events", owner, Buffer.from("this is not an image"));
    expect(text.status, text.body).toBe(400);
    expect(text.json<{ code: string; error: string }>()).toMatchObject({ code: "UPLOAD_REFUSED", error: expect.stringMatching(/nicht als Bild lesen/) });
    const svg = await upload("resources", owner, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml");
    expect(svg.status).toBe(400);
    expect(svg.json<{ error: string }>().error).toMatch(/Nur JPEG, PNG und WebP/);
    const none = await request("/api/admin/events/image", { method: "POST", jar: owner, json: {} });
    expect(none.status).toBe(400);
  });

  // S2CD-2: the declared type is what the sender says. An SVG sent as a PNG
  // used to be read by the image library and stored as a WebP.
  it("judges a file by its content, not by the type it is sent with", async () => {
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'><script>alert(1)</script><rect width='10' height='10'/></svg>");
    for (const route of ["events", "resources"] as const) {
      for (const content of [svg, Buffer.concat([Buffer.from("\n  <?xml version='1.0'?>"), svg])]) {
        const res = await upload(route, owner, content, "image/png");
        expect(res.status, res.body).toBe(400);
        expect(res.json<{ code: string; error: string }>()).toMatchObject({
          code: "UPLOAD_REFUSED",
          error: "Nur JPEG, PNG und WebP sind erlaubt.",
        });
      }
    }
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    expect((await upload("events", owner, gif, "image/png")).status).toBe(400);
    // The three kinds that are taken, whatever of the three they are sent as.
    const jpeg = await sharp(png).jpeg().toBuffer();
    const webp = await sharp(png).webp().toBuffer();
    for (const content of [png, jpeg, webp]) {
      const res = await upload("events", owner, content, "image/jpeg");
      expect(res.status, res.body).toBe(201);
    }
  });

  it("is for those who may edit events and activities", async () => {
    expect((await upload("events", host)).status).toBe(403);
    expect((await upload("resources", host)).status).toBe(403);
    expect((await request("/api/admin/events/image", { method: "POST", ...multipart(png) })).status).toBe(401);
    // Another restaurant's owner writes into that restaurant's folder.
    const elsewhere = await upload("events", foreign);
    expect(elsewhere.status, elsewhere.body).toBe(201);
    expect(elsewhere.json<{ url: string }>().url).toContain(`/uploads/${world.b1.restaurant.id}/events/`);
  });
});

describe("an address on another server", () => {
  const event = (imageUrl: string | null) => ({
    title: "Weinabend",
    slug: `weinabend-${Math.random().toString(36).slice(2, 8)}`,
    startsAt: "2027-01-15T19:00",
    endsAt: "2027-01-15T22:00",
    imageUrl,
  });

  it("is refused for an event and for an activity, and an upload is taken", async () => {
    const refused = await request("/api/admin/events", { method: "POST", jar: owner, json: event("https://bilder.example/a.jpg") });
    expect(refused.status, refused.body).toBe(400);
    expect(refused.json<{ errors: Record<string, string> }>().errors).toEqual({ imageUrl: FOREIGN });
    const changed = await request(`/api/admin/events/${world.a1.event.id}`, {
      method: "PUT",
      jar: owner,
      json: { imageUrl: "https://bilder.example/a.jpg" },
    });
    expect(changed.status).toBe(400);
    const activity = await request(`/api/admin/resources/${world.a1.resource.id}`, {
      method: "PUT",
      jar: owner,
      json: { imageUrl: "https://bilder.example/a.jpg" },
    });
    expect(activity.status, activity.body).toBe(400);
    expect(activity.json<{ errors: Record<string, string> }>().errors.imageUrl).toBe(FOREIGN);

    const { url } = (await upload("events", owner)).json<{ url: string }>();
    const saved = await request("/api/admin/events", { method: "POST", jar: owner, json: event(url) });
    expect(saved.status, saved.body).toBe(201);
    expect(saved.json<{ imageUrl: string }>().imageUrl).toBe(url);
    const picture = (await upload("resources", owner)).json<{ url: string }>().url;
    const kept = await request(`/api/admin/resources/${world.a1.resource.id}`, { method: "PUT", jar: owner, json: { imageUrl: picture } });
    expect(kept.status, kept.body).toBe(200);
    // And a picture can be taken away again.
    const removed = await request(`/api/admin/resources/${world.a1.resource.id}`, { method: "PUT", jar: owner, json: { imageUrl: null } });
    expect(removed.status, removed.body).toBe(200);
  });

  // S2CD-3: "a file of this app" also was another restaurant's upload.
  it("takes an upload of this restaurant or a picture the app ships, not another restaurant's upload", async () => {
    const theirs = (await upload("events", foreign)).json<{ url: string }>().url;
    expect(theirs).toContain(`/uploads/${world.b1.restaurant.id}/`);
    const eventUrl = `/api/admin/events/${world.a1.event.id}`;
    const activityUrl = `/api/admin/resources/${world.a1.resource.id}`;
    const put = (url: string, imageUrl: string | null) => request(url, { method: "PUT", jar: owner, json: { imageUrl } });

    for (const address of [theirs, `/uploads/${world.b1.restaurant.id}/logo.webp`, `/uploads/${world.a1.restaurant.id}/../${world.b1.restaurant.id}/logo.webp`]) {
      const created = await request("/api/admin/events", { method: "POST", jar: owner, json: event(address) });
      expect(created.status, `${address}: ${created.body}`).toBe(400);
      expect(created.json<{ errors: Record<string, string> }>().errors).toEqual({ imageUrl: FOREIGN });
      for (const url of [eventUrl, activityUrl]) {
        const changed = await put(url, address);
        expect(changed.status, `${url} ${address}: ${changed.body}`).toBe(400);
        expect(changed.json<{ errors: Record<string, string> }>().errors).toEqual({ imageUrl: FOREIGN });
      }
      const activity = await request("/api/admin/resources", { method: "POST", jar: owner, json: { name: `Bahn ${Math.random().toString(36).slice(2, 8)}`, imageUrl: address } });
      expect(activity.status, activity.body).toBe(400);
    }

    // Its own upload and a shipped picture are taken.
    const ours = (await upload("events", owner)).json<{ url: string }>().url;
    for (const address of [ours, "/photos/terrace-900.webp"]) {
      expect((await put(eventUrl, address)).status).toBe(200);
      expect((await put(activityUrl, address)).status).toBe(200);
    }

    // A row that holds such an address from before: the form sends it back
    // with every save, and that is not refused. Guests are not shown it.
    await db.update(schema.events).set({ imageUrl: theirs, published: true }).where(eq(schema.events.id, world.a1.event.id));
    await db.update(schema.resources).set({ imageUrl: theirs }).where(eq(schema.resources.id, world.a1.resource.id));
    const sameEvent = await request(eventUrl, { method: "PUT", jar: owner, json: { imageUrl: theirs, title: "Weinabend mit altem Bild" } });
    expect(sameEvent.status, sameEvent.body).toBe(200);
    expect(sameEvent.json<{ imageUrl: string; title: string }>()).toMatchObject({ imageUrl: theirs, title: "Weinabend mit altem Bild" });
    const sameActivity = await request(activityUrl, { method: "PUT", jar: owner, json: { imageUrl: theirs, description: "wie zuvor" } });
    expect(sameActivity.status, sameActivity.body).toBe(200);
    const slug = world.a1.restaurant.slug;
    const events = await tenantRequest(slug, `/api/booking/${slug}/events`);
    const activities = await tenantRequest(slug, `/api/booking/${slug}/resources`);
    expect(events.status).toBe(200);
    expect(activities.status).toBe(200);
    expect(events.body).not.toContain(world.b1.restaurant.id);
    expect(activities.body).not.toContain(world.b1.restaurant.id);
    // Its own picture is shown.
    expect((await put(eventUrl, ours)).status).toBe(200);
    expect((await tenantRequest(slug, `/api/booking/${slug}/events`)).body).toContain(ours);
  });

  it("is not handed to guests when it was stored before", async () => {
    const { restaurant, resource } = world.a1;
    await db.update(schema.resources).set({ imageUrl: "https://bilder.example/kegelbahn.jpg" }).where(eq(schema.resources.id, resource.id));
    await db.insert(schema.events).values({
      restaurantId: restaurant.id,
      title: "Altes Bild",
      slug: "altes-bild",
      startsAt: new Date(Date.now() + 5 * 86_400_000),
      endsAt: new Date(Date.now() + 5 * 86_400_000 + 3 * 3_600_000),
      published: true,
      imageUrl: "https://bilder.example/abend.jpg",
    });
    const slug = restaurant.slug;
    const events = await tenantRequest(slug, `/api/booking/${slug}/events`);
    const activities = await tenantRequest(slug, `/api/booking/${slug}/resources`);
    expect(events.status).toBe(200);
    expect(activities.status).toBe(200);
    expect(events.body).not.toContain("bilder.example");
    expect(activities.body).not.toContain("bilder.example");
    const old = events.json<{ events: { title: string; imageUrl: string | null }[] }>().events.find((e) => e.title === "Altes Bild");
    expect(old?.imageUrl).toBeNull();
  });
});

// S2LP-1 and S2LP-2: logo, hero and share image of the booking page.
describe("logo, hero and share image", () => {
  function imageForm(content: Buffer, type: string, kind: "logo" | "hero" | "og" | "menu") {
    const boundary = "----platzeo-test-boundary";
    const body = Buffer.concat([
      Buffer.from(
        [
          `--${boundary}`,
          'Content-Disposition: form-data; name="type"',
          "",
          kind,
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="bild.png"',
          `Content-Type: ${type}`,
          "",
          "",
        ].join("\r\n"),
      ),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return { body, headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` } };
  }
  const uploadImage = (jar: CookieJar, content: Buffer, type: string, kind: "logo" | "hero" | "og" | "menu") =>
    request("/api/admin/upload", { method: "POST", jar, ...imageForm(content, type, kind) });

  afterAll(async () => {
    for (const id of [world.a1.restaurant.id, world.b1.restaurant.id]) {
      for (const name of ["logo.webp", "logo.mail.png", "hero.webp", "og.webp"]) {
        await rm(path.join(process.cwd(), "public", "uploads", id, name), { force: true });
      }
    }
  });

  it("are judged by their content, not by the type they are sent with", async () => {
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'><script>alert(1)</script></svg>");
    for (const kind of ["logo", "hero", "og"] as const) {
      const res = await uploadImage(owner, svg, "image/png", kind);
      expect(res.status, res.body).toBe(400);
      expect(res.json<{ code: string; error: string }>()).toMatchObject({
        code: "UPLOAD_REFUSED",
        error: "Nur JPEG, PNG und WebP sind erlaubt.",
      });
    }
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
    expect((await uploadImage(owner, gif, "image/png", "logo")).status).toBe(400);
    const ok = await uploadImage(owner, png, "image/jpeg", "hero");
    expect(ok.status, ok.body).toBe(200);
  });

  it("take a menu as a PDF, serve it as nothing else, and drop it with its link", async () => {
    const page = Buffer.from("<!doctype html><script>alert(1)</script>");
    expect((await uploadImage(owner, page, "application/pdf", "menu")).status).toBe(400);
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
    const stored = await uploadImage(owner, pdf, "application/pdf", "menu");
    expect(stored.status, stored.body).toBe(200);
    const { url } = stored.json<{ url: string }>();
    const at = new URL(url).pathname;
    expect(at).toBe(`/uploads/${world.a1.restaurant.id}/menu.pdf`);
    const { slug } = world.a1.restaurant;
    expect((await tenantRequest(slug, "/")).body).toContain(at);

    const served = await request(at);
    expect(served.headers).toMatchObject({ "content-type": "application/pdf", "x-content-type-options": "nosniff" });

    const cleared = await request("/api/admin/restaurant", { method: "PUT", jar: owner, json: { menuUrl: "" } });
    expect(cleared.status, cleared.body).toBe(200);
    expect((await request(at)).status).toBe(404);
  });

  it("take an upload of this restaurant or a picture the app ships, not another restaurant's upload", async () => {
    const theirs = await uploadImage(foreign, png, "image/png", "logo");
    expect(theirs.status, theirs.body).toBe(200);
    const [b1] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, world.b1.restaurant.id));
    const foreignLogo = b1.logoUrl!;
    expect(foreignLogo).toContain(`/uploads/${world.b1.restaurant.id}/logo.webp`);

    const put = (json: Record<string, unknown>) => request("/api/admin/restaurant", { method: "PUT", jar: owner, json });
    for (const key of ["logoUrl", "heroImageUrl", "ogImageUrl"] as const) {
      const res = await put({ [key]: foreignLogo });
      expect(res.status, `${key}: ${res.body}`).toBe(400);
      expect(res.json<{ errors: Record<string, string> }>().errors).toEqual({ [key]: FOREIGN });
    }
    const [a1] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, world.a1.restaurant.id));
    expect([a1.logoUrl, a1.heroImageUrl, a1.ogImageUrl]).not.toContain(foreignLogo);

    // Its own upload and a shipped picture are taken.
    const own = `/uploads/${world.a1.restaurant.id}/hero.webp?v=abc`;
    expect((await put({ heroImageUrl: own, logoUrl: "/logos/platzeo-header.png" })).status).toBe(200);

    // A row that holds such an address from before may be saved again
    // unchanged; guests are not shown it.
    await db.update(schema.restaurants).set({ logoUrl: foreignLogo }).where(eq(schema.restaurants.id, world.a1.restaurant.id));
    const same = await put({ logoUrl: foreignLogo, name: a1.name });
    expect(same.status, same.body).toBe(200);
    const slug = world.a1.restaurant.slug;
    const page = await tenantRequest(slug, `/api/booking/${slug}`);
    expect(page.status).toBe(200);
    expect(page.body).not.toContain(world.b1.restaurant.id);
    expect(page.json<{ logoUrl: string | null; heroImageUrl: string | null }>()).toMatchObject({ logoUrl: null, heroImageUrl: own });
  });
});
