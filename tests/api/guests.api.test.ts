/**
 * Guests in the admin API: the export a restaurant hands to a guest who asks
 * what is stored (GET /api/admin/guests/[id]/export), the deletion that
 * takes the person out of everything that stays (DELETE
 * /api/admin/guests/[id]), and editing the e-mail address.
 *
 * Who may do what: owner exports and deletes, manager exports, host and
 * below neither. Another restaurant's guest does not exist (404).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { request, type CookieJar } from "../helpers/http";
import { buildRolesWorld, enterRestaurant, pairDevice, sessionOf, type RolesWorld } from "../helpers/roles";
import { addDaysStr, todayStr } from "@/lib/dates";
import { DELETED_GUEST_EMAIL, WALKIN_GUEST_EMAIL } from "@/lib/guest-placeholder";

const token = () => randomBytes(18).toString("base64url");
const DAY = 24 * 3600 * 1000;

let world: RolesWorld;
let owner: CookieJar;
let manager: CookieJar;
let host: CookieJar;
let foreign: CookieJar;
let counter = 0;

type Person = Awaited<ReturnType<typeof person>>;

/** The JSON export, as far as the tests look into it. */
type Exported = {
  restaurant: string;
  gast: Record<string, unknown>;
  reservierungen: Array<Record<string, unknown>>;
  treuekarten: Array<Record<string, unknown> & { buchungen: Array<{ art: string }> }>;
  veranstaltungen: Array<Record<string, unknown>>;
  aktivitaeten: Array<Record<string, unknown>>;
};

/** A guest of A1 with one row of everything a restaurant can store about a person. */
async function person(options: { restaurant?: "a1" | "b1"; email?: string; phone?: string; accountId?: string } = {}) {
  counter += 1;
  const rows = world[options.restaurant ?? "a1"];
  const restaurantId = rows.restaurant.id;
  const lastName = `Löschbar${counter}`;
  const email = options.email ?? uniqueEmail("erika");
  const today = todayStr();

  const [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId,
      firstName: "Erika",
      lastName,
      email,
      phone: options.phone ?? "+49 176 5550100",
      notes: "Allergie: Nüsse",
      marketingConsent: true,
      noShowCount: 1,
      accountId: options.accountId ?? null,
    })
    .returning();

  const [visit, cancelled, noShow] = await db
    .insert(schema.reservations)
    .values([
      {
        restaurantId,
        guestId: guest.id,
        tableId: rows.table.id,
        date: addDaysStr(today, -10),
        time: "19:00",
        partySize: 4,
        status: "completed",
        occasion: "Geburtstag",
        notes: "Fensterplatz, Torte mitgebracht",
        customFields: [{ label: "Kinderstuhl", value: "Ja" }],
        source: "online",
      },
      { restaurantId, guestId: guest.id, date: addDaysStr(today, -40), time: "12:30", partySize: 2, status: "cancelled", source: "phone" },
      { restaurantId, guestId: guest.id, date: addDaysStr(today, -3), time: "20:15", partySize: 2, status: "no_show", source: "online" },
    ])
    .returning();
  await db.insert(schema.reservationManageTokens).values({ reservationId: visit.id, token: token() });
  await db
    .insert(schema.bookingVerifications)
    .values({ reservationId: cancelled.id, token: token(), expiresAt: new Date(Date.now() + DAY) });
  const [push] = await db
    .insert(schema.pushOutbox)
    .values({
      restaurantId,
      kind: "reservation.created",
      reservationId: visit.id,
      payload: { guestName: `E. ${lastName}`, date: visit.date, time: "19:00", partySize: 4 },
      status: "done",
    })
    .returning();

  const [card] = await db
    .insert(schema.loyaltyCards)
    .values({
      programId: rows.program.id,
      guestId: guest.id,
      accountId: options.accountId ?? null,
      cardNumber: `C-${token().slice(0, 12)}`,
      qrToken: token(),
      stampCount: 3,
      adminNotes: "Karte am Tresen ausgestellt",
    })
    .returning();
  await db.insert(schema.loyaltyTransactions).values([
    { cardId: card.id, reservationId: visit.id, type: "earn", delta: 1, note: "Besuch" },
    { cardId: card.id, type: "redeem", delta: -10, note: "Hauptgericht" },
  ]);

  const past = new Date(Date.now() - 20 * DAY);
  const [event] = await db
    .insert(schema.events)
    .values({ restaurantId, title: "Sommerfest", slug: uniqueSlug("fest"), startsAt: past, endsAt: new Date(past.getTime() + 3 * 3600 * 1000) })
    .returning();
  const [signup, otherSignup] = await db
    .insert(schema.eventSignups)
    .values([
      // Written with capitals: the address is the same one.
      { eventId: event.id, firstName: "Erika", lastName, email: email.toUpperCase(), phone: "+49 176 5550100", partySize: 3, notes: "vegetarisch" },
      { eventId: event.id, firstName: "Otto", lastName: "Anders", email: uniqueEmail("otto"), partySize: 2, notes: "kommt später" },
    ])
    .returning();

  const played = new Date(Date.now() - 15 * DAY);
  const [booking] = await db
    .insert(schema.resourceBookings)
    .values({
      restaurantId,
      resourceId: rows.resource.id,
      guestId: guest.id,
      startsAt: played,
      endsAt: new Date(played.getTime() + 3600 * 1000),
      partySize: 6,
      status: "completed",
      priceCents: 2450,
      notes: "Queue bitte bereitlegen",
    })
    .returning();
  await db.insert(schema.resourceBookingManageTokens).values({ bookingId: booking.id, token: token() });

  const short = `E. ${lastName}`;
  const label = `${short}, ${visit.date.slice(8, 10)}.${visit.date.slice(5, 7)}. 19:00 Uhr, 4 Pers.`;
  await db.insert(schema.auditLog).values([
    {
      restaurantId,
      area: "reservations",
      action: "reservation.created",
      actorKind: "guest",
      actorId: guest.id,
      actorName: short,
      entityType: "reservation",
      entityId: visit.id,
      entityLabel: label,
      summary: `Reservierung angelegt: ${label}`,
      changes: [
        { field: "status", from: null, to: "confirmed" },
        { field: "occasion", from: null, to: "Geburtstag" },
      ],
    },
    {
      restaurantId,
      area: "guests",
      action: "guest.updated",
      actorKind: "user",
      actorName: "Kathrin Berger",
      entityType: "guest",
      entityId: guest.id,
      entityLabel: short,
      summary: `Gast geändert: ${short}`,
      changes: [{ field: "notes", from: null, to: "(geändert)" }],
    },
    {
      restaurantId,
      area: "loyalty",
      action: "loyalty.stamped",
      actorKind: "user",
      actorName: "Kathrin Berger",
      entityType: "loyalty_card",
      entityId: card.id,
      entityLabel: short,
      summary: `Stempel oder Punkte gutgeschrieben: ${short}`,
    },
  ]);

  const [delivery, otherDelivery] = await db
    .insert(schema.webhookDeliveries)
    .values([
      {
        webhookId: rows.webhook.id,
        event: "reservation.created",
        statusCode: 200,
        success: true,
        requestBody: JSON.stringify({ event: "reservation.created", data: { guest: { id: guest.id, email, lastName } } }),
        responseBody: "ok",
      },
      { webhookId: rows.webhook.id, event: "reservation.created", statusCode: 200, success: true, requestBody: '{"data":{"guest":{"id":"somebody-else"}}}' },
    ])
    .returning();
  // Webhook deliveries that still wait for a retry (H2-I-2): one carries the guest, one somebody else.
  await db.insert(schema.webhookOutbox).values([
    { webhookId: rows.webhook.id, event: "guest.updated", body: JSON.stringify({ outboxOf: guest.id, guest: { email } }) },
    { webhookId: rows.webhook.id, event: "guest.updated", body: JSON.stringify({ outboxOf: "somebody-else" }) },
  ]);

  return { guest, lastName, email, visit, cancelled, noShow, card, event, signup, otherSignup, booking, push, delivery, otherDelivery, restaurantId };
}

