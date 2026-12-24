/**
 * Tests for bugs that are known and not fixed yet (unit and API tests; the
 * browser equivalent is in tests/e2e/fixtures.ts).
 *
 * A test that exposes a real bug is never bent until it passes. It asserts
 * the correct behaviour and is registered with `knownBug`, naming the
 * finding it belongs to. Vitest then expects it to fail: the suite stays
 * green while the bug exists, and turns red the moment the bug is fixed,
 * which is the reminder to change `knownBug(...)` back into a plain `it(...)`.
 *
 *   knownBug("T-003", "rejects 30 February", () => {
 *     expect(schema.safeParse({ date: "2026-02-30" }).success).toBe(false);
 *   });
 *
 * The finding id refers to a block in .full-pass/findings/ (or the issue tracker
 * once merged). `npm test` counts these separately as expected failures.
 *
 * Run with SHOW_KNOWN_BUGS=1 to register them as ordinary tests: they then
 * fail with their real assertion message, which shows what the bug looks
 * like and proves each one still fails for the reason it was written for.
 */
import { it } from "vitest";

export const KNOWN_BUG_TAG = "[known bug:";

export function knownBug(
  finding: string,
  name: string,
  fn: () => unknown | Promise<unknown>,
  timeout?: number,
): void {
  const register = process.env.SHOW_KNOWN_BUGS === "1" ? it : it.fails;
  register(`${name} ${KNOWN_BUG_TAG} ${finding}]`, fn, timeout);
}
