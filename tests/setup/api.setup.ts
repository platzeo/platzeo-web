/**
 * Loaded into every API test file: closes the file's database pool when its
 * tests are done, so the worker can exit.
 *
 * It also names the database for app code that a test loads into its own
 * process (`import("@/lib/…")`). All API files share one worker, and
 * `@/lib/db` reads DATABASE_URL once, when it is first loaded: a file that
 * set the variable itself came too late whenever an earlier file had loaded
 * app code already, and the app then connected with the defaults of the
 * machine (H2-A8). Never anything but the test database.
 */
import { afterAll } from "vitest";
import { closeDb } from "../helpers/db";
import { TEST_DATABASE_URL } from "../helpers/env";

process.env.DATABASE_URL = TEST_DATABASE_URL;

afterAll(async () => {
  await closeDb();
});