/** The audit entries of a restaurant, oldest first. */
function auditOf(restaurantId: string, action?: string) {
  return db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.restaurantId, restaurantId), action ? eq(schema.auditLog.action, action) : undefined))
    .orderBy(asc(schema.auditLog.id));
}

const one = async <T>(query: Promise<T[]>) => (await query)[0];
const guestRow = (id: string) => one(db.select().from(schema.guests).where(eq(schema.guests.id, id)));
const exportPath = (id: string, format = "json") => `/api/admin/guests/${id}/export?format=${format}`;
const guestPath = (id: string) => `/api/admin/guests/${id}`;
const message = (res: { json<T>(): T }) => res.json<{ error: string; code?: string }>();

beforeAll(async () => {
  await resetDb();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  manager = await sessionOf(world.members.manager);
  host = await sessionOf(world.members.host);
  foreign = await sessionOf(world.foreignOwner);
}, 120_000);

// ── Export ──────────────────────────────────────────────────────────

describe("export of a guest's data", () => {
  let p: Person;
  beforeAll(async () => {
    p = await person();
  });

  it("gives the owner everything about the person as JSON, as a download", async () => {
    const res = await request(exportPath(p.guest.id), { jar: owner });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["cache-control"]).toBe("no-store");
    const disposition = String(res.headers["content-disposition"]);
    expect(disposition).toContain(`attachment; filename="Gastdaten_Erika-Loeschbar${p.lastName.slice(8)}_${todayStr()}.json"`);
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent(`Gastdaten_Erika-${p.lastName}_${todayStr()}.json`)}`);

    const data = res.json<Exported>();
    expect(data.restaurant).toBe(world.a1.restaurant.name);
    expect(data.gast).toMatchObject({
      vorname: "Erika",
      nachname: p.lastName,
      email: p.email,
      telefon: "+49 176 5550100",
      notizen: "Allergie: Nüsse",
      newsletter: true,
      noShows: 1,
      gastkonto: false,
    });
    // Newest first.
    expect(data.reservierungen.map((r) => r.datum)).toEqual([p.noShow.date, p.visit.date, p.cancelled.date]);
    expect(data.reservierungen[1]).toMatchObject({
      uhrzeit: "19:00",
      personen: 4,
      status: "Abgeschlossen",
      tisch: world.a1.table.name,
      anlass: "Geburtstag",
      notizen: "Fensterplatz, Torte mitgebracht",
      zusatzangaben: [{ frage: "Kinderstuhl", antwort: "Ja" }],
      kanal: "Online",
    });
    expect(data.reservierungen[2]).toMatchObject({ status: "Storniert", kanal: "Telefon", tisch: "" });
    expect(data.treuekarten).toHaveLength(1);
    expect(data.treuekarten[0]).toMatchObject({ kartennummer: p.card.cardNumber, stempel: 3, interneNotiz: "Karte am Tresen ausgestellt" });
    expect(data.treuekarten[0].buchungen.map((b) => b.art).sort()).toEqual(["Einlösung", "Gutschrift"]);
    expect(data.veranstaltungen).toHaveLength(1);
    expect(data.veranstaltungen[0]).toMatchObject({ veranstaltung: "Sommerfest", personen: 3, notizen: "vegetarisch" });
    expect(data.aktivitaeten).toHaveLength(1);
    expect(data.aktivitaeten[0]).toMatchObject({ aktivitaet: world.a1.resource.name, personen: 6, preisEuro: 24.5, notizen: "Queue bitte bereitlegen" });
    // Nobody else's records.
    expect(res.body).not.toContain("Otto");
    expect(res.body).not.toContain(world.a1.guest.lastName);
  });

  it("gives a CSV that Excel in Germany opens: byte order mark, semicolons, CRLF", async () => {
    const res = await request(exportPath(p.guest.id, "csv"), { jar: owner });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(String(res.headers["content-disposition"])).toContain(`_${todayStr()}.csv"`);
    expect([...res.buffer.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = res.body.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe(`Gespeicherte Daten;Erika ${p.lastName}`);
    for (const title of ["Gast", "Reservierungen", "Treuekarten", "Buchungen auf Treuekarten", "Anmeldungen zu Veranstaltungen", "Buchungen von Aktivitäten"]) {
      expect(lines, title).toContain(title);
    }
    const visit = lines.find((l) => l.includes("Fensterplatz"))!;
    // The empty one is the number given with the booking.
    expect(visit.split(";").slice(1, 8)).toEqual(["19:00", "4", "90", "Abgeschlossen", world.a1.table.name, "", "Geburtstag"]);
    expect(res.body).toContain(p.email);
    expect(res.body).not.toMatch(/\d{2}:\d{2}:\d{2}/);
  });

  it("records who exported, without the data", async () => {
    const entries = (await auditOf(world.a1.restaurant.id, "guest.exported")).filter((e) => e.entityId === p.guest.id);
    expect(entries.map((e) => e.meta)).toEqual([{ format: "json" }, { format: "csv" }]);
    expect(entries[0].actorUserId).toBe(world.members.restaurant_owner.user.id);
    const text = JSON.stringify(entries);
    expect(text).not.toContain(p.email);
    expect(text).not.toContain("Nüsse");
    expect(text).not.toContain("5550100");
  });

  it("lets the manager export too, and nobody below", async () => {
    expect((await request(exportPath(p.guest.id), { jar: manager })).status).toBe(200);
    const refused = await request(exportPath(p.guest.id), { jar: host });
    expect(refused.status).toBe(403);
    expect(message(refused).error).toBe("Dafür fehlt Ihnen die Berechtigung.");
    for (const role of ["service", "viewer", "accountant"] as const) {
      const jar = await sessionOf(world.members[role]);
      expect((await request(exportPath(p.guest.id), { jar })).status, role).toBe(403);
    }
    expect((await request(exportPath(p.guest.id))).status).toBe(401);
  });

  it("is for people: a staff device of the owner and platform support get nothing", async () => {
    const device = await pairDevice(world.members.restaurant_owner.user.id, world.a1.restaurant.id);
    expect((await request(exportPath(p.guest.id), { bearer: device.token })).status).toBe(403);
    expect((await request(guestPath(p.guest.id), { method: "DELETE", bearer: device.token })).status).toBe(403);

    const support = await sessionOf(world.platformSupport);
    expect(await enterRestaurant(support, world.a1.restaurant.id)).toBe(200);
    expect((await request(guestPath(p.guest.id), { jar: support })).status).toBe(200);
    expect((await request(exportPath(p.guest.id), { jar: support })).status).toBe(403);
    expect((await request(guestPath(p.guest.id), { method: "DELETE", jar: support })).status).toBe(403);
    expect(await guestRow(p.guest.id)).toBeDefined();
  });

  it("answers 404 for a guest of another restaurant, in both directions", async () => {
    const theirs = await request(exportPath(p.guest.id), { jar: foreign });
    expect(theirs.status).toBe(404);
    expect(theirs.body).not.toContain(p.lastName);
    expect((await request(exportPath(world.b1.guest.id), { jar: owner })).status).toBe(404);
    expect((await request(exportPath(world.b1.guest.id, "csv"), { jar: owner })).status).toBe(404);
  });

  it("answers in German for a format or an id that does not exist", async () => {
    const format = await request(exportPath(p.guest.id, "xlsx"), { jar: owner });
    expect(format.status).toBe(400);
    expect(message(format).error).toBe("Dieses Format gibt es nicht. Möglich sind JSON und CSV.");
    expect((await request(exportPath("not-an-id"), { jar: owner })).status).toBe(404);
    expect((await request(guestPath("not-an-id"), { jar: owner })).status).toBe(404);
    expect((await request(guestPath("not-an-id"), { method: "DELETE", jar: owner })).status).toBe(404);
  });

  it("exports a guest known by phone only with an empty address", async () => {
    const caller = await person({ email: `tel-01765550199-anrufer${counter}@platzeo.invalid` });
    await db.delete(schema.eventSignups).where(eq(schema.eventSignups.id, caller.signup.id));
    const json = await request(exportPath(caller.guest.id), { jar: owner });
    expect(json.status).toBe(200);
    expect(json.json<Exported>().gast.email).toBe("");
    // The placeholder address matches no signup of anybody.
    expect(json.json<Exported>().veranstaltungen).toEqual([]);
    const csv = await request(exportPath(caller.guest.id, "csv"), { jar: owner });
    expect(json.body + csv.body).not.toContain("platzeo.invalid");
  });
});

