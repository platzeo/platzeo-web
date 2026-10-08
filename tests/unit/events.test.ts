/**
 * The pure parts of the event pipeline (lib/events): the catalogue, the diff
 * with its redaction, who an actor is, what a push notification says, when a
 * restaurant counts as open, and the FCM transport against a fake fetch.
 * Nothing here opens a connection; in particular nothing talks to Google.
 */
import { describe, expect, it } from "vitest";
import { resolveActor } from "@/lib/events/actor";
import {
  ACTIONS,
  AREA_RETENTION,
  AUDIT_AREAS,
  REALTIME_TOPICS,
  STREAM_PERMISSIONS,
  actionLabel,
} from "@/lib/events/catalogue";
import {
  CHANGED_MARK,
  REDACTED,
  change,
  diff,
  initial,
  isSecretField,
  shortDate,
  shortGuestName,
  touched,
} from "@/lib/events/diff";
import { fieldLabel, formatChangeValue } from "@/lib/events/labels";
import { PREFERENCE_FOR_KIND, pushContent, pushDate } from "@/lib/events/push/content";
import { isWithinOpeningHours, type ShiftHours } from "@/lib/events/push/hours";
import {
  chooseTransport,
  classifyFcmError,
  createFcmTransport,
  fakeTransport,
  fcmConfigFromEnv,
  fcmRequestBody,
  type PushMessage,
} from "@/lib/events/push/transport";
import { PERMISSIONS } from "@/lib/permissions/catalogue";
import { restaurantPermissionsOfRole } from "@/lib/permissions/roles";
import { ROUTE_MANIFEST } from "@/lib/permissions/route-manifest";
import type { RestaurantContext } from "@/lib/permissions/authorize";

describe("catalogue", () => {
  it("files every action under a known area and gives it a German label", () => {
    for (const [key, def] of Object.entries(ACTIONS)) {
      expect(AUDIT_AREAS[def.area], key).toBeTruthy();
      expect(def.label.length, key).toBeGreaterThan(3);
      expect(actionLabel(key)).toBe(def.label);
    }
  });

  it("has a retention class for every area", () => {
    expect(Object.keys(AREA_RETENTION).sort()).toEqual(Object.keys(AUDIT_AREAS).sort());
  });

  it("maps every realtime topic to a read permission of the restaurant scope", () => {
    for (const [topic, permission] of Object.entries(REALTIME_TOPICS)) {
      const def = PERMISSIONS[permission];
      expect(def.scope, topic).toBe("restaurant");
      expect(def.access, topic).toBe("read");
    }
  });

  it("lets every restaurant-level role open the stream, and declares the route with the same keys", () => {
    for (const role of ["restaurant_owner", "manager", "host", "service", "accountant", "viewer"]) {
      const held = restaurantPermissionsOfRole(role);
      expect(STREAM_PERMISSIONS.some((p) => held.has(p)), role).toBe(true);
    }
    const entry = ROUTE_MANIFEST.find((e) => e.path === "/api/admin/stream");
    expect(entry?.access).toEqual({ kind: "permission", anyOf: STREAM_PERMISSIONS });
  });
});

describe("the pipeline module", () => {
  it("loads outside the web framework", async () => {
    // Cron jobs, webhooks and the billing tests call recordEvent() in plain
    // Node. It must not pull in the session library, which only loads
    // inside Next.
    const record = await import("@/lib/events/record");
    expect(typeof record.recordEvent).toBe("function");
  });
});

