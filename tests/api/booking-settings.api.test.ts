import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDaysStr, todayStr } from "@/lib/dates";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail, uniqueSlug } from "../helpers/env";
import { createOwnedRestaurant, createUser, type OwnedRestaurant } from "../helpers/fixtures";
import { CookieJar, request, tenantRequest } from "../helpers/http";
import { clearInbox, waitForMail } from "../helpers/mailpit";

// What the admin's configuration screens store, and what a guest then meets
// on the booking page. Findings AC-003 to AC-025 of
// .full-pass/findings/admin-config.md.

const DATE = addDaysStr(todayStr(), 4);

function guest(overrides: Record<string, unknown> = {}) {
  return {
    date: DATE,
    time: "18:00",
    partySize: 2,
    firstName: "Mira",
    lastName: "Vogel",
    email: uniqueEmail("guest"),
    ...overrides,
  };
}

let home: OwnedRestaurant;
let owner: CookieJar;

const save = (body: Record<string, unknown>) =>
  request("/api/admin/restaurant", { method: "PUT", json: body, jar: owner });
const reserve = (body: Record<string, unknown>, slug = home.restaurant.slug) =>
  request(`/api/booking/${slug}/reserve`, { json: body });

beforeAll(async () => {
  await resetDb();
  await clearInbox();
  home = await createOwnedRestaurant({ name: "Gasthaus Zur Linde" });
  owner = await login(home.owner.email, home.owner.password);
});

/** The custom-field answers stored with the reservation a reserve call made. */
async function storedAnswers(res: { json<T>(): T }): Promise<{ label: string; value: string }[]> {
  const { id } = res.json<{ id: string }>();
  const [row] = await db
    .select({ customFields: schema.reservations.customFields })
    .from(schema.reservations)
    .where(eq(schema.reservations.id, id));
  return (row?.customFields ?? []) as { label: string; value: string }[];
}

