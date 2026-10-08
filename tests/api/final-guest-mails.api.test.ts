/**
 * What the second verification wave found around the restaurant's contact
 * address and its guest mails (`.full-pass/verify/guest2.md`):
 *
 *  - V2G-601: sign-up stored the login address of whoever signed up as the
 *    restaurant's contact address, and the public page of a restaurant
 *    without a phone number showed it.
 *  - V2G-603 / LG-04: the look of a guest mail was looked up by the
 *    restaurant's name and e-mail address, so a restaurant without an address
 *    sent its mails in platzeo's look.
 *  - V2G-602 / H2-05: the loyalty card mail had neither the restaurant's look
 *    nor a Reply-To.
 *  - AC-220: the details of a guest mail sat in a grey bordered box.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { MAILPIT_URL, uniqueEmail, uniqueSlug } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, tenantRequest, type CookieJar } from "../helpers/http";
import { clearInbox, mailLink, waitForMail, type Mail } from "../helpers/mailpit";
import { buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

const DATE = addDaysStr(todayStr(), 3);
const PLATZEO_GREEN = "#14422b";
const BRAND = "#c2410c";
const PASSWORD = "Sicheres-Passwort-2026";

async function replyToOf(mail: Mail): Promise<string[]> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/message/${mail.id}`);
  const message = (await res.json()) as { ReplyTo?: { Address: string }[] | null };
  return (message.ReplyTo ?? []).map((r) => r.Address);
}

function booking(overrides: Record<string, unknown> = {}) {
  return {
    date: DATE,
    time: "18:00",
    partySize: 2,
    firstName: "Erika",
    lastName: "Mustermann",
    email: uniqueEmail("guest"),
    phone: "0611 123456",
    ...overrides,
  };
}

beforeAll(async () => {
  await resetDb();
  await clearInbox();
}, 120_000);

describe("the restaurant's contact address after sign-up (V2G-601)", () => {
  const email = uniqueEmail("signup");
  const slug = uniqueSlug("neu");
  let restaurantId: string;
  let owner: CookieJar;

  it("starts empty: the login address is not the restaurant's address", async () => {
    const res = await request("/api/signup", {
      json: {
        firstName: "Nora",
        lastName: "Neu",
        email,
        restaurantName: "Stube Neu",
        slug,
        city: "Mainz",
        confirmationMode: "instant",
        slotIntervalMinutes: 30,
        maxPartySize: 8,
      },
    });
    expect(res.status, res.body).toBe(201);
    restaurantId = res.json<{ restaurantId: string }>().restaurantId;

    const [row] = await db
      .select({ email: schema.restaurants.email, ownerEmail: schema.restaurants.ownerEmail, phone: schema.restaurants.phone })
      .from(schema.restaurants)
      .where(eq(schema.restaurants.id, restaurantId));
    expect(row.email ?? "").toBe("");
    expect(row.phone ?? "").toBe("");
    // The internal copy for platform and billing stays.
    expect(row.ownerEmail).toBe(email);
  });

  it("shows no address on the public page and the embed before the invitation is opened", async () => {
    for (const path of ["/", "/embed", "/embed?lang=en"]) {
      const page = await tenantRequest(slug, path);
      expect(page.status, path).toBe(200);
      expect(page.body, path).not.toContain(email);
      expect(page.body, path).not.toContain("mailto:");
    }
    const api = await request(`/api/booking/${slug}`);
    expect(api.body).not.toContain(email);
  });

  it("the first-steps guide knows that the contact data is missing, and that it is there once entered", async () => {
    const mail = await waitForMail({ to: email, subject: "Konto aktivieren" });
    const token = new URL(mailLink(mail, "/invite?token=")).searchParams.get("token")!;
    const accept = await request("/api/auth/accept-invite", { json: { token, password: PASSWORD } });
    expect(accept.status, accept.body).toBe(200);
    owner = await login(email, PASSWORD);

    const before = await request("/api/admin/setup", { jar: owner });
    expect(before.status, before.body).toBe(200);
    expect(before.json<{ hasContact: boolean }>().hasContact).toBe(false);

    const contact = uniqueEmail("kontakt");
    const saved = await request("/api/admin/restaurant", { method: "PUT", jar: owner, json: { email: contact } });
    expect(saved.status, saved.body).toBe(200);

    const after = await request("/api/admin/setup", { jar: owner });
    expect(after.json<{ hasContact: boolean }>().hasContact).toBe(true);

    // Now it is the restaurant's own address, and the closed page of a
    // restaurant without a phone number names it (VB-005).
    const page = await tenantRequest(slug, "/");
    expect(page.body).toContain(contact);
    expect(page.body).not.toContain(email);
  });
});

describe("guest mails take the restaurant's look by its id (V2G-603, LG-04)", () => {
  let withoutAddress: OwnedRestaurant;
  let withAddress: OwnedRestaurant;

  beforeAll(async () => {
    withoutAddress = await createOwnedRestaurant({ name: "Ohne Adresse", email: "", primaryColor: BRAND });
    // Two restaurants with one name and one address kept the platzeo look.
    withAddress = await createOwnedRestaurant({ name: "Zwilling", primaryColor: BRAND });
    await createOwnedRestaurant({ name: "Zwilling", email: withAddress.restaurant.email, primaryColor: "#1d4ed8" });
  });

  it("a restaurant without a contact address sends in its colour, without a Reply-To", async () => {
    const body = booking();
    const res = await request(`/api/booking/${withoutAddress.restaurant.slug}/reserve`, { json: body });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    expect(mail.html).toContain(BRAND);
    expect(mail.html.toLowerCase()).not.toContain(PLATZEO_GREEN);
    // Nobody's login address stands in for the missing contact address.
    expect(await replyToOf(mail)).toEqual([]);
    expect(mail.html).not.toContain(withoutAddress.owner.email);
  });

  // S2GU-03, FG-01: the mail ended "erreichen Sie Ohne Adresse." with no way
  // to do so, and an answer to it went to the no-reply mailbox.
  it("a restaurant without address and phone says that the mail cannot be answered", async () => {
    await db.update(schema.restaurants).set({ phone: "" }).where(eq(schema.restaurants.id, withoutAddress.restaurant.id));
    const body = booking({ time: "18:30" });
    const res = await request(`/api/booking/${withoutAddress.restaurant.slug}/reserve`, { json: body });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    const text = mail.text.replace(/\s+/g, " ");
    expect(text).toContain("Auf diese E-Mail können Sie nicht antworten. Ansehen und stornieren können Sie über den Link oben.");
    expect(text).not.toMatch(/erreichen Sie Ohne Adresse\s*\./);
    // With a contact address the mail offers the answer, and it arrives there.
    await db.update(schema.restaurants).set({ phone: "" }).where(eq(schema.restaurants.id, withAddress.restaurant.id));
    const second = booking({ time: "18:30" });
    expect((await request(`/api/booking/${withAddress.restaurant.slug}/reserve`, { json: second })).status).toBe(201);
    const answerable = await waitForMail({ to: second.email, subject: "Reservierung bestätigt" });
    expect(answerable.text.replace(/\s+/g, " ")).toContain("erreichen Sie Zwilling mit einer Antwort auf diese E-Mail.");
    expect(await replyToOf(answerable)).toEqual([withAddress.restaurant.email]);
  });

  it("two restaurants with the same name and address each send in their own colour", async () => {
    const body = booking({ time: "19:00" });
    const res = await request(`/api/booking/${withAddress.restaurant.slug}/reserve`, { json: body });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    expect(mail.html).toContain(BRAND);
    expect(mail.html).not.toContain("#1d4ed8");
    expect(await replyToOf(mail)).toEqual([withAddress.restaurant.email]);
  });

  it("presents the details without a box (AC-220)", async () => {
    const body = booking({ time: "20:00" });
    const res = await request(`/api/booking/${withAddress.restaurant.slug}/reserve`, { json: body });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: body.email, subject: "Reservierung bestätigt" });
    // The old panel: grey fill with a border all round and rounded corners.
    expect(mail.html).not.toMatch(/background-color:#f7f7f5;border:1px solid/);
    expect(mail.html).not.toMatch(/border-radius:8px;margin:20px 0/);
    expect(mail.html).toContain(DATE.slice(0, 4));
  });
});

describe("the loyalty card mail (V2G-602, H2-05)", () => {
  let world: RolesWorld;
  let owner: CookieJar;

  beforeAll(async () => {
    world = await buildRolesWorld();
    owner = await sessionOf(world.members.restaurant_owner);
    await db
      .update(schema.restaurants)
      .set({ primaryColor: BRAND })
      .where(eq(schema.restaurants.id, world.a1.restaurant.id));
  }, 120_000);

  it("carries the restaurant's colour and its address as Reply-To", async () => {
    const email = uniqueEmail("karte");
    const res = await request("/api/admin/loyalty/cards", {
      method: "POST",
      jar: owner,
      json: { firstName: "Karla", lastName: "Karte", email, phone: "+49 69 5550100", sendEmail: true },
    });
    expect(res.status, res.body).toBe(201);
    const mail = await waitForMail({ to: email, subject: "Treuekarte" });
    expect(mail.html).toContain(BRAND);
    expect(mail.html.toLowerCase()).not.toContain(PLATZEO_GREEN);
    expect(await replyToOf(mail)).toEqual([world.a1.restaurant.email]);
    expect(mail.html).not.toMatch(/background-color:#f7f7f5;border-radius:8px/);
  });
});