describe("diff", () => {
  it("reports only what differs, with before and after", () => {
    expect(
      diff({ name: "T1", maxCapacity: 4, areaId: null }, { name: "T1", maxCapacity: 6, areaId: null }, [
        "name",
        "maxCapacity",
        "areaId",
      ]),
    ).toEqual([{ field: "maxCapacity", from: 4, to: 6 }]);
  });

  it("treats empty string, null and undefined alike, and time with and without seconds", () => {
    expect(diff({ notes: null, time: "19:00:00" }, { notes: "", time: "19:00" })).toEqual([]);
    expect(diff({ price: "12.50" }, { price: 12.5 })).toEqual([]);
  });

  it("compares only the keys of a partial update when no field list is given", () => {
    expect(diff({ a: 1, b: 2 }, { b: 3 })).toEqual([{ field: "b", from: 2, to: 3 }]);
  });

  it("never stores the value of a field that looks like a credential", () => {
    for (const field of ["secret", "webhookSecret", "passwordHash", "accessToken", "key", "headers", "apiKey"]) {
      expect(isSecretField(field), field).toBe(true);
      const [entry] = diff({ [field]: "old-value" }, { [field]: "new-value" });
      expect(entry).toEqual({ field, from: REDACTED, to: REDACTED });
    }
    expect(JSON.stringify(change("token", "plz_staff_abc", "plz_staff_def"))).not.toContain("plz_staff_");
  });

  it("keeps values short", () => {
    const long = "x".repeat(500);
    const [text] = diff({ description: "" }, { description: long });
    expect(String(text.to).length).toBeLessThan(200);
    const [list] = diff({ items: [] }, { items: Array.from({ length: 80 }, (_, i) => ({ i, label: "abc" })) });
    expect(list.to).toBe("80 Einträge");
    const [object] = diff({ layout: {} }, { layout: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i])) });
    expect(object.to).toBe(CHANGED_MARK);
  });

  it("touched() records that a field changed, without values", () => {
    expect(touched({ email: "a@example.com", phone: "1" }, { email: "b@example.com", phone: "1" }, ["email", "phone"])).toEqual([
      { field: "email", from: null, to: CHANGED_MARK },
    ]);
  });

  it("initial() lists the given fields of a new row and skips empty ones", () => {
    expect(initial({ name: "Terrasse", color: null, isActive: true }, ["name", "color", "isActive"])).toEqual([
      { field: "name", from: null, to: "Terrasse" },
      { field: "isActive", from: null, to: true },
    ]);
  });

  it("shortens guest names and dates", () => {
    expect(shortGuestName({ firstName: "anna", lastName: "Müller" })).toBe("A. Müller");
    expect(shortGuestName({ firstName: "", lastName: "" })).toBe("Gast");
    expect(shortGuestName(null)).toBe("Gast");
    expect(shortDate("2026-10-12")).toBe("12.10.");
  });
});

describe("labels", () => {
  it("words values for people", () => {
    expect(fieldLabel("partySize")).toBe("Personen");
    expect(fieldLabel("somethingNew")).toBe("somethingNew");
    expect(formatChangeValue("status", "no_show")).toBe("Nicht erschienen");
    expect(formatChangeValue("isActive", true)).toBe("Ja");
    expect(formatChangeValue("notes", null)).toBe("leer");
    expect(formatChangeValue("date", "2026-10-12")).toBe("12.10.2026");
    expect(formatChangeValue("scopes", ["a", "b"])).toBe("a, b");
  });
});

describe("actor", () => {
  const user = { id: "u1", email: "anna@example.com", firstName: "Anna", lastName: "Schmidt", role: "host", orgId: "o1" };
  const base = {
    permissions: new Set(),
    can: () => true,
    restaurantId: "r1",
    organisationId: "o1",
    user,
  };

  it("names a person, and says so when they act through the platform or the organisation", () => {
    const member = resolveActor({
      ...base,
      via: "membership",
      device: null,
      actor: { kind: "session", userId: "u1", deviceId: null, apiKeyId: null, clientId: null },
    } as unknown as RestaurantContext);
    expect(member).toMatchObject({ kind: "user", id: "u1", userId: "u1", name: "Anna Schmidt", via: null, restaurantId: "r1" });

    const admin = resolveActor({
      ...base,
      via: "impersonation",
      device: null,
      actor: { kind: "session", userId: "u1", deviceId: null, apiKeyId: null, clientId: null },
    } as unknown as RestaurantContext);
    expect(admin.via).toBe("impersonation");
  });

  it("names a device with the person behind it", () => {
    const actor = resolveActor({
      ...base,
      via: "membership",
      device: { id: "d1", name: "Tablet Theke", tokenExpiresAt: new Date() },
      actor: { kind: "device", userId: "u1", deviceId: "d1", apiKeyId: null, clientId: null },
    } as unknown as RestaurantContext);
    expect(actor).toMatchObject({ kind: "device", id: "d1", userId: "u1", name: "Tablet Theke (Anna Schmidt)", deviceId: "d1" });
  });

  it("names an API key, a guest, the system and nobody", () => {
    const key = resolveActor({
      ...base,
      user: null,
      via: "api_key",
      actor: { kind: "api_key", userId: null, deviceId: null, apiKeyId: "k1", clientId: null },
    } as unknown as RestaurantContext);
    expect(key).toMatchObject({ kind: "api_key", id: "k1", userId: null, via: "api_key" });

    expect(resolveActor({ guest: { id: "g1", firstName: "Bernd", lastName: "Koch" } })).toMatchObject({
      kind: "guest",
      id: "g1",
      name: "B. Koch",
    });
    expect(resolveActor({ guest: null }).name).toBe("Gast");
    expect(resolveActor({ system: "stripe" })).toMatchObject({ kind: "system", id: "stripe", name: "Stripe" });
    expect(resolveActor({ system: "cron" }).kind).toBe("system");
    expect(resolveActor({ unknown: true })).toMatchObject({ kind: "unknown", id: null });
    expect(resolveActor({ user: { id: "u9", firstName: "", lastName: "", email: "x@example.com" } }).name).toBe("x@example.com");
  });
});

