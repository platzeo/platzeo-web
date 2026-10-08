/**
 * A failed query keeps its values out of the log (finding MA-23): the error
 * Drizzle throws names the statement and how many values there were, not
 * the values.
 */
import { DrizzleQueryError } from "drizzle-orm/errors";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { quietQueryErrors, withoutValues } from "@/lib/db/quiet-errors";

const SECRET = "nina.null@platzeo-test.example";

describe("withoutValues", () => {
  it("takes the values out of message, params and stack and keeps the cause", () => {
    const cause = Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "22021",
      constraint_name: "guests_email_idx",
      detail: `Key (email)=(${SECRET}) already exists.`,
    });
    const error = new DrizzleQueryError('insert into "guests" ("email", "phone") values ($1, $2)', [SECRET, "+49 30 5550000"], cause);
    expect(inspect(error)).toContain(SECRET);

    const quiet = withoutValues(error);
    expect(quiet).toBe(error);
    expect(quiet.message).toBe('Failed query: insert into "guests" ("email", "phone") values ($1, $2)\nparams: 2 values, not logged');
    expect(quiet.params).toEqual([]);
    expect(quiet.cause).toBe(cause);
    expect(inspect(quiet)).not.toContain(SECRET);
    expect(inspect(quiet)).not.toContain("5550000");
    expect(inspect(quiet)).toContain("22021");
    // The database's sentence about the row is gone, the rule it names stays.
    expect((quiet.cause as unknown as { detail: string }).detail).toBe("not logged");
    expect(inspect(quiet)).toContain("guests_email_idx");
  });

  it("leaves every other error alone", () => {
    const plain = new Error("Failed query: looks like one");
    expect(withoutValues(plain)).toBe(plain);
    expect(plain.message).toBe("Failed query: looks like one");
    expect(withoutValues("text")).toBe("text");
    expect(withoutValues(null)).toBe(null);
  });
});

describe("quietQueryErrors", () => {
  it("reaches the errors of a real Drizzle client", async () => {
    // Nothing listens on this port: the query fails without a database.
    const client = postgres("postgres://nobody:nothing@127.0.0.1:9/none", { max: 1, connect_timeout: 2, onnotice: () => {} });
    const db = drizzle(client);
    expect(quietQueryErrors(db)).toBe(true);
    expect(quietQueryErrors(db)).toBe(true);

    const failed = await db.execute(sql`select ${SECRET}::text as address`).then(
      () => null,
      (error: unknown) => error,
    );
    await client.end({ timeout: 1 });
    expect(failed).toBeInstanceOf(Error);
    const error = failed as Error & { params: unknown[] };
    expect(error.message).toContain("Failed query: select $1::text as address");
    expect(error.message).toContain("params: 1 value, not logged");
    expect(error.params).toEqual([]);
    expect(inspect(error)).not.toContain(SECRET);
  });

  it("says no when the client is not one it knows", () => {
    expect(quietQueryErrors({})).toBe(false);
    expect(quietQueryErrors(null)).toBe(false);
  });
});