describe("custom fields of the booking form", () => {
  const LONG = "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz-Kenntnisnachweis vorhanden und mitgebracht?";

  // AC-003: this saved with 200 and then failed every online booking.
  it("refuses a label the booking route could not take, in German", async () => {
    const res = await save({ customFields: [{ label: LONG, type: "text", required: false }] });
    expect(res.status, res.body).toBe(400);
    const body = res.json<{ error: string; errors: Record<string, string> }>();
    expect(body.errors.customFields).toMatch(/höchstens 100 Zeichen/);
    expect(body.error).toBe(body.errors.customFields);
  });

  it("still takes bookings when such a label is already stored", async () => {
    await db
      .update(schema.restaurants)
      .set({ customFields: [{ label: LONG.repeat(4), type: "text", required: true }] })
      .where(eq(schema.restaurants.id, home.restaurant.id));

    const page = await request(`/api/booking/${home.restaurant.slug}`);
    const fields = page.json<{ customFields: { id: string; label: string }[] }>().customFields;
    expect(fields).toHaveLength(1);
    expect(fields[0].id).toBe("legacy-1");

    // What the form sends: the id and the answer, not the label.
    const res = await reserve(guest({ customFields: [{ id: fields[0].id, value: "Ja" }] }));
    expect(res.status, res.body).toBe(201);
    // The answer to the guest no longer repeats the row; the row has it.
    expect((await storedAnswers(res))[0].value).toBe("Ja");

    // The field is required: without an answer the guest is told so.
    const missing = await reserve(guest({ time: "18:30" }));
    expect(missing.status, missing.body).toBe(400);
    expect(missing.json<{ code: string }>().code).toBe("CUSTOM_FIELD_REQUIRED");
  });

  // AC-004: the second "Firma" was stored and mailed with the first one's value.
  it("keeps the answers of two fields with the same label apart", async () => {
    const saved = await save({
      customFields: [
        { label: "Firma", type: "text", required: false },
        { label: "Firma", type: "text", required: false },
        { label: "Kurz", type: "text", required: false },
      ],
    });
    expect(saved.status, saved.body).toBe(200);
    const fields = saved.json<{ customFields: { id: string; label: string }[] }>().customFields;
    expect(new Set(fields.map((f) => f.id)).size).toBe(3);
    for (const f of fields) expect(f.id).toMatch(/^cf_[0-9a-f]{12}$/);

    const body = guest({
      time: "19:00",
      customFields: [
        { id: fields[0].id, value: "ERSTE-FIRMA" },
        { id: fields[1].id, value: "ZWEITE-FIRMA" },
        { id: fields[2].id, value: "k" },
      ],
    });
    const res = await reserve(body);
    expect(res.status, res.body).toBe(201);
    const id = res.json<{ id: string }>().id;

    const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, id));
    expect(row.customFields).toEqual([
      { id: fields[0].id, label: "Firma", value: "ERSTE-FIRMA" },
      { id: fields[1].id, label: "Firma", value: "ZWEITE-FIRMA" },
      { id: fields[2].id, label: "Kurz", value: "k" },
    ]);

    const mail = await waitForMail({ to: body.email as string });
    expect(mail.text).toContain("ERSTE-FIRMA");
    expect(mail.text).toContain("ZWEITE-FIRMA");

    // The admin list hands the same rows to the detail view and the staff app.
    const list = await request(`/api/admin/reservations?date=${DATE}`, { jar: owner });
    expect(list.body).toContain("ZWEITE-FIRMA");
  });

  it("takes same-label answers in order from a client that sends labels only", async () => {
    const res = await reserve(
      guest({
        time: "19:30",
        customFields: [
          { label: "Firma", value: "A GmbH" },
          { label: "Firma", value: "B GmbH" },
        ],
      }),
    );
    expect(res.status, res.body).toBe(201);
    const stored = await storedAnswers(res);
    expect(stored.map((a) => a.value)).toEqual(["A GmbH", "B GmbH"]);
  });

  it("keeps the ids when the fields are saved again", async () => {
    const before = (await request("/api/admin/restaurant", { jar: owner })).json<{
      customFields: { id: string; label: string; type: string; required: boolean }[];
    }>().customFields;
    const renamed = before.map((f, i) => (i === 1 ? { ...f, label: "Rechnungsfirma" } : f));
    const res = await save({ customFields: renamed });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ customFields: { id: string }[] }>().customFields.map((f) => f.id)).toEqual(before.map((f) => f.id));
    await save({ customFields: null });
  });
});

describe("settings the database cannot hold", () => {
  // AC-013: these answered 500 with an empty body.
  it.each([
    ["minAdvanceHours", 100000, "Bitte eine ganze Zahl von 0 bis 720 eingeben"],
    ["maxAdvanceDays", 36500, "Bitte eine ganze Zahl von 1 bis 730 eingeben"],
    ["bufferMinutes", 100000, "Bitte eine ganze Zahl von 0 bis 240 eingeben"],
    ["maxPartySize", 500, "Bitte eine ganze Zahl von 1 bis 200 eingeben"],
  ])("answers %s = %s with a German range", async (field, value, message) => {
    const res = await save({ [field]: value });
    expect(res.status, res.body).toBe(400);
    expect(res.json<{ errors: Record<string, string> }>().errors[field]).toBe(message);
  });

  // AC-012
  it("says what is wrong with custom CSS, a link and a phone number", async () => {
    const css = await save({ customCss: "color: ;;; {{{ nonsense" });
    expect(css.status).toBe(400);
    expect(css.json<{ error: string }>().error).toMatch(/schließende Klammer/);

    // AC-020: an image from another server would see every visitor's address.
    const external = await save({ customCss: "background-image: url(https://example.com/track.png);" });
    expect(external.status).toBe(400);
    expect(external.json<{ error: string }>().error).toMatch(/keine Adressen anderer Server/);

    const url = await save({ impressumUrl: "www.example.com/impressum" });
    expect(url.status).toBe(400);
    expect(url.json<{ error: string }>().error).toMatch(/mit https:\/\/ angeben/);

    // AC-022: "abc" ended up on the booking page as the number to call.
    const phone = await save({ phone: "abc" });
    expect(phone.status).toBe(400);
    expect(phone.json<{ errors: Record<string, string> }>().errors.phone).toMatch(/Telefonnummer/);
  });

  // AC-025: the editor refused these, the API stored them.
  it("refuses a shift that ends before it starts and a name longer than the column", async () => {
    const shift = { dayOfWeek: 0, name: "Abend", startTime: "22:00", endTime: "18:00", capacity: 20 };
    const backwards = await request("/api/admin/shifts", { method: "PUT", json: { shifts: [shift] }, jar: owner });
    expect(backwards.status, backwards.body).toBe(400);
    expect(backwards.json<{ error: string }>().error).toMatch(/Ende einer Schicht/);

    const long = await request("/api/admin/shifts", {
      method: "PUT",
      json: { shifts: [{ ...shift, endTime: "23:00", name: "x".repeat(5000) }] },
      jar: owner,
    });
    expect(long.status, long.body).toBe(400);

    // Nothing was replaced by the refused saves.
    const after = await request("/api/admin/shifts", { jar: owner });
    expect(after.json<unknown[]>()).toHaveLength(home.shifts.length);
  });

  it("answers a file that is not an image with a German sentence", async () => {
    // A multipart body by hand: a .png that is plain text.
    const boundary = "----platzeotest";
    const body = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="type"',
      "",
      "logo",
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="logo.png"',
      "Content-Type: image/png",
      "",
      "this is not an image",
      `--${boundary}--`,
      "",
    ].join("\r\n");
    const res = await request("/api/admin/upload", {
      method: "POST",
      body,
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      jar: owner,
    });
    expect(res.status, res.body).toBe(400);
    expect(res.json<{ error: string }>().error).toMatch(/nicht als Bild lesen/);
  });
});