// ── Delete ──────────────────────────────────────────────────────────

describe("deleting a guest", () => {
  it("is the owner's: manager and host are refused and nothing changes", async () => {
    const p = await person();
    for (const jar of [manager, host]) {
      const res = await request(guestPath(p.guest.id), { method: "DELETE", jar });
      expect(res.status).toBe(403);
      expect(message(res).error).toBe("Dafür fehlt Ihnen die Berechtigung.");
    }
    expect((await request(guestPath(p.guest.id), { method: "DELETE" })).status).toBe(401);
    expect(await guestRow(p.guest.id)).toMatchObject({ lastName: p.lastName, notes: "Allergie: Nüsse" });
    expect((await one(db.select().from(schema.reservations).where(eq(schema.reservations.id, p.visit.id))))?.guestId).toBe(p.guest.id);
  });

  it("answers 404 for a guest of another restaurant and leaves the guest alone", async () => {
    const p = await person();
    expect((await request(guestPath(p.guest.id), { method: "DELETE", jar: foreign })).status).toBe(404);
    expect((await request(guestPath(world.b1.guest.id), { method: "DELETE", jar: owner })).status).toBe(404);
    expect(await guestRow(p.guest.id)).toBeDefined();
    expect(await guestRow(world.b1.guest.id)).toBeDefined();
  });

  it("is refused while a reservation is still ahead, and says which", async () => {
    // The seeded guest of A1: a confirmed reservation today and an activity booking next week.
    const res = await request(guestPath(world.a1.guest.id), { method: "DELETE", jar: owner });
    expect(res.status).toBe(409);
    const body = res.json<{ error: string; code: string; open: { reservations: { id: string }[]; resourceBookings: number } }>();
    expect(body.code).toBe("GUEST_HAS_OPEN_BOOKINGS");
    const today = todayStr();
    expect(body.error).toContain(`eine offene Reservierung (${today.slice(8, 10)}.${today.slice(5, 7)}.${today.slice(0, 4)}, 19:00 Uhr)`);
    expect(body.error).toContain("eine offene Buchung einer Aktivität");
    expect(body.error).toContain("Bitte stornieren Sie diese zuerst oder schließen Sie sie ab");
    expect(body.open.reservations.map((r) => r.id)).toEqual([world.a1.reservation.id]);
    expect(body.open.resourceBookings).toBe(1);

    expect(await guestRow(world.a1.guest.id)).toBeDefined();
    expect((await one(db.select().from(schema.reservations).where(eq(schema.reservations.id, world.a1.reservation.id))))?.guestId).toBe(world.a1.guest.id);
    expect(await one(db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, world.a1.card.id)))).toBeDefined();
    expect(await auditOf(world.a1.restaurant.id, "guest.deleted")).toEqual([]);
  });

  it("is refused for a pending request tomorrow, a party at the table and a signup to a coming event; works once they are done", async () => {
    const p = await person();
    const [tomorrow] = await db
      .insert(schema.reservations)
      .values({ restaurantId: p.restaurantId, guestId: p.guest.id, date: addDaysStr(todayStr(), 1), time: "18:00", partySize: 2, status: "pending" })
      .returning();
    const refuse = async () => {
      const res = await request(guestPath(p.guest.id), { method: "DELETE", jar: owner });
      expect(res.status).toBe(409);
      return message(res).error;
    };
    expect(await refuse()).toContain("eine offene Reservierung");

    // Seated yesterday and never completed: the party still holds the table.
    await db.update(schema.reservations).set({ status: "seated", date: addDaysStr(todayStr(), -1) }).where(eq(schema.reservations.id, tomorrow.id));
    expect(await refuse()).toContain("eine offene Reservierung");

    await db.update(schema.reservations).set({ status: "completed" }).where(eq(schema.reservations.id, tomorrow.id));
    await db.insert(schema.eventSignups).values({ eventId: world.a1.event.id, firstName: "Erika", lastName: p.lastName, email: p.email });
    expect(await refuse()).toBe(
      "Dieser Gast hat noch eine Anmeldung zu einer kommenden Veranstaltung. Bitte stornieren Sie diese zuerst oder schließen Sie sie ab, danach können Sie den Gast löschen.",
    );

    await db.update(schema.eventSignups).set({ status: "cancelled" }).where(eq(schema.eventSignups.eventId, world.a1.event.id));
    const res = await request(guestPath(p.guest.id), { method: "DELETE", jar: owner });
    expect(res.status).toBe(200);
    expect(res.json<{ anonymised: unknown }>().anonymised).toEqual({ reservations: 4, loyaltyCards: 1, resourceBookings: 1, eventSignups: 2, auditEntries: 3 });
  });

  describe("by the owner", () => {
    let p: Person;
    let standInId: string;
    let unrelatedAudit: number;

    beforeAll(async () => {
      p = await person();
      const [row] = await db
        .insert(schema.auditLog)
        .values({
          restaurantId: p.restaurantId,
          area: "guests",
          action: "guest.updated",
          actorKind: "user",
          actorName: "Kathrin Berger",
          entityType: "guest",
          entityId: world.a1.guest.id,
          entityLabel: "G. Gast-a1",
          summary: "Gast geändert: G. Gast-a1",
        })
        .returning();
      unrelatedAudit = row.id;
      const res = await request(guestPath(p.guest.id), { method: "DELETE", jar: owner });
      expect(res.status).toBe(200);
      expect(res.json()).toEqual({
        ok: true,
        anonymised: { reservations: 3, loyaltyCards: 1, resourceBookings: 1, eventSignups: 1, auditEntries: 3 },
      });
    });

    it("removes the guest", async () => {
      expect(await guestRow(p.guest.id)).toBeUndefined();
      expect((await request(guestPath(p.guest.id), { jar: owner })).status).toBe(404);
      expect((await request(guestPath(p.guest.id), { method: "DELETE", jar: owner })).status).toBe(404);
      expect((await request(exportPath(p.guest.id), { jar: owner })).status).toBe(404);
    });

    it("keeps the reservations for the statistics, without anything personal", async () => {
      const rows = await db
        .select()
        .from(schema.reservations)
        .where(inArray(schema.reservations.id, [p.visit.id, p.cancelled.id, p.noShow.id]));
      expect(rows).toHaveLength(3);
      const visit = rows.find((r) => r.id === p.visit.id)!;
      expect(visit).toMatchObject({
        date: p.visit.date,
        time: "19:00:00",
        partySize: 4,
        status: "completed",
        tableId: world.a1.table.id,
        source: "online",
        notes: null,
        occasion: null,
        customFields: null,
      });
      expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["completed", "cancelled", "no_show"]));

      const standIn = await guestRow(visit.guestId);
      expect(standIn).toMatchObject({
        restaurantId: p.restaurantId,
        firstName: "Gelöschter Gast",
        lastName: "",
        email: DELETED_GUEST_EMAIL,
        phone: "",
        notes: null,
        accountId: null,
      });
      expect(new Set(rows.map((r) => r.guestId))).toEqual(new Set([visit.guestId]));
      standInId = visit.guestId;

      // What the admin shows for such a reservation.
      const shown = await request(`/api/admin/reservations/${p.visit.id}`, { jar: owner });
      expect(shown.status).toBe(200);
      expect(shown.body).not.toContain(p.lastName);
      expect(shown.body).not.toContain(p.email);
      expect(shown.body).not.toContain("Fensterplatz");
    });

    it("deletes the links the guest could manage the bookings with", async () => {
      const ids = [p.visit.id, p.cancelled.id, p.noShow.id];
      expect(await db.select().from(schema.reservationManageTokens).where(inArray(schema.reservationManageTokens.reservationId, ids))).toEqual([]);
      expect(await db.select().from(schema.bookingVerifications).where(inArray(schema.bookingVerifications.reservationId, ids))).toEqual([]);
      expect(await db.select().from(schema.resourceBookingManageTokens).where(eq(schema.resourceBookingManageTokens.bookingId, p.booking.id))).toEqual([]);
      expect(await db.select().from(schema.pushOutbox).where(eq(schema.pushOutbox.id, p.push.id))).toEqual([]);
    });

    it("deletes the loyalty card with its history", async () => {
      expect(await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, p.card.id))).toEqual([]);
      expect(await db.select().from(schema.loyaltyTransactions).where(eq(schema.loyaltyTransactions.cardId, p.card.id))).toEqual([]);
      // The programme and other guests' cards stay.
      expect(await one(db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, world.a1.card.id)))).toBeDefined();
    });

    it("blanks the event signup and keeps the head count; other people's signups stay", async () => {
      const mine = await one(db.select().from(schema.eventSignups).where(eq(schema.eventSignups.id, p.signup.id)));
      expect(mine).toMatchObject({
        firstName: "Gelöschter Gast",
        lastName: "",
        email: DELETED_GUEST_EMAIL,
        phone: "",
        notes: null,
        partySize: 3,
        status: "confirmed",
        guestAccountId: null,
      });
      const other = await one(db.select().from(schema.eventSignups).where(eq(schema.eventSignups.id, p.otherSignup.id)));
      expect(other).toMatchObject({ firstName: "Otto", lastName: "Anders", notes: "kommt später" });
    });

    it("keeps the activity booking without the person", async () => {
      const booking = await one(db.select().from(schema.resourceBookings).where(eq(schema.resourceBookings.id, p.booking.id)));
      expect(booking).toMatchObject({ guestId: standInId, notes: null, partySize: 6, status: "completed", priceCents: 2450 });
    });

    it("deletes the audit entries that name the guest and records the deletion without a name", async () => {
      const entries = await auditOf(p.restaurantId);
      const text = JSON.stringify(entries);
      expect(text).not.toContain(p.lastName);
      expect(text).not.toContain(p.email);
      // The log cannot be rewritten (the database refuses), so the entries are gone.
      expect(entries.filter((e) => e.entityType === "reservation" && e.entityId === p.visit.id)).toEqual([]);
      expect(entries.filter((e) => e.entityType === "loyalty_card" && e.entityId === p.card.id)).toEqual([]);
      expect(entries.filter((e) => e.actorKind === "guest" && e.actorId === p.guest.id)).toEqual([]);

      const about = entries.filter((e) => e.entityId === p.guest.id);
      expect(about.map((e) => e.action)).toEqual(["guest.deleted"]);
      expect(about[0]).toMatchObject({
        area: "guests",
        summary: "Gast gelöscht (Daten anonymisiert)",
        entityLabel: null,
        actorUserId: world.members.restaurant_owner.user.id,
        meta: { reservations: 3, loyaltyCards: 1, resourceBookings: 1, eventSignups: 1, auditEntries: 3 },
      });

      // Entries about other guests are not touched.
      expect(entries.find((e) => e.id === unrelatedAudit)).toMatchObject({ entityLabel: "G. Gast-a1", summary: "Gast geändert: G. Gast-a1" });
    });

    it("empties the webhook deliveries that carried the guest", async () => {
      expect(await one(db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.id, p.delivery.id)))).toMatchObject({
        requestBody: null,
        responseBody: null,
        event: "reservation.created",
      });
      expect((await one(db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.id, p.otherDelivery.id))))?.requestBody).toContain("somebody-else");
    });

    it("removes the webhook deliveries of the guest that still wait for a retry (H2-I-2)", async () => {
      const waitingOutbox = await db
        .select({ body: schema.webhookOutbox.body })
        .from(schema.webhookOutbox)
        .where(eq(schema.webhookOutbox.webhookId, p.delivery.webhookId));
      const outboxBodies = waitingOutbox.map((w) => w.body ?? "");
      expect(outboxBodies.some((b) => b.includes(p.guest.id) || b.includes(p.email))).toBe(false);
      expect(outboxBodies.some((b) => b.includes('"outboxOf":"somebody-else"'))).toBe(true);
    });

    it("keeps the stand-in row out of the guest list and away from every guest route", async () => {
      const list = await request("/api/admin/guests", { jar: owner });
      expect(list.status).toBe(200);
      const rows = list.json<{ id: string; email: string }[]>();
      expect(rows.some((g) => g.id === standInId)).toBe(false);
      expect(list.body).not.toContain(DELETED_GUEST_EMAIL);
      expect(rows.some((g) => g.id === world.a1.guest.id)).toBe(true);

      expect((await request(guestPath(standInId), { jar: owner })).status).toBe(404);
      expect((await request(guestPath(standInId), { method: "PUT", jar: owner, json: { firstName: "Wieder", lastName: "Da" } })).status).toBe(404);
      expect((await request(guestPath(standInId), { method: "DELETE", jar: owner })).status).toBe(404);
      expect((await request(exportPath(standInId), { jar: owner })).status).toBe(404);
      expect((await request(`/api/admin/guests?email=${encodeURIComponent(DELETED_GUEST_EMAIL)}`, { jar: owner })).json()).toEqual([]);
    });

    it("reaches the entries about bookings that staff deleted before", async () => {
      const p = await person();
      const [namesake] = await db
        .insert(schema.guests)
        .values({ restaurantId: p.restaurantId, firstName: "Emil", lastName: p.lastName, email: uniqueEmail("emil"), phone: "" })
        .returning();
      // From before the log said whose booking was deleted: only the name is there.
      const name = `E. ${p.lastName}`;
      const [old] = await db
        .insert(schema.auditLog)
        .values({
          restaurantId: p.restaurantId,
          area: "resources",
          action: "resource.booking.deleted",
          actorKind: "user",
          actorName: "Kathrin Berger",
          entityType: "resource_booking",
          entityId: randomUUID(),
          entityLabel: `${name}, Kegelbahn, 12.10. 19:00 Uhr`,
          summary: `Buchung gelöscht: ${name}, Kegelbahn, 12.10. 19:00 Uhr`,
        })
        .returning();
      const gone = [p.booking.id, p.signup.id];
      const about = async () => (await auditOf(p.restaurantId)).filter((e) => gone.includes(e.entityId ?? "") || e.id === old.id);

      for (const path of [`/api/admin/resource-bookings/${p.booking.id}`, `/api/admin/events/${p.event.id}/signups/${p.signup.id}`]) {
        expect((await request(path, { method: "DELETE", jar: owner })).status).toBe(200);
      }
      expect((await about()).filter((e) => e.entityLabel?.startsWith(name))).toHaveLength(3);

      expect((await request(guestPath(p.guest.id), { method: "DELETE", jar: owner })).status).toBe(200);
      // Two guests had this name, so the old entry could be the other one's.
      expect((await about()).map((e) => e.id)).toEqual([old.id]);
      expect((await request(guestPath(namesake.id), { method: "DELETE", jar: owner })).status).toBe(200);
      expect(await about()).toEqual([]);
    });

    it("uses the same stand-in row for the next deleted guest", async () => {
      const next = await person();
      expect((await request(guestPath(next.guest.id), { method: "DELETE", jar: owner })).status).toBe(200);
      const standIns = await db.select().from(schema.guests).where(eq(schema.guests.email, DELETED_GUEST_EMAIL));
      expect(standIns.map((g) => g.id)).toEqual([standInId]);
      expect((await one(db.select().from(schema.reservations).where(eq(schema.reservations.id, next.visit.id))))?.guestId).toBe(standInId);
    });
  });

  it("lets a platform admin who entered the restaurant delete, like the owner", async () => {
    const p = await person();
    const admin = await sessionOf(world.platformAdmin);
    expect(await enterRestaurant(admin, world.a1.restaurant.id)).toBe(200);
    expect((await request(guestPath(p.guest.id), { method: "DELETE", jar: admin })).status).toBe(200);
    expect(await guestRow(p.guest.id)).toBeUndefined();
  });

  // LF-04: the delete tells Google Wallet about the cards first
  // (lib/loyalty/wallet-retire.ts). The test server has no wallet
  // credentials, so that step must do nothing and the answer stays the same.
  it("deletes a guest whose card was in Google Wallet as before when the server has no wallet credentials", async () => {
    const p = await person();
    await db.update(schema.loyaltyPrograms).set({ googleClassId: "3388000000000000000.platzeo_test" }).where(eq(schema.loyaltyPrograms.id, world.a1.program.id));
    await db
      .update(schema.loyaltyCards)
      .set({ googleObjectId: "3388000000000000000.card_test", appleSerialNumber: "serial-of-a-pass" })
      .where(eq(schema.loyaltyCards.id, p.card.id));
    try {
      const started = Date.now();
      const res = await request(guestPath(p.guest.id), { method: "DELETE", jar: owner });
      expect(res.status, res.body).toBe(200);
      expect(res.json()).toEqual({
        ok: true,
        anonymised: { reservations: 3, loyaltyCards: 1, resourceBookings: 1, eventSignups: 1, auditEntries: 3 },
      });
      // No waiting for a wallet that is not there.
      expect(Date.now() - started).toBeLessThan(5000);
      expect(await guestRow(p.guest.id)).toBeUndefined();
      expect(await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, p.card.id))).toEqual([]);
      const deleted = (await auditOf(p.restaurantId, "guest.deleted")).filter((e) => e.entityId === p.guest.id);
      expect(deleted).toHaveLength(1);
      expect(deleted[0].actorKind).toBe("user");
    } finally {
      await db.update(schema.loyaltyPrograms).set({ googleClassId: null }).where(eq(schema.loyaltyPrograms.id, world.a1.program.id));
    }
  });

  it("only unlinks the guest account: it stays, with the guest's records at other restaurants", async () => {
    const email = uniqueEmail("konto");
    const [account] = await db.insert(schema.guestAccounts).values({ email, firstName: "Erika", lastName: "Konto" }).returning();
    const here = await person({ email, accountId: account.id });
    const there = await person({ restaurant: "b1", email, accountId: account.id });
    await db.update(schema.eventSignups).set({ guestAccountId: account.id }).where(inArray(schema.eventSignups.id, [here.signup.id, there.signup.id]));

    expect((await request(guestPath(here.guest.id), { method: "DELETE", jar: owner })).status).toBe(200);

    expect(await one(db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, account.id)))).toMatchObject({ email });
    expect((await one(db.select().from(schema.eventSignups).where(eq(schema.eventSignups.id, here.signup.id))))?.guestAccountId).toBeNull();
    // The other restaurant's records of the same person are not ours to touch.
    expect(await guestRow(there.guest.id)).toMatchObject({ email, accountId: account.id, notes: "Allergie: Nüsse" });
    expect(await one(db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, there.card.id)))).toMatchObject({ accountId: account.id });
    expect(await one(db.select().from(schema.eventSignups).where(eq(schema.eventSignups.id, there.signup.id)))).toMatchObject({
      lastName: there.lastName,
      guestAccountId: account.id,
    });
    expect((await one(db.select().from(schema.reservations).where(eq(schema.reservations.id, there.visit.id))))?.notes).toBe("Fensterplatz, Torte mitgebracht");
  });
});

