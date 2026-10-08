/**
 * A stand-in for the Drizzle `db` of `@/lib/db`, for unit tests that call a
 * route handler without a database. It answers every query with the next
 * queued result and records what the query was built from, so a test can
 * read the values a handler bound into its conditions.
 *
 *   const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());
 *   vi.mock("@/lib/db", () => ({ db: fake.db }));
 *
 *   fake.answer([{ total: 3 }], [{ total: 12 }]);   // first query, second query
 *   await GET();
 *   fake.params();                                   // every bound value, in order
 *
 * Results are handed out in the order the queries are started (`db.select()`
 * and friends), which is also their order inside a `Promise.all([...])`.
 */
import { PgDialect } from "drizzle-orm/pg-core";
import { is, SQL } from "drizzle-orm";

export type RecordedCall = { query: number; method: string; args: unknown[] };

const dialect = new PgDialect();

/** Text and bound values of a Drizzle condition or expression. */
export function renderSql(fragment: SQL): { sql: string; params: unknown[] } {
  const { sql, params } = dialect.sqlToQuery(fragment);
  return { sql, params };
}

export function fakeDb() {
  let pending: unknown[][] = [];
  let calls: RecordedCall[] = [];
  let started = 0;

  function chain(query: number, result: unknown[]) {
    const proxy: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (ok: (rows: unknown[]) => unknown, fail?: (error: unknown) => unknown) =>
              Promise.resolve(result).then(ok, fail);
          }
          return (...args: unknown[]) => {
            calls.push({ query, method: String(prop), args });
            return proxy;
          };
        },
      },
    );
    return proxy;
  }

  function start(method: string) {
    return (...args: unknown[]) => {
      const query = started++;
      calls.push({ query, method, args });
      return chain(query, pending.shift() ?? []);
    };
  }

  const db = {
    select: start("select"),
    selectDistinct: start("selectDistinct"),
    insert: start("insert"),
    update: start("update"),
    delete: start("delete"),
    execute: start("execute"),
    /** Runs the callback with the same fake; nothing is rolled back. */
    transaction: async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => run(db),
  };

  return {
    db,
    /** Queue the results of the next queries, in the order they are started. */
    answer(...results: unknown[][]) {
      pending.push(...results);
    },
    /** Forget queued results and recorded calls. */
    reset() {
      pending = [];
      calls = [];
      started = 0;
    },
    calls(method?: string): RecordedCall[] {
      return method ? calls.filter((c) => c.method === method) : calls;
    },
    /** The conditions passed to `.where(...)`, rendered, one per query that had one. */
    wheres(): { sql: string; params: unknown[] }[] {
      return calls
        .filter((c) => c.method === "where" && is(c.args[0], SQL))
        .map((c) => renderSql(c.args[0] as SQL));
    },
    /** Every value bound into a `.where(...)`, across all queries. */
    params(): unknown[] {
      return this.wheres().flatMap((w) => w.params);
    },
  };
}

export type FakeDb = ReturnType<typeof fakeDb>;