describe("request mode above a party size and stay per party size (AC-008)", () => {
  it("turns a large party into a request and keeps small ones instant", async () => {
    expect((await save({ requestModeAbovePartySize: 3, maxPartySize: 6 })).status).toBe(200);
    const small = await reserve(guest({ date: addDaysStr(DATE, 1), partySize: 2 }));
    expect(small.status, small.body).toBe(201);
    expect(small.json<{ status: string }>().status).toBe("confirmed");
    const large = await reserve(guest({ date: addDaysStr(DATE, 1), time: "18:30", partySize: 4 }));
    expect(large.status, large.body).toBe(201);
    expect(large.json<{ status: string }>().status).toBe("pending");
    expect((await save({ requestModeAbovePartySize: null })).status).toBe(200);
  });

  it("uses the stay of the party size for the last slot of the day", async () => {
    const slots = async (size: number) => {
      const res = await request(`/api/booking/${home.restaurant.slug}/slots?date=${addDaysStr(DATE, 2)}&partySize=${size}`);
      return res.json<{ slots: { time: string }[]; durationMinutes: number }>();
    };
    const before = await slots(4);
    expect((await save({ turnoverByPartySize: { "4": 180 } })).status).toBe(200);
    const after = await slots(4);
    expect(after.durationMinutes).toBe(180);
    expect(after.slots.at(-1)!.time < before.slots.at(-1)!.time).toBe(true);
    expect((await slots(2)).durationMinutes).toBe(before.durationMinutes);
    expect((await save({ turnoverByPartySize: {} })).status).toBe(200);
  });
});

