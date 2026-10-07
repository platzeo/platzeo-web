/**
 * Loaded into every API test file: closes the file's database pool when its
 * tests are done, so the worker can exit.
 */
import { afterAll } from "vitest";
import { closeDb } from "../helpers/db";

afterAll(async () => {
  await closeDb();
});
