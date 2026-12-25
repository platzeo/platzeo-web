/**
 * The payload of every webhook event (lib/webhook-payloads.ts): which fields
 * are sent, that nothing else gets through whatever a call site hands over,
 * and which events an action sends in which order (findings MA-07, MA-15,
 * LF-03).
 */
import { describe, expect, it } from "vitest";
import {
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_FIELDS,
  WEBHOOK_PAYLOAD_VERSION,
  cardPayload,
  guestPayload,
  orderWebhookEvents,
  reservationPayload,
  sampleWebhookData,
  testEventFor,
  webhookData,
  webhookEnvelope,
  withoutContactData,
  type WebhookEvent,
} from "@/lib/webhook-payloads";

// Whole rows, as the call sites pass them, with everything that must stay in.
const guestRow = {
  id: "g-1",
  restaurantId: "r-1",
  firstName: "Anna",
  lastName: "Beispiel",
  email: "anna@example.com",
  phone: "+49 30 1",
  notes: "INTERNAL-GUEST-NOTE",
  marketingConsent: true,
  noShowCount: 3,
  accountId: "ACCOUNT-ID",
  createdAt: new Date("2026-03-02T09:15:00Z"),
  updatedAt: new Date("2026-04-01T09:15:00Z"),
};
const reservationRow = {
  id: "res-1",
  restaurantId: "r-1",
  guestId: "g-1",
  tableId: "t-1",
  combinedTableIds: ["t-2", "t-1"],
  date: "2026-04-20",
  time: "19:30:00",
  partySize: 4,
  durationMinutes: 120,
  status: "confirmed",
  occasion: "Geburtstag",
  notes: "Fensterplatz",
  customFields: [{ id: "f1", label: "Kinderstuhl", value: "Ja" }, { label: "", value: "x" }],
  source: "online",
  reminderSentAt: new Date("2026-04-19T19:30:00Z"),
  createdAt: new Date("2026-04-15T14:30:00Z"),
  updatedAt: new Date("2026-04-15T14:31:00Z"),
};
const cardRow = {
  id: "card-1",
  programId: "p-1",
  guestId: "g-1",
  accountId: "ACCOUNT-ID",
  cardNumber: "PLZ-1",
  qrToken: "QR-TOKEN-SECRET",
  stampCount: 7,
  pointsBalance: 20,
  redeemedCount: 1,
  status: "active",
  appleSerialNumber: "APPLE-SERIAL",
  googleObjectId: "GOOGLE-OBJECT",
  adminNotes: "ADMIN-NOTE",
  issuedAt: new Date("2026-03-02T09:15:00Z"),
  lastUsedAt: new Date("2026-04-02T09:15:00Z"),
  expiresAt: null,
};

const NEVER_SENT = [
  "STRIPE-CUSTOMER",
  "STRIPE-CARD",
  "BROWSER-KEY",
  "QR-TOKEN-SECRET",
  "APPLE-SERIAL",
  "GOOGLE-OBJECT",
  "ADMIN-NOTE",
  "INTERNAL-GUEST-NOTE",
  "ACCOUNT-ID",
  "qrToken",
  "appleSerialNumber",
  "googleObjectId",
  "adminNotes",
  "accountId",
  "noShowCount",
  "reminderSentAt",
];

function rawFor(event: WebhookEvent): Record<string, unknown> {
  if (event.startsWith("reservation.")) return { reservation: reservationRow, guest: guestRow, source: "guest_self_service" };
  if (event.startsWith("guest.")) return { guest: guestRow };
  const event_ = { id: "e-1", title: "Weinprobe", startsAt: new Date(), endsAt: new Date(), internal: "x" };
  if (event.startsWith("event_signup.")) return { signup: { ...guestRow, notes: null, status: "confirmed", partySize: 2 }, event: event_ };
  if (event.startsWith("resource_booking.")) {
    return { booking: { id: "b-1", status: "confirmed", partySize: 2 }, resource: { id: "a-1", name: "Dart", internal: "x" }, guest: guestRow };
  }
  if (event.startsWith("waitlist.")) {
    const offered = event === "waitlist.offered" || event === "waitlist.booked";
    return {
      entry: { ...guestRow, date: "2026-04-20", timeFrom: "19:00:00", timeTo: "20:00:00", partySize: 2, status: "waiting" },
      ...(offered ? { reservation: reservationRow } : {}),
    };
  }
  if (event.startsWith("payment.")) {
    const internal = { stripeCustomerId: "STRIPE-CUSTOMER", stripePaymentMethodId: "STRIPE-CARD", browserKeyHash: "BROWSER-KEY" };
    return { payment: { id: "pay-1", kind: "card", status: "paid", subjectType: "reservation", subjectId: "res-1", amount: 4000, paid: 4000, refunded: 0, currency: "eur", ...internal }, amount: 4000, guest: guestRow };
  }
  return { card: cardRow, delta: 1, reward: { id: "rw-1", title: "Kaffee", kind: "threshold", internal: "x" } };
}