describe("closed days (AC-009)", () => {
  const closed = addDaysStr(DATE, 6);

  it("takes a closed day out of availability, slots and booking, and gives it back", async () => {
    const month = closed.slice(0, 7).split("-").map(Number);
    const available = async () =>
      (
        await request(`/api/booking/${home.restaurant.slug}/availability?year=${month[0]}&month=${month[1]}&partySize=2`)
      ).json<{ availableDays: string[] }>().availableDays;
    expect(await available()).toContain(closed);

    const created = await request("/api/admin/shifts/closures", {
      method: "POST",
      json: { startDate: closed, note: "Betriebsferien" },
      jar: owner,
    });
    expect(created.status, created.body).toBe(201);
    const id = created.json<{ id: string }>().id;

    expect(await available()).not.toContain(closed);
    const slots = await request(`/api/booking/${home.restaurant.slug}/slots?date=${closed}&partySize=2`);
    expect(slots.json<{ slots: unknown[]; code: string }>()).toMatchObject({ slots: [], code: "RESTAURANT_CLOSED" });
    const res = await reserve(guest({ date: closed }));
    expect(res.status, res.body).toBe(400);
    expect(res.json<{ code: string }>().code).toBe("RESTAURANT_CLOSED");

    // Staff can still enter a reservation by hand on that day.
    const manual = await request("/api/admin/reservations", {
      method: "POST",
      jar: owner,
      json: { date: closed, time: "18:00", partySize: 2, guestFirstName: "Hand", guestLastName: "Eintrag", guestEmail: uniqueEmail("hand") },
    });
    expect(manual.status, manual.body).toBe(201);

    const removed = await request(`/api/admin/shifts/closures?id=${id}`, { method: "DELETE", jar: owner });
    expect(removed.status, removed.body).toBe(200);
    expect(await available()).toContain(closed);
  });

  it("lists closed days that are over when the caller names a range (AO2-06)", async () => {
    const today = todayStr();
    const rows = await db
      .insert(schema.restaurantClosures)
      .values([
        { restaurantId: home.restaurant.id, startDate: addDaysStr(today, -40), endDate: addDaysStr(today, -38), note: "Umbau" },
        { restaurantId: home.restaurant.id, startDate: addDaysStr(today, -3), endDate: addDaysStr(today, 2), note: "Betriebsferien" },
        { restaurantId: home.restaurant.id, startDate: addDaysStr(today, 50), endDate: addDaysStr(today, 50), note: "Feiertag" },
      ])
      .returning({ id: schema.restaurantClosures.id });
    const notes = async (query: string) => {
      const res = await request(`/api/admin/shifts/closures${query}`, { jar: owner });
      expect(res.status, res.body).toBe(200);
      return res.json<{ note: string | null }[]>().map((c) => c.note);
    };
    // The settings page: what is not over yet.
    expect(await notes("")).toEqual(["Betriebsferien", "Feiertag"]);
    // The calendar: also the past.
    expect(await notes(`?from=${addDaysStr(today, -730)}`)).toEqual(["Umbau", "Betriebsferien", "Feiertag"]);
    // A closure counts when it touches the range, on either end.
    expect(await notes(`?from=${addDaysStr(today, -38)}&to=${addDaysStr(today, -3)}`)).toEqual(["Umbau", "Betriebsferien"]);
    expect(await notes(`?to=${addDaysStr(today, -41)}`)).toEqual([]);

    for (const bad of ["?from=gestern", "?from=2026-02-31", `?from=${today}&to=${addDaysStr(today, -1)}`]) {
      const res = await request(`/api/admin/shifts/closures${bad}`, { jar: owner });
      expect(res.status, bad).toBe(400);
      expect(res.json<{ code: string }>().code).toBe("INVALID_PARAMETER");
    }
    for (const row of rows) await db.delete(schema.restaurantClosures).where(eq(schema.restaurantClosures.id, row.id));
  });

  it("refuses impossible dates and callers without the permission", async () => {
    const post = (json: unknown, jar = owner) =>
      request("/api/admin/shifts/closures", { method: "POST", json, jar });
    expect((await post({ startDate: "2026-02-31" })).status).toBe(400);
    expect((await post({ startDate: closed, endDate: addDaysStr(closed, -1) })).status).toBe(400);
    expect((await post({ startDate: "2020-01-01" })).status).toBe(400);

    // Every refusal is a German sentence, also where a key is missing or no text (W-119).
    for (const json of [{ date: "gestern" }, { startDate: 20261224 }, { startDate: closed, endDate: 5 }, { startDate: closed, note: 7 }, null, []]) {
      const res = await post(json);
      expect(res.status, res.body).toBe(400);
      const { error, code } = res.json<{ error: string; code: string }>();
      expect(code).toBe("VALIDATION_FAILED");
      expect(error, JSON.stringify(json)).not.toMatch(/Invalid|expected|received|Too (small|big)|required/i);
      expect(error).toMatch(/^(Bitte|Der|Dieser) /);
    }

    const host = await createUser({ role: "host", restaurantId: home.restaurant.id });
    const hostJar = await login(host.email, host.password);
    const denied = await post({ startDate: closed }, hostJar);
    expect(denied.status, denied.body).toBe(403);
    expect((await request("/api/admin/shifts/closures", { jar: hostJar })).status).toBe(200);
  });
});

