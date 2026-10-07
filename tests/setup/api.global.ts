/**
 * Runs once before the API tests: take the run lock, bring the test database
 * up to date and make sure a current test server answers.
 */
import { acquireRunLock, ensureServer, releaseRunLock } from "../../scripts/test-server.mjs";

export default async function setup(): Promise<() => void> {
  await acquireRunLock("api tests");
  try {
    await ensureServer();
  } catch (err) {
    releaseRunLock();
    throw err;
  }
  return () => releaseRunLock();
}