describe("payloads", () => {
  it("every event sends exactly the documented fields, and none of the internal ones", () => {
    for (const event of WEBHOOK_EVENTS) {
      const data = webhookData(event, rawFor(event), { tableNames: new Map([["t-1", "Tisch 1"]]) }) as Record<
        string,
        Record<string, unknown>
      >;
      const text = JSON.stringify(data);
      for (const secret of NEVER_SENT) expect(text, `${event} leaks ${secret}`).not.toContain(secret);

      if (event.startsWith("reservation.")) {
        expect(Object.keys(data.reservation), event).toEqual(Object.keys(WEBHOOK_FIELDS.reservation));
        expect(Object.keys(data.guest), event).toEqual(Object.keys(WEBHOOK_FIELDS.guest));
        expect("cancelledBy" in data, event).toBe(event === "reservation.cancelled");
      } else if (event.startsWith("waitlist.")) {
        expect(Object.keys(data.entry), event).toEqual(Object.keys(WEBHOOK_FIELDS.entry));
        expect(Object.keys(data.guest), event).toEqual(["firstName", "lastName", "email", "phone"]);
      } else if (event.startsWith("guest.")) {
        expect(Object.keys(data.guest), event).toEqual([
          ...Object.keys(WEBHOOK_FIELDS.guest),
          ...Object.keys(WEBHOOK_FIELDS.guestProfile),
        ]);
      } else if (event.startsWith("event_signup.")) {
        expect(Object.keys(data.signup), event).toEqual(Object.keys(WEBHOOK_FIELDS.signup));
        expect(Object.keys(data.event), event).toEqual(Object.keys(WEBHOOK_FIELDS.event));
        expect("cancelledBy" in data, event).toBe(event === "event_signup.cancelled");
      } else if (event.startsWith("resource_booking.")) {
        expect(Object.keys(data.booking), event).toEqual(Object.keys(WEBHOOK_FIELDS.booking));
        expect(Object.keys(data.resource), event).toEqual(Object.keys(WEBHOOK_FIELDS.resource));
        expect("cancelledBy" in data, event).toBe(event === "resource_booking.cancelled");
      } else if (event.startsWith("payment.")) {
        expect(Object.keys(data.payment), event).toEqual(Object.keys(WEBHOOK_FIELDS.payment));
        expect(Object.keys(data), event).toEqual(["payment", "amount", "guest"]);
      } else if (event.startsWith("voucher.")) {
        expect(Object.keys(data.voucher), event).toEqual(Object.keys(WEBHOOK_FIELDS.voucher));
        expect(Object.keys(data), event).toEqual(["voucher", "amount"]);
      } else {
        expect(Object.keys(data.card), event).toEqual(Object.keys(WEBHOOK_FIELDS.card));
        expect("delta" in data, event).toBe(event !== "loyalty.card.created");
        expect("reward" in data, event).toBe(event === "loyalty.reward.redeemed");
      }
    }
  });

  it("a reservation is given as an integrator needs it: time without seconds, tables with names", () => {
    expect(reservationPayload(reservationRow, new Map([["t-1", "Tisch 1"]]))).toEqual({
      id: "res-1",
      revision: 1,
      status: "confirmed",
      date: "2026-04-20",
      time: "19:30",
      partySize: 4,
      durationMinutes: 120,
      tables: [
        { id: "t-1", name: "Tisch 1" },
        { id: "t-2", name: null },
      ],
      source: "online",
      occasion: "Geburtstag",
      notes: "Fensterplatz",
      customFields: [{ label: "Kinderstuhl", value: "Ja" }],
      createdAt: "2026-04-15T14:30:00.000Z",
      updatedAt: "2026-04-15T14:31:00.000Z",
    });
    expect(reservationPayload({ id: "x", tableId: null, time: "09:05" }).tables).toEqual([]);
    expect(reservationPayload({ id: "x", notes: "  ", occasion: "" })).toMatchObject({ notes: null, occasion: null });
  });

  it("the guest of a reservation: no placeholder address, and nobody for a walk-in or a deleted guest", () => {
    expect(guestPayload(guestRow)).toEqual({
      id: "g-1",
      firstName: "Anna",
      lastName: "Beispiel",
      email: "anna@example.com",
      phone: "+49 30 1",
    });
    expect(guestPayload({ ...guestRow, email: "tel-4930@platzeo.invalid", phone: "" })).toMatchObject({
      email: null,
      phone: null,
      firstName: "Anna",
    });
    expect(guestPayload({ id: "w", firstName: "Walk-in", lastName: "", email: "walk-in@platzeo.invalid" })).toBeNull();
    expect(guestPayload({ id: "d", firstName: "Gelöschter Gast", email: "geloeschter-gast@platzeo.invalid" })).toBeNull();
    expect(guestPayload(null)).toBeNull();
  });

  it("a guest event says whether the guest may get advertising; a card never its QR token", () => {
    expect(webhookData("guest.updated", { guest: guestRow })).toEqual({
      guest: {
        id: "g-1",
        firstName: "Anna",
        lastName: "Beispiel",
        email: "anna@example.com",
        phone: "+49 30 1",
        marketingConsent: true,
        createdAt: "2026-03-02T09:15:00.000Z",
      },
    });
    expect(cardPayload(cardRow)).toEqual({
      id: "card-1",
      cardNumber: "PLZ-1",
      guestId: "g-1",
      programId: "p-1",
      status: "active",
      stamps: 7,
      points: 20,
      rewardsRedeemed: 1,
      issuedAt: "2026-03-02T09:15:00.000Z",
      expiresAt: null,
    });
    expect(webhookData("loyalty.reward.redeemed", rawFor("loyalty.reward.redeemed"))).toMatchObject({
      delta: 1,
      reward: { id: "rw-1", title: "Kaffee" },
    });
    // The reward of a stamp programme has no row and so no id: null, not "" (V2M-2).
    for (const reward of [{ title: "Ein Kaffee aufs Haus" }, { id: null, title: "Ein Kaffee aufs Haus" }, { id: "", title: "Ein Kaffee aufs Haus" }]) {
      expect(webhookData("loyalty.reward.redeemed", { card: cardRow, delta: -10, reward })).toMatchObject({
        reward: { id: null, title: "Ein Kaffee aufs Haus" },
      });
    }
  });

  it("a cancellation says who cancelled", () => {
    const by = (source?: string) =>
      (webhookData("reservation.cancelled", { reservation: reservationRow, ...(source ? { source } : {}) }) as { cancelledBy: string })
        .cancelledBy;
    expect(by("guest_self_service")).toBe("guest");
    expect(by("verification_expired")).toBe("expired");
    expect(by()).toBe("restaurant");
  });

  it("the guest the dispatcher looked up is used when the call site passed none", () => {
    expect(webhookData("reservation.seated", { reservation: reservationRow }, { guest: guestRow })).toMatchObject({
      guest: { id: "g-1", email: "anna@example.com" },
    });
    expect(webhookData("reservation.seated", { reservation: reservationRow })).toMatchObject({ guest: null });
  });

  it("the envelope carries the version, and test only for a test", () => {
    const envelope = webhookEnvelope({
      id: "d-1",
      event: "guest.created",
      timestamp: 1,
      restaurantId: "r-1",
      data: sampleWebhookData("guest.created"),
    });
    expect(Object.keys(envelope)).toEqual(["id", "event", "version", "timestamp", "restaurantId", "data"]);
    expect(envelope.version).toBe(WEBHOOK_PAYLOAD_VERSION);
    expect(WEBHOOK_PAYLOAD_VERSION).toBe(2);
    expect(webhookEnvelope({ id: "d", event: "guest.created", timestamp: 1, restaurantId: "r", data: sampleWebhookData("guest.created"), test: true }).test).toBe(true);
  });
});