describe("a changed web address (AC-010)", () => {
  it("keeps the old address leading to the new one, with path and token", async () => {
    const mover = await createOwnedRestaurant({ name: "Umzug" });
    const jar = await login(mover.owner.email, mover.owner.password);
    const oldSlug = mover.restaurant.slug;
    const newSlug = uniqueSlug("neu");

    const res = await request("/api/admin/restaurant", { method: "PUT", json: { slug: newSlug }, jar });
    expect(res.status, res.body).toBe(200);
    expect(res.json<{ slugRedirects: { oldSlug: string }[] }>().slugRedirects.map((r) => r.oldSlug)).toEqual([oldSlug]);

    expect((await tenantRequest(newSlug, "/")).status).toBe(200);
    for (const [path, expected] of [
      ["/", ""],
      ["/embed?id=main&theme=dark", "/embed?id=main&theme=dark"],
      ["/manage?token=abc-123", "/manage?token=abc-123"],
      ["/verify?token=abc-123", "/verify?token=abc-123"],
    ] as const) {
      const old = await tenantRequest(oldSlug, path);
      expect(old.status, path).toBe(307);
      expect(old.location, path).toContain(`://${newSlug}.`);
      expect(old.location!.endsWith(expected), `${path} → ${old.location}`).toBe(true);
    }
    // A slug nobody ever had is still a 404.
    expect((await tenantRequest(uniqueSlug("nie"), "/")).status).toBe(404);

    // Nobody else can take the old address while it redirects …
    const taken = await save({ slug: oldSlug });
    expect(taken.status, taken.body).toBe(409);
    expect(taken.json<{ error: string }>().error).toBe("Diese Web-Adresse ist bereits vergeben");
    const signup = await request("/api/signup", {
      json: {
        firstName: "Nina",
        lastName: "Neu",
        email: uniqueEmail("neu"),
        restaurantName: "Neues Lokal",
        slug: oldSlug,
        plan: "starter",
        acceptTerms: true,
      },
    });
    expect(signup.status, signup.body).toBe(409);
    expect(signup.json<{ error: string }>().error).toBe("slug_taken");

    // … but the restaurant itself can go back, which ends the redirect.
    const back = await request("/api/admin/restaurant", { method: "PUT", json: { slug: oldSlug }, jar });
    expect(back.status, back.body).toBe(200);
    expect((await tenantRequest(oldSlug, "/")).status).toBe(200);
    const formerNew = await tenantRequest(newSlug, "/");
    expect(formerNew.status).toBe(307);
    expect(formerNew.location).toContain(`://${oldSlug}.`);
  });
});

describe("what a guest page loads (AC-006)", () => {
  it("names no font host in the page or its policy", async () => {
    await db.update(schema.restaurants).set({ fontFamily: "Lora" }).where(eq(schema.restaurants.id, home.restaurant.id));
    for (const path of ["/", "/embed"]) {
      const res = await tenantRequest(home.restaurant.slug, path);
      expect(res.status, path).toBe(200);
      expect(res.body, path).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
      expect(String(res.headers["content-security-policy"] ?? ""), path).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
      // The chosen font is applied, and its files are declared by the app's own stylesheet.
      expect(res.body, path).toMatch(/font-family: \\?(&quot;|")Lora/);
    }
  });

  it("serves an English page with the document language set", async () => {
    await db.update(schema.restaurants).set({ bookingLanguage: "en" }).where(eq(schema.restaurants.id, home.restaurant.id));
    const res = await tenantRequest(home.restaurant.slug, "/");
    expect(res.body).toContain('document.documentElement.lang="en"');
    await db.update(schema.restaurants).set({ bookingLanguage: "de" }).where(eq(schema.restaurants.id, home.restaurant.id));
  });
});
