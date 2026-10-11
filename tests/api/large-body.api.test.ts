/**
 * S2CJ-1 (with S2CF-04 and S2CI-2): the proxy's check for a NUL, bytes that
 * are not UTF-8 and half a surrogate pair stopped at 1 MB. A booking padded
 * above that stored the guest as "a�b", and a NUL escape in a padded
 * restaurant update was a 500 with the failed query in the log. Now every
 * body is checked whole, and a body above the limit Next buffers (10 MB) is
 * a 413 before any route sees it.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDaysStr, todayStr } from "@/lib/dates";
import { PROXY_BODY_LIMIT_BYTES } from "@/lib/body-limit";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { DEFAULT_PASSWORD, createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

let home: OwnedRestaurant;
let owner: CookieJar;
const day = addDaysStr(todayStr(), 2);

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, DEFAULT_PASSWORD);
});

/** A JSON object text with `fields` and a padding field, `size` bytes long in UTF-8. */
function padded(fields: string, size: number): string {
  const head = `{${fields},"pad":"`;
  return `${head}${"x".repeat(size - Buffer.byteLength(head) - 2)}"}`;
}

const SIZES = [1_049_280, 3 * 1024 * 1024, PROXY_BODY_LIMIT_BYTES - 1];
const TYPES: [string, Record<string, string>][] = [
  ["json", { "content-type": "application/json" }],
  ["text", { "content-type": "text/plain;charset=UTF-8" }],
  ["no type", {}],
];

describe("junk in a body above 1 MB", () => {
  it("is refused like the same junk in a small body, on a public and on an admin route", async () => {
    const slug = home.restaurant.slug;
    const guest = `"date":"${day}","time":"12:30","partySize":2,"lastName":"Gross","email":"gross@platzeo-test.example","phone":"+49 30 5550020"`;
    const wrong: string[] = [];
    for (const size of SIZES) {
      for (const [typeName, headers] of TYPES) {
        for (const [junkName, junk] of [["surrogate", "\\ud800"], ["NUL", "\\u0000"]]) {
          const reserve = padded(`${guest},"firstName":"a${junk}b"`, size);
          const r = await request(`/api/booking/${slug}/reserve`, { method: "POST", body: reserve, headers });
          if (r.status !== 400 || !r.body.includes("INVALID_JSON")) wrong.push(`reserve ${size} ${typeName} ${junkName}: ${r.status}`);
          const update = padded(`"description":"a${junk}b"`, size);
          const u = await request("/api/admin/restaurant", { method: "PUT", body: update, headers, jar: owner });
          if (u.status !== 400 || !u.body.includes("INVALID_JSON")) wrong.push(`restaurant ${size} ${typeName} ${junkName}: ${u.status}`);
        }
      }
      // Bytes that are not UTF-8.
      const head = `{${guest},"pad":"${"x".repeat(size - 400)}","firstName":"a`;
      const raw = Buffer.concat([Buffer.from(head), Buffer.from([0xff]), Buffer.from('b"}')]);
      const b = await request(`/api/booking/${slug}/reserve`, { method: "POST", body: raw, headers: TYPES[0][1] });
      if (b.status !== 400) wrong.push(`reserve ${size} byte FF: ${b.status}`);
    }
    expect(wrong).toEqual([]);
    expect((await db.select().from(schema.guests)).filter((g) => g.lastName === "Gross")).toEqual([]);
    const [row] = await db.select({ description: schema.restaurants.description }).from(schema.restaurants).where(eq(schema.restaurants.id, home.restaurant.id));
    expect(row.description ?? "").not.toContain("�");
  });

  it("leaves a large clean body alone", async () => {
    for (const size of SIZES) {
      const description = `Groß ${size} 😀`;
      const res = await request("/api/admin/restaurant", { method: "PUT", body: padded(`"description":${JSON.stringify(description)}`, size), headers: { "content-type": "application/json" }, jar: owner });
      expect(res.status, `${size}: ${res.body.slice(0, 120)}`).toBe(200);
      const [row] = await db.select({ description: schema.restaurants.description }).from(schema.restaurants).where(eq(schema.restaurants.id, home.restaurant.id));
      expect(row.description).toBe(description);
    }
    // A booking with umlauts and an emoji, padded above 1 MB.
    const booking = padded(
      `"date":"${day}","time":"13:00","partySize":2,"firstName":"Zoë 😀","lastName":"Jörg-Äßé","email":"zoe.gross@platzeo-test.example","phone":"+49 30 5550021"`,
      1_100_000,
    );
    const booked = await request(`/api/booking/${home.restaurant.slug}/reserve`, { method: "POST", body: booking, headers: { "content-type": "application/json" } });
    expect(booked.status, booked.body.slice(0, 200)).toBe(201);
    const stored = (await db.select().from(schema.guests)).filter((g) => g.lastName === "Jörg-Äßé");
    expect(stored.map((g) => g.firstName)).toEqual(["Zoë 😀"]);
  });

  it("leaves a multipart upload above 1 MB to the upload route", async () => {
    const boundary = "----platzeogross";
    const upload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xed, 0xa0, 0x80]),
      Buffer.alloc(2 * 1024 * 1024, 0),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await request("/api/admin/upload", {
      method: "POST",
      jar: owner,
      body: upload,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    });
    expect(res.body).not.toContain("INVALID_JSON");
    expect(res.body).not.toContain("PAYLOAD_TOO_LARGE");
    expect(res.status).toBeLessThan(500);
  });
});

describe("a body above the limit Next buffers", () => {
  it("is a 413 before any route reads it", async () => {
    const big = padded(`"description":"ok"`, PROXY_BODY_LIMIT_BYTES + 10);
    const res = await request("/api/admin/restaurant", { method: "PUT", body: big, headers: { "content-type": "application/json" }, jar: owner });
    expect(res.status, res.body.slice(0, 120)).toBe(413);
    expect(res.json<{ code: string }>().code).toBe("PAYLOAD_TOO_LARGE");
    const reserve = await request(`/api/booking/${home.restaurant.slug}/reserve`, { method: "POST", body: big, headers: { "content-type": "application/json" } });
    expect(reserve.status).toBe(413);
  });
});
