import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { quietQueryErrors } from "./quiet-errors";
import * as schema from "./schema";

const connectionString = process.env.DATABASE_URL!;

const globalForDb = globalThis as unknown as { dbClient: ReturnType<typeof postgres> };

const client =
  globalForDb.dbClient ??
  postgres(connectionString, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    max_lifetime: 60 * 30,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.dbClient = client;
}

export const db = drizzle(client, { schema });

// A failed query must not write the guest data it carried into the server
// log (lib/db/quiet-errors.ts). Development keeps the values: they are what
// one looks for there.
if (process.env.NODE_ENV === "production") {
  quietQueryErrors(db);
}

export type Database = typeof db;