describe("push content", () => {
  const ids = { reservationId: "res-1", restaurantId: "rest-1" };
  const payload = { guestName: "A. Müller", date: "2026-10-12", time: "19:00", partySize: 4 };

  it("is German, short, and carries a name and a time only", () => {
    const created = pushContent("reservation.created", payload, ids, "2026-10-08");
    expect(created.title).toBe("Neue Reservierung");
    expect(created.body).toBe("A. Müller · Mo., 12.10., 19:00 Uhr · 4 Personen");
    expect(pushContent("reservation.cancelled", payload, ids, "2026-10-12").body).toBe(
      "A. Müller · heute, 19:00 Uhr · 4 Personen",
    );
    const arrived = pushContent("reservation.arrived", { ...payload, partySize: 1 }, ids, "2026-10-12");
    expect(arrived.title).toBe("Gast ist da");
    expect(arrived.body).toBe("A. Müller · 19:00 Uhr · 1 Person");
  });

  it("gives the app what it needs to open the reservation", () => {
    const content = pushContent("reservation.created", payload, ids, "2026-10-08");
    expect(content.data).toEqual({
      type: "reservation.created",
      reservationId: "res-1",
      restaurantId: "rest-1",
      date: "2026-10-12",
      time: "19:00",
    });
    expect(content.collapseKey).toBe("reservation-res-1");
  });

  it("knows the weekday without asking the process for its time zone", () => {
    expect(pushDate("2026-10-11", "2026-10-08")).toBe("So., 11.10.");
    expect(pushDate("2026-10-08", "2026-10-08")).toBe("heute");
  });

  it("ties each kind to one preference", () => {
    expect(PREFERENCE_FOR_KIND).toEqual({
      "reservation.created": "newReservation",
      "reservation.cancelled": "cancellation",
      "reservation.arrived": "guestArrival",
    });
  });
});

describe("opening hours for quiet notifications", () => {
  const dinner: ShiftHours = { dayOfWeek: 3, startTime: "17:00:00", endTime: "23:00", isActive: true };
  const late: ShiftHours = { dayOfWeek: 4, startTime: "18:00:00", endTime: "01:30", isActive: true };

  it("is open during a shift and an hour around it", () => {
    expect(isWithinOpeningHours([dinner], 3, 19 * 60)).toBe(true);
    expect(isWithinOpeningHours([dinner], 3, 16 * 60 + 10)).toBe(true);
    expect(isWithinOpeningHours([dinner], 3, 23 * 60 + 50)).toBe(true);
    expect(isWithinOpeningHours([dinner], 3, 15 * 60 + 30)).toBe(false);
    expect(isWithinOpeningHours([dinner], 2, 19 * 60)).toBe(false);
  });

  it("follows a shift past midnight into the next day", () => {
    expect(isWithinOpeningHours([late], 5, 1 * 60)).toBe(true);
    expect(isWithinOpeningHours([late], 5, 2 * 60 + 20)).toBe(true);
    expect(isWithinOpeningHours([late], 5, 3 * 60)).toBe(false);
    expect(isWithinOpeningHours([{ ...late, endTime: "25:30" }], 5, 1 * 60)).toBe(true);
  });

  it("ignores inactive shifts, and a restaurant without shifts is never quiet", () => {
    expect(isWithinOpeningHours([{ ...dinner, isActive: false }, late], 3, 19 * 60)).toBe(false);
    expect(isWithinOpeningHours([], 0, 4 * 60)).toBe(true);
    expect(isWithinOpeningHours([{ ...dinner, isActive: false }], 0, 4 * 60)).toBe(true);
  });
});

