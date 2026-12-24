/**
 * Messages to Slack, Teams and Telegram (lib/integrations). The first part
 * records reservations with the app's own code in this process and sends to
 * a local listener, as webhook-outbox.api.test.ts does; the second part goes
 * through the server.
 */
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const slot = process.env.PLATZEO_TEST_SLOT;
  process.env.DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/platzeo_test${slot && slot !== "0" ? `_${slot}` : ""}`;
  process.env.WEBHOOK_ALLOW_LOOPBACK = "1";
  process.env.AUTH_SECRET = "test-only-auth-secret-0123456789abcdef0123456789abcdef";
});

import { addDaysStr, todayStr } from "@/lib/dates";
import { sealAddress } from "@/lib/integrations/channel-address";
import { LOCAL_TWO_FACTOR_KEY } from "../../scripts/local-keys.mjs";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { TEST_DATABASE_URL, uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";

const PATH = "/api/admin/connections/channels";
type Channel = { id: string; name: string; topics: string[]; includeNames: boolean; waiting: boolean };

let home: OwnedRestaurant;
let listener: Server;
let listenerUrl: string;
let answer = 200;
const seen: { path: string; body: string }[] = [];

beforeAll(async () => {
  expect(process.env.DATABASE_URL).toBe(TEST_DATABASE_URL);
  process.env.TWO_FACTOR_KEY = LOCAL_TWO_FACTOR_KEY;
  await resetDb();
  home = await createOwnedRestaurant();
  listener = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", body });
      res.writeHead(answer);
      res.end("ok");
    });
  });
  await new Promise<void>((ok) => listener.listen(0, "127.0.0.1", ok));
  listenerUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  await new Promise((ok) => listener.close(ok));
  const client = (globalThis as unknown as { dbClient?: { end: (o: { timeout: number }) => Promise<void> } }).dbClient;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await client?.end({ timeout: 5 });
});

beforeEach(async () => {
  await db.delete(schema.webhooks);
  seen.length = 0;
  answer = 200;
});

async function channel(kind: string, over: Partial<typeof schema.webhooks.$inferInsert> = {}) {
  const id = randomUUID();
  const url = over.url ?? `${listenerUrl}/${kind}`;
  const [row] = await db
    .insert(schema.webhooks)
    .values({
      id,
      restaurantId: home.restaurant.id,
      kind,
      name: kind,
      secret: "whsec_x",
      events: ["new", "request", "cancelled"],
      ...over,
      // As the route stores the address of these two.
      url: kind === "slack" || kind === "teams" ? sealAddress(url, id)! : url,
    })
    .returning();
  return row;
}

async function booked(status: "confirmed" | "pending", lastName = "Gast") {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Greta", lastName, email: uniqueEmail("kanal") })
    .returning();
  const [reservation] = await db
    .insert(schema.reservations)
    .values({ restaurantId: home.restaurant.id, guestId: guest.id, date: "2027-03-05", time: "19:30", partySize: 4, status })
    .returning();
  return { guest, reservation };
}

describe("a message", () => {
  it("goes to the channels that asked for it, with the name only where it was chosen", async () => {
    const { recordReservationCreated } = await import("@/lib/events");
    const { drainWebhookOutbox } = await import("@/lib/webhooks");
    await channel("slack", { includeNames: true });
    await channel("teams", { includeNames: false });
    await channel("slack", { url: `${listenerUrl}/only-cancelled`, events: ["cancelled"] });
    // An ordinary webhook gets no team message, and a channel no webhook event.
    await channel("webhook", { events: ["reservation.created"] });

    const { guest, reservation } = await booked("confirmed", "<!channel> & Co");
    await db.transaction((tx) => recordReservationCreated({ guest }, { reservation, guest }, tx as never));
    // Nobody hears of a booking whose address is still to be confirmed.
    const open = await booked("pending");
    await recordReservationCreated({ guest: open.guest }, { ...open, awaitingVerification: true });
    await drainWebhookOutbox();

    expect(seen.map((s) => s.path).sort()).toEqual(["/slack", "/teams"]);
    const slack = JSON.parse(seen.find((s) => s.path === "/slack")!.body) as { text: string };
    expect(slack.text).toContain("Neue Reservierung: G. &lt;!channel&gt; &amp; Co, 4 Personen, Fr., 05.03.2027, 19:30 Uhr");
    expect(slack.text).toContain(`reservation=${reservation.id}`);
    const teams = seen.find((s) => s.path === "/teams")!.body;
    expect(teams).toContain("Neue Reservierung: 4 Personen");
    expect(teams).not.toContain("channel");
  });

  it("a cancellation waits for the message about the booking, whatever becomes of that one", async () => {
    const { recordReservationCreated, recordReservationChanged } = await import("@/lib/events");
    const { drainWebhookOutbox } = await import("@/lib/webhooks");
    await channel("slack");
    const { guest, reservation } = await booked("confirmed");
    await recordReservationCreated({ guest }, { reservation, guest });
    await recordReservationChanged({ guest }, { before: reservation, after: { ...reservation, status: "cancelled" }, guest });
    answer = 500;
    await drainWebhookOutbox();
    expect(seen.map((s) => /Neue Reservierung|Stornierung/.exec(s.body)?.[0])).toEqual(["Neue Reservierung"]);
    answer = 200;
    await drainWebhookOutbox({ now: new Date(Date.now() + 61_000) });
    expect(seen.map((s) => /Neue Reservierung|Stornierung/.exec(s.body)?.[0])).toEqual(["Neue Reservierung", "Neue Reservierung", "Stornierung"]);
  });

  it("a request is called a request, and erasing the guest empties what the log kept", async () => {
    const { recordReservationCreated } = await import("@/lib/events");
    const { drainWebhookOutbox } = await import("@/lib/webhooks");
    const hook = await channel("slack");
    const { guest, reservation } = await booked("pending");
    await recordReservationCreated({ guest }, { reservation, guest });
    await drainWebhookOutbox();
    expect(seen[0].body).toContain("Neue Anfrage: G. Gast");

    // A guest with a visit ahead cannot be deleted.
    await db.update(schema.reservations).set({ status: "cancelled" }).where(eq(schema.reservations.id, reservation.id));
    const jar = await login(home.owner.email, home.owner.password);
    expect((await request(`/api/admin/guests/${guest.id}`, { jar, method: "DELETE" })).status).toBe(200);
    const [logged] = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.webhookId, hook.id));
    expect(logged.requestBody).toBeNull();
  });
});

describe("Telegram", () => {
  it("a chat is connected by the code of the link, once, and only by Telegram", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "1:test");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "platzeo_bot");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "geheim");
    const bot = await import("@/lib/integrations/telegram");
    // The answers of the bot would go to the real Telegram.
    const hooks = await import("@/lib/webhooks");
    const send = vi.spyOn(hooks, "safeRequest").mockResolvedValue({ status: 200, text: "{}" });
    const { POST } = await import("@/app/api/integrations/telegram/route");
    const update = (text: string, chatId: number, secret = "geheim") =>
      POST(
        new NextRequest("http://localhost/api/integrations/telegram", {
          method: "POST",
          headers: { "x-telegram-bot-api-secret-token": secret },
          body: JSON.stringify({ message: { text, chat: { id: chatId, title: "Service", type: "group" } } }),
        }),
      );
    const row = await channel("telegram", { url: "telegram:", active: false });
    const now = async () => (await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, row.id)))[0];
    const code = bot.telegramCode(row.id)!;
    expect(code.length).toBeLessThanOrEqual(64);

    expect((await update(`/start ${code}`, -100, "falsch")).status).toBe(404);
    await update(`/start ${bot.telegramCode(row.id, new Date(Date.now() - 2 * 3_600_000))}`, -100);
    // Changed in the signature, not in the last character, which holds spare bits.
    await update(`/start ${code.slice(0, 35)}${code[35] === "A" ? "B" : "A"}${code.slice(36)}`, -100);
    expect(await now()).toMatchObject({ url: "telegram:", active: false });

    await update(`/start@platzeo_bot ${code}`, -100);
    expect(await now()).toMatchObject({ url: "telegram:-100", active: true, name: "Telegram: Service" });
    await update(`/start ${code}`, -666);
    expect((await now()).url).toBe("telegram:-100");
    send.mockRestore();
    vi.unstubAllEnvs();
  });
});

describe("the settings", () => {
  it("take only addresses of the service, and never show one again", async () => {
    const jar = await login(home.owner.email, home.owner.password);
    const add = (json: Record<string, unknown>) =>
      request(PATH, { jar, method: "POST", json: { kind: "slack", topics: ["new"], includeNames: false, ...json } });
    for (const url of ["https://hooks.slack.com.evil.example/x", "http://hooks.slack.com/x", "https://127.0.0.1/x", "https://a@hooks.slack.com/x", ""]) {
      expect((await add({ url })).status, url).toBe(400);
    }
    expect((await add({ kind: "teams", url: "https://firma.webhook.office.com/webhookb2/x" })).body).toContain("abgeschaltet");

    const made = await add({ url: "https://hooks.slack.com/services/T0/B0/geheim" });
    expect(made.status, made.body).toBe(201);
    const { id } = made.json<Channel>();
    const [stored] = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, id));
    expect(stored.url).not.toContain("slack");
    const answers = [
      made,
      await request(PATH, { jar }),
      await request("/api/admin/connections", { jar }),
      await request("/api/admin/webhooks", { jar }),
      await request(`/api/admin/webhooks/${id}`, { jar }),
      await request(`${PATH}/${id}`, { jar, method: "PATCH", json: { topics: ["cancelled", "new"], includeNames: true } }),
    ];
    for (const res of answers) expect(res.body).not.toContain("geheim");
    expect(answers[4].status).toBe(404);
    expect(answers[5].json<Channel>()).toMatchObject({ topics: ["new", "cancelled"], includeNames: true });

    const other = await createOwnedRestaurant();
    const theirs = await login(other.owner.email, other.owner.password);
    expect((await request(`${PATH}/${id}`, { jar: theirs, method: "DELETE" })).status).toBe(404);
    expect((await request(`${PATH}/${id}`, { jar, method: "DELETE" })).status).toBe(200);
  });
});

describe("events of sign-ups and activity bookings", () => {
  it("are sent for what guests and staff do", async () => {
    const jar = await login(home.owner.email, home.owner.password);
    const hook = await channel("webhook", {
      url: "https://example.com/hook",
      events: ["event_signup.created", "event_signup.updated", "event_signup.cancelled", "resource_booking.created", "resource_booking.cancelled"],
    });
    const sent = async () =>
      (await db.select().from(schema.webhookOutbox).where(eq(schema.webhookOutbox.webhookId, hook.id)))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((r) => r.event);

    const startsAt = new Date(`${addDaysStr(todayStr(), 5)}T17:00:00Z`);
    const [event] = await db
      .insert(schema.events)
      .values({
        restaurantId: home.restaurant.id,
        title: "Weinprobe",
        slug: "weinprobe",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3 * 3_600_000),
        published: true,
        signupEnabled: true,
      })
      .returning();
    const signup = await request(`/api/booking/${home.restaurant.slug}/events/weinprobe/signup`, {
      method: "POST",
      json: { firstName: "Greta", lastName: "Gast", email: uniqueEmail("wein"), partySize: 2 },
    });
    expect(signup.status, signup.body).toBe(200);
    await expect.poll(sent, { timeout: 5000 }).toEqual(["event_signup.created"]);
    const { id } = signup.json<{ signup: { id: string } }>().signup;
    const change = (json: Record<string, unknown>) => request(`/api/admin/events/${event.id}/signups/${id}`, { jar, method: "PUT", json });
    await change({ partySize: 3 });
    await expect.poll(sent, { timeout: 5000 }).toHaveLength(2);
    // Nothing changed: nothing is sent.
    await change({ partySize: 3 });
    await change({ status: "cancelled" });
    await expect.poll(sent, { timeout: 5000 }).toEqual(["event_signup.created", "event_signup.updated", "event_signup.cancelled"]);
  });
});
