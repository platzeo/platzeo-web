/**
 * The routes that mail a link to an address answer the same for an address
 * with an account and for one without, body, status and time (finding
 * S2CG-1). Two of them waited for the mail server before answering, which
 * only an address with an account made them do.
 *
 * A test cannot prove equal timing. It checks what the fix rests on: no
 * answer leaves before the floor, with or without an account, and the mail
 * still arrives although the answer no longer waits for it.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { db, resetDb, schema } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request } from "../helpers/http";
import { ANSWER_FLOOR_MS } from "@/lib/answer-floor";

let home: OwnedRestaurant;
const guestEmail = "timing.gast@platzeo-test.example";

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  await db
    .insert(schema.guestAccounts)
    .values({ email: guestEmail, firstName: "Tina", lastName: "Takt", emailVerifiedAt: new Date() });
});

async function timed(path: string, email: string) {
  const startedAt = performance.now();
  const res = await request(path, { json: { email } });
  return { ms: performance.now() - startedAt, status: res.status, body: res.body };
}

async function mailTo(address: string): Promise<number> {
  const res = await fetch(`http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  return ((await res.json()) as { messages: unknown[] }).messages.length;
}

describe("a request for a link by mail", () => {
  const routes: [string, string, () => string][] = [
    ["staff password reset", "/api/auth/forgot-password", () => home.owner.email],
    ["guest login link", "/api/my/auth/magic-link", () => guestEmail],
    ["guest password reset", "/api/my/auth/forgot-password", () => guestEmail],
  ];

  for (const [what, path, known] of routes) {
    it(`${what}: the same answer, and none before the floor, with and without an account`, async () => {
      const before = await mailTo(known());
      const withAccount = await timed(path, known());
      const without = await timed(path, `niemand.${Date.now()}@platzeo-test.example`);
      const junk = await timed(path, "keine adresse");

      expect(withAccount.status).toBe(200);
      expect([without.status, without.body]).toEqual([withAccount.status, withAccount.body]);
      expect([junk.status, junk.body]).toEqual([withAccount.status, withAccount.body]);
      // A few milliseconds of slack for the clock of the test itself.
      for (const answer of [withAccount, without, junk]) {
        expect(answer.ms, what).toBeGreaterThanOrEqual(ANSWER_FLOOR_MS - 10);
      }
      // The mail is sent although nobody waits for it.
      await expect.poll(() => mailTo(known()), { timeout: 5000 }).toBe(before + 1);
    });
  }
});