describe("a key that may not look guests up", () => {
  it("gets the name of somebody on the waitlist, but no contact data and nothing they wrote", () => {
    const seen = withoutContactData(webhookData("waitlist.offered", rawFor("waitlist.offered")));
    expect(seen).toMatchObject({ guest: { firstName: guestRow.firstName, lastName: guestRow.lastName }, reservation: { notes: null, customFields: [] } });
    const text = JSON.stringify(seen);
    expect(text).not.toContain(String(guestRow.email));
    expect(text).not.toContain(String(guestRow.phone));
  });
});

describe("samples", () => {
  it("there is one for every event, of exactly the shape a real event has", () => {
    for (const event of WEBHOOK_EVENTS) {
      const sample = sampleWebhookData(event) as Record<string, unknown>;
      const real = webhookData(event, rawFor(event), { tableNames: new Map() }) as Record<string, unknown>;
      expect(Object.keys(sample), event).toEqual(Object.keys(real));
      for (const key of Object.keys(sample)) {
        if (sample[key] && typeof sample[key] === "object") {
          expect(Object.keys(sample[key] as object), `${event}.${key}`).toEqual(Object.keys(real[key] as object));
        }
      }
      expect(JSON.stringify(sample), event).not.toContain("never-sent");
      expect(WEBHOOK_EVENT_LABELS[event]).toBeTruthy();
    }
    expect((sampleWebhookData("reservation.no_show") as { reservation: { status: string } }).reservation.status).toBe("no_show");
  });

  it("the test button sends the first event the webhook listens to", () => {
    expect(testEventFor(["guest.updated"])).toBe("guest.updated");
    expect(testEventFor(["loyalty.stamp.added", "reservation.seated"])).toBe("reservation.seated");
    expect(testEventFor([])).toBe("reservation.created");
    expect(testEventFor(["gibt.es.nicht"])).toBe("reservation.created");
  });
});