// ── The e-mail address ──────────────────────────────────────────────

describe("editing a guest's e-mail address", () => {
  const put = (id: string, json: unknown, jar: CookieJar = host) => request(guestPath(id), { method: "PUT", jar, json });

  it("lets the host change it, stores it in lower case and records only that it changed", async () => {
    const p = await person();
    const next = uniqueEmail("neu");
    const res = await put(p.guest.id, { email: `  ${next.toUpperCase()} ` });
    expect(res.status).toBe(200);
    expect(res.json<{ email: string }>().email).toBe(next);
    expect((await guestRow(p.guest.id))?.email).toBe(next);

    const entries = (await auditOf(p.restaurantId, "guest.updated")).filter((e) => e.entityId === p.guest.id && e.actorKind === "user" && e.actorUserId);
    // The newsletter was ordered for the old address and ends with it.
    expect(entries.at(-1)?.changes).toEqual([
      { field: "email", from: null, to: "(geändert)" },
      expect.objectContaining({ field: "marketingConsent" }),
    ]);
    expect((await guestRow(p.guest.id))?.marketingConsent).toBe(false);
    expect(JSON.stringify(entries)).not.toContain(next);
    expect(JSON.stringify(entries)).not.toContain(p.email);
  });

  it("refuses an address another guest of the restaurant has, in German", async () => {
    const a = await person();
    const b = await person();
    const res = await put(b.guest.id, { email: a.email.toUpperCase() });
    expect(res.status).toBe(409);
    expect(res.json()).toMatchObject({
      code: "EMAIL_TAKEN",
      error: `Diese E-Mail-Adresse ist bereits bei Erika ${a.lastName} hinterlegt. Zwei Gäste können nicht dieselbe Adresse haben.`,
    });
    expect((await guestRow(b.guest.id))?.email).toBe(b.email);
  });

  it("does not mind the same address at another restaurant, or saving the guest's own", async () => {
    const p = await person();
    expect((await put(p.guest.id, { email: world.b1.guest.email })).status).toBe(200);
    expect((await put(p.guest.id, { email: world.b1.guest.email, notes: "wie zuvor" })).status).toBe(200);
    expect(await guestRow(p.guest.id)).toMatchObject({ email: world.b1.guest.email, notes: "wie zuvor" });
  });

  it("answers in German for an address that is none, and for an empty name", async () => {
    const p = await person();
    for (const email of ["keine-adresse", "a@b", "jemand@platzeo.invalid"]) {
      const res = await put(p.guest.id, { email });
      expect(res.status, email).toBe(400);
      expect(message(res).error, email).toBe("Bitte geben Sie eine gültige E-Mail-Adresse ein.");
    }
    const name = await put(p.guest.id, { firstName: "  " });
    expect(name.status).toBe(400);
    expect(message(name).error).toBe("Bitte geben Sie einen Vornamen ein (höchstens 100 Zeichen).");
    expect(await guestRow(p.guest.id)).toMatchObject({ email: p.email, firstName: "Erika" });
  });

  it("gives a guest known by phone only a real address", async () => {
    const placeholder = `tel-01765550123-nurtelefon${counter}@platzeo.invalid`;
    const p = await person({ email: placeholder });
    // An empty field means "still none".
    expect((await put(p.guest.id, { email: "", notes: "ruft immer an" })).status).toBe(200);
    expect((await guestRow(p.guest.id))?.email).toBe(placeholder);
    const real = uniqueEmail("endlich");
    expect((await put(p.guest.id, { email: real })).status).toBe(200);
    expect((await guestRow(p.guest.id))?.email).toBe(real);
  });

  it("takes an address away when a phone number is left to know the guest by", async () => {
    const withPhone = await person({ phone: "+49 176 5550777" });
    expect((await put(withPhone.guest.id, { email: "" })).status).toBe(200);
    expect((await guestRow(withPhone.guest.id))?.email).toMatch(/^tel-01765550777-.+@platzeo\.invalid$/);

    const without = await person({ phone: "" });
    const res = await put(without.guest.id, { email: "" });
    expect(res.status).toBe(400);
    expect(message(res).error).toBe("Ohne E-Mail-Adresse braucht der Gast eine Telefonnummer. Bitte tragen Sie eine der beiden ein.");
    expect((await guestRow(without.guest.id))?.email).toBe(without.email);
  });

  it("drops the link to a guest account that proved the old address", async () => {
    const email = uniqueEmail("alt");
    const [account] = await db.insert(schema.guestAccounts).values({ email, firstName: "Erika", lastName: "Alt" }).returning();
    const p = await person({ email, accountId: account.id });
    // Another field: the link stays.
    expect((await put(p.guest.id, { phone: "+49 176 5550101" })).status).toBe(200);
    expect((await guestRow(p.guest.id))?.accountId).toBe(account.id);

    expect((await put(p.guest.id, { email: uniqueEmail("anders") })).status).toBe(200);
    expect((await guestRow(p.guest.id))?.accountId).toBeNull();
    expect((await one(db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, p.card.id))))?.accountId).toBeNull();
    expect(await one(db.select().from(schema.guestAccounts).where(eq(schema.guestAccounts.id, account.id)))).toBeDefined();
  });

  it("is not for roles without guests.update, and not for another restaurant", async () => {
    const p = await person();
    for (const role of ["service", "viewer", "accountant"] as const) {
      const jar = await sessionOf(world.members[role]);
      expect((await put(p.guest.id, { email: uniqueEmail("x") }, jar)).status, role).toBe(403);
    }
    expect((await put(p.guest.id, { email: uniqueEmail("x") }, foreign)).status).toBe(404);
    expect((await guestRow(p.guest.id))?.email).toBe(p.email);
  });
});