describe("push transport", () => {
  const message: PushMessage = {
    token: "device-token-1",
    title: "Neue Reservierung",
    body: "A. Müller · heute, 19:00 Uhr · 4 Personen",
    data: { type: "reservation.created", reservationId: "res-1" },
    collapseKey: "reservation-res-1",
  };
  const config = { projectId: "platzeo-test", clientEmail: "push@platzeo-test.example", privateKey: "unused" };

  function fakeFetch(status: number, body: unknown) {
    const calls: { url: string; init: RequestInit }[] = [];
    const impl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    return { impl, calls };
  }

  it("chooses by environment: FCM when configured, nothing in production without, the fake elsewhere", () => {
    const fcm = { FCM_PROJECT_ID: "p", FCM_CLIENT_EMAIL: "e", FCM_PRIVATE_KEY: "k" };
    expect(chooseTransport({ NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBe("off");
    expect(chooseTransport({ NODE_ENV: "development" } as NodeJS.ProcessEnv)).toBe("fake");
    expect(chooseTransport({ NODE_ENV: "production", ...fcm } as NodeJS.ProcessEnv)).toBe("fcm");
    expect(chooseTransport({ NODE_ENV: "production", ...fcm, PUSH_TRANSPORT: "fake" } as NodeJS.ProcessEnv)).toBe("fake");
    expect(chooseTransport({ NODE_ENV: "production", ...fcm, PUSH_TRANSPORT: "off" } as NodeJS.ProcessEnv)).toBe("off");
    // Asking for FCM without credentials does not fall back to something else.
    expect(chooseTransport({ NODE_ENV: "development", PUSH_TRANSPORT: "fcm" } as NodeJS.ProcessEnv)).toBe("off");
    const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
    expect(fcmConfigFromEnv(env({ ...fcm, FCM_PRIVATE_KEY: "a\\nb" }))?.privateKey).toBe("a\nb");
    expect(fcmConfigFromEnv(env({ FCM_PROJECT_ID: "p" }))).toBeNull();
  });

  it("the fake sends nothing and fails in the two defined ways", async () => {
    expect(await fakeTransport.send(message)).toEqual({ ok: true });
    expect(await fakeTransport.send({ ...message, token: "fake-invalid-1" })).toMatchObject({ ok: false, invalidToken: true });
    expect(await fakeTransport.send({ ...message, token: "fake-down-1" })).toMatchObject({ ok: false, retryable: true });
  });

  it("builds the FCM HTTP v1 request", async () => {
    const { impl, calls } = fakeFetch(200, { name: "projects/platzeo-test/messages/1" });
    const transport = createFcmTransport(config, { fetch: impl, getAccessToken: async () => "access-token" });
    expect(await transport.send(message)).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://fcm.googleapis.com/v1/projects/platzeo-test/messages:send");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer access-token");
    expect(JSON.parse(String(calls[0].init.body))).toEqual(fcmRequestBody(message));
    const sent = fcmRequestBody(message).message;
    expect(sent.token).toBe("device-token-1");
    expect(sent.notification).toEqual({ title: message.title, body: message.body });
    expect(sent.data).toEqual(message.data);
    expect(sent.android.collapse_key).toBe("reservation-res-1");
  });

  it("tells a dead token from an outage", async () => {
    const unregistered = {
      error: { code: 404, status: "NOT_FOUND", details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }] },
    };
    expect(classifyFcmError(404, unregistered)).toMatchObject({ invalidToken: true, retryable: false, error: "UNREGISTERED" });
    expect(
      classifyFcmError(400, { error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token" } }),
    ).toMatchObject({ invalidToken: true });
    // A malformed message is our bug, not a reason to drop the token.
    expect(classifyFcmError(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid value at 'message.data'" } })).toMatchObject({
      invalidToken: false,
      retryable: false,
    });
    expect(classifyFcmError(403, { error: { status: "PERMISSION_DENIED", details: [{ errorCode: "SENDER_ID_MISMATCH" }] } })).toMatchObject({
      invalidToken: true,
    });
    expect(classifyFcmError(503, { error: { status: "UNAVAILABLE" } })).toMatchObject({ invalidToken: false, retryable: true });
    expect(classifyFcmError(429, null)).toMatchObject({ invalidToken: false, retryable: true });
    expect(classifyFcmError(401, { error: { status: "UNAUTHENTICATED" } })).toMatchObject({ invalidToken: false, retryable: false });

    const { impl } = fakeFetch(404, unregistered);
    const transport = createFcmTransport(config, { fetch: impl, getAccessToken: async () => "t" });
    expect(await transport.send(message)).toMatchObject({ ok: false, invalidToken: true });
  });

  it("a network failure or a missing access token is retried, never a reason to drop a token", async () => {
    const broken = createFcmTransport(config, {
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as typeof fetch,
      getAccessToken: async () => "t",
    });
    expect(await broken.send(message)).toMatchObject({ ok: false, invalidToken: false, retryable: true });

    const { impl, calls } = fakeFetch(200, {});
    const noToken = createFcmTransport(config, {
      fetch: impl,
      getAccessToken: async () => {
        throw new Error("no token");
      },
    });
    expect(await noToken.send(message)).toMatchObject({ ok: false, invalidToken: false, retryable: true });
    expect(calls).toHaveLength(0);
  });
});
