import { beforeEach, describe, expect, it, vi } from "vitest";

// LF-08: the card list is searched, filtered, sorted and paged by the
// database. What the query is built from is checked here without one; the
// behaviour against real rows is in tests/api/loyalty.api.test.ts.

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());
vi.mock("@/lib/db", () => ({ db: fake.db }));

import { renderSql } from "../helpers/fake-db";
import {
  CARD_LIST_DEFAULT_LIMIT,
  CARD_LIST_MAX_LIMIT,
  cardListParams,
  cardListQuerySchema,
  cardSearchCondition,
  effectiveStatusSql,
  escapeLike,
  listCards,
} from "@/lib/loyalty/card-list";
import { effectiveCardStatus } from "@/lib/loyalty/card-state";

const parse = (query: string) => cardListQuerySchema.safeParse(cardListParams(new URL(`http://localhost/x${query}`)));

beforeEach(() => fake.reset());

describe("the parameters of the card list", () => {
  it("default to the first page, every status, newest first", () => {
    const parsed = parse("");
    expect(parsed.success && parsed.data).toEqual({
      limit: CARD_LIST_DEFAULT_LIMIT,
      offset: 0,
      q: "",
      status: "all",
      sort: "newest",
      fields: "all",
    });
    // An empty parameter is the same as none.
    expect(parse("?q=&status=&limit=").success).toBe(true);
  });

  it("take whole numbers within their range only", () => {
    expect(parse(`?limit=${CARD_LIST_MAX_LIMIT}&offset=400`)).toMatchObject({ success: true, data: { limit: 200, offset: 400 } });
    expect(parse("?limit=0")).toMatchObject({ success: true, data: { limit: 0 } });
    for (const bad of ["?limit=201", "?limit=-1", "?limit=1e2", "?limit=abc", "?offset=-5", "?offset=1.5", "?status=deleted", "?sort=x", "?fields=email"]) {
      expect(parse(bad).success, bad).toBe(false);
    }
  });

  it("ignore parameters the list does not have", () => {
    expect(parse("?page=3&restaurantId=other")).toMatchObject({ success: true, data: { limit: 50, offset: 0 } });
  });
});

describe("the search of the card list", () => {
  it("writes %, _ and the backslash as themselves", () => {
    expect(escapeLike("50%_a\\b")).toBe("50\\%\\_a\\\\b");
  });

  it("is no condition for an empty query", () => {
    expect(cardSearchCondition("   ", { contact: true, fields: "all" })).toBeUndefined();
  });

  it("asks for every word, in number, name and note, and in the number without dashes", () => {
    const { sql, params } = renderSql(cardSearchCondition("Anna  HAFES0-0012", { contact: false, fields: "all" })!);
    expect(params).toEqual([
      "%anna%", "%anna%", "%anna%", "%anna%", "%anna%",
      "%hafes0-0012%", "%hafes0-0012%", "%hafes0-0012%", "%hafes0-0012%", "%hafes00012%",
    ]);
    expect(sql).toContain('"card_number"');
    expect(sql).toContain('"first_name"');
    expect(sql).toContain('"last_name"');
    expect(sql).toContain('"admin_notes"');
    expect(sql).toMatch(/replace\("loyalty_cards"\."card_number", '-', ''\)/);
    expect(sql).toContain(" and ");
  });

  it("looks at e-mail and phone only for a role that is shown them", () => {
    const without = renderSql(cardSearchCondition("x", { contact: false, fields: "all" })!).sql;
    expect(without).not.toContain('"email"');
    expect(without).not.toContain('"phone"');
    const withContact = renderSql(cardSearchCondition("x", { contact: true, fields: "all" })!).sql;
    expect(withContact).toContain('"email"');
    expect(withContact).toContain('"phone"');
  });

  it("never looks at the QR token, and for the till at number and name only", () => {
    const all = renderSql(cardSearchCondition("x", { contact: true, fields: "all" })!).sql;
    expect(all).not.toContain("qr_token");
    const till = renderSql(cardSearchCondition("x", { contact: true, fields: "name" })!).sql;
    for (const column of ["admin_notes", "email", "phone", "qr_token"]) expect(till, column).not.toContain(column);
    expect(till).toContain('"last_name"');
  });

  it("stops at eight words", () => {
    const { params } = renderSql(cardSearchCondition("a b c d e f g h i j", { contact: false, fields: "name" })!);
    expect(params).toHaveLength(8 * 4);
  });
});

