/**
 * Runs once before the browser tests: take the run lock, make sure a current
 * test server answers, empty the test database and the test mail.
 *
 * Browser tests run in parallel against that one database, so they do not
 * reset it again. Each test creates its own restaurant and accounts with
 * unique slugs and addresses (tests/helpers/fixtures.ts).
 */
import { acquireRunLock, ensureServer, releaseRunLock } from "../../scripts/test-server.mjs";
import { closeDb, resetDb } from "../helpers/db";
import { clearInbox } from "../helpers/mailpit";

export default async function globalSetup(): Promise<() => void> {
  await acquireRunLock("browser tests");
  try {
    await ensureServer();
    await resetDb();
    await clearInbox();
    await closeDb();
  } catch (err) {
    releaseRunLock();
    throw err;
  }
  return () => releaseRunLock();
}