// ── The list ────────────────────────────────────────────────────────

describe("the guest list", () => {
  it("shows people only: no walk-in row, whatever it holds", async () => {
    const restaurantId = world.a1.restaurant.id;
    const [walkIn, legacy, caller] = await db
      .insert(schema.guests)
      .values([
        // The shared row with no reservation at all, and an old one-per-visit row.
        { restaurantId, firstName: "Walk-in", lastName: "", email: WALKIN_GUEST_EMAIL },
        { restaurantId, firstName: "Walk-in", lastName: "12:00 · 2P", email: "1778839200056@walkin.platzeo.de" },
        { restaurantId, firstName: "Paul", lastName: "Anrufer", email: "tel-01765550001-anrufer-paul@platzeo.invalid", phone: "0176 5550001" },
      ])
      .returning();
    const list = (await request("/api/admin/guests", { jar: host })).json<{ id: string }[]>();
    const ids = new Set(list.map((g) => g.id));
    expect(ids.has(walkIn.id)).toBe(false);
    expect(ids.has(legacy.id)).toBe(false);
    // Known by phone only: a person.
    expect(ids.has(caller.id)).toBe(true);
    expect(ids.has(world.a1.guest.id)).toBe(true);

    // The shared walk-in row has no profile to edit, export or delete.
    expect((await request(guestPath(walkIn.id), { method: "PUT", jar: owner, json: { email: uniqueEmail("w") } })).status).toBe(404);
    expect((await request(exportPath(walkIn.id), { jar: owner })).status).toBe(404);
    expect((await request(guestPath(walkIn.id), { method: "DELETE", jar: owner })).status).toBe(404);
  });
});