describe("the status of the card list", () => {
  it("is the rule of effectiveCardStatus, written as SQL", () => {
    const now = new Date("2026-10-08T10:00:00Z");
    const { sql, params } = renderSql(effectiveStatusSql(now));
    expect(params).toEqual(["2026-10-08T10:00:00.000Z"]);
    // Blocked first, then expired by status or by date, else active.
    expect(sql.replace(/\s+/g, " ")).toMatch(
      /CASE WHEN "loyalty_cards"\."status" = 'blocked' THEN 'blocked' WHEN "loyalty_cards"\."status" = 'expired' OR \("loyalty_cards"\."expires_at" IS NOT NULL AND "loyalty_cards"\."expires_at" < \$1::timestamptz\) THEN 'expired' ELSE 'active' END/,
    );
    // The same cases in the function the single card uses.
    const past = new Date("2026-10-01T00:00:00Z");
    expect(effectiveCardStatus({ status: "blocked", expiresAt: past }, now)).toBe("blocked");
    expect(effectiveCardStatus({ status: "active", expiresAt: past }, now)).toBe("expired");
    expect(effectiveCardStatus({ status: "expired", expiresAt: null }, now)).toBe("expired");
    expect(effectiveCardStatus({ status: "active", expiresAt: null }, now)).toBe("active");
  });
});

describe("listCards", () => {
  const program = { id: "c9f8e7d6-5b4a-4210-9876-543210fedcba", mode: "points" as const };
  const row = {
    id: "card-1",
    cardNumber: "HAFES0-0001-ABCD",
    qrToken: "the-token",
    stampCount: 0,
    pointsBalance: 120,
    redeemedCount: 0,
    status: "active",
    effectiveStatus: "active",
    issuedAt: new Date("2026-03-02T17:41:09Z"),
    lastUsedAt: null,
    expiresAt: null,
    adminNotes: null,
    guestId: "guest-1",
    firstName: "Anna",
    lastName: "Muster",
    email: "anna@example.com",
    phone: "+49 30 1",
    accountId: "account-1",
  };
  const counts = { all: 3, active: 2, blocked: 1, expired: 0, withBalance: 2 };
  const query = (over: Record<string, string> = {}) => cardListQuerySchema.parse(over);

  it("answers a page with the totals, and without the account id", async () => {
    fake.answer([counts], [{ n: 3 }], [row]);
    const answer = await listCards(program, query(), { full: true });
    expect(answer).toMatchObject({ total: 3, limit: 50, offset: 0, counts });
    expect(answer.cards).toHaveLength(1);
    expect(answer.cards[0]).toMatchObject({ qrToken: "the-token", email: "anna@example.com", hasAccount: true });
    expect(answer.cards[0]).not.toHaveProperty("accountId");
    expect(fake.calls("limit")[0].args).toEqual([50]);
    expect(fake.calls("offset")[0].args).toEqual([0]);
  });

  it("blanks token and contact data without the export permission, keeping the keys", async () => {
    fake.answer([counts], [{ n: 3 }], [row]);
    const answer = await listCards(program, query({ q: "anna" }), { full: false });
    expect(answer.cards[0]).toMatchObject({ qrToken: null, email: null, phone: null, firstName: "Anna" });
    expect(JSON.stringify(answer)).not.toContain("the-token");
    expect(JSON.stringify(answer)).not.toContain("anna@example.com");
  });

  it("does not read rows for limit=0", async () => {
    fake.answer([counts], [{ n: 3 }]);
    const answer = await listCards(program, query({ limit: "0" }), { full: true });
    expect(answer).toMatchObject({ cards: [], total: 3, counts });
    expect(fake.calls("select")).toHaveLength(2);
  });

  it("always asks for this programme's cards", async () => {
    fake.answer([counts], [{ n: 0 }], []);
    await listCards(program, query({ q: "x", status: "blocked", sort: "name", offset: "50" }), { full: true });
    const wheres = fake.wheres();
    expect(wheres).toHaveLength(3);
    for (const where of wheres) expect(where.params).toContain(program.id);
    expect(fake.calls("offset")[0].args).toEqual([50]);
  });
});