describe("which events an action sends", () => {
  const res = (id: string, status: string) => ({ reservation: { id, status } });
  const names = (items: { event: WebhookEvent; data: Record<string, unknown> }[]) =>
    orderWebhookEvents(items).map((e) => `${e.event}:${(e.data.reservation as { id?: string } | undefined)?.id ?? ""}`);

  it("a status change is one event, whatever order the call site used", () => {
    expect(
      names([
        { event: "reservation.updated", data: res("a", "seated") },
        { event: "reservation.seated", data: res("a", "seated") },
      ]),
    ).toEqual(["reservation.seated:a"]);
    expect(
      names([
        { event: "reservation.cancelled", data: res("a", "cancelled") },
        { event: "reservation.updated", data: res("a", "cancelled") },
      ]),
    ).toEqual(["reservation.cancelled:a"]);
  });

  it("a change without a status event stays reservation.updated", () => {
    expect(names([{ event: "reservation.updated", data: res("a", "confirmed") }])).toEqual(["reservation.updated:a"]);
    // Back to "pending" has no event of its own.
    expect(names([{ event: "reservation.updated", data: res("a", "pending") }])).toEqual(["reservation.updated:a"]);
  });

  it("a reservation that starts confirmed or seated sends that event after created, once", () => {
    expect(names([{ event: "reservation.created", data: res("a", "confirmed") }])).toEqual([
      "reservation.created:a",
      "reservation.confirmed:a",
    ]);
    expect(names([{ event: "reservation.created", data: res("w", "seated") }])).toEqual([
      "reservation.created:w",
      "reservation.seated:w",
    ]);
    expect(names([{ event: "reservation.created", data: res("p", "pending") }])).toEqual(["reservation.created:p"]);
    // The booking page dispatches both itself.
    expect(
      names([
        { event: "reservation.confirmed", data: res("a", "confirmed") },
        { event: "reservation.created", data: res("a", "confirmed") },
      ]),
    ).toEqual(["reservation.created:a", "reservation.confirmed:a"]);
  });

  it("the guest comes before the reservation, and several reservations keep their order", () => {
    expect(
      orderWebhookEvents([
        { event: "reservation.created", data: res("a", "pending") },
        { event: "guest.created", data: { guest: { id: "g" } } },
      ]).map((e) => e.event),
    ).toEqual(["guest.created", "reservation.created"]);
    expect(
      names([
        { event: "reservation.updated", data: res("a", "completed") },
        { event: "reservation.completed", data: res("a", "completed") },
        { event: "reservation.updated", data: res("b", "completed") },
        { event: "reservation.completed", data: res("b", "completed") },
      ]),
    ).toEqual(["reservation.completed:a", "reservation.completed:b"]);
  });
});
