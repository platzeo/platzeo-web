/**
 * A floor under the time of an answer, for routes whose answer must not
 * tell whether an address has an account: with an account there is a token
 * to write, without one there is nothing to do, and the few milliseconds
 * between the two can be measured from outside (S2CG-1).
 *
 * `const hold = answerFloor()` at the start of the work that differs, then
 * `await hold()` before every answer that follows it. The mail itself must
 * not be awaited by such a route: a mail server takes far longer than any
 * floor that a person would not notice.
 */
export const ANSWER_FLOOR_MS = 250;

/**
 * The floor of the two sign-up routes. They hash a password (about 300 ms)
 * and then either create an account or write nothing, which differed by 12
 * and by 30 ms. The floor lies above the slowest sign-up measured.
 */
export const SIGNUP_FLOOR_MS = 750;

export function answerFloor(ms: number = ANSWER_FLOOR_MS): () => Promise<void> {
  const startedAt = Date.now();
  return async () => {
    const rest = ms - (Date.now() - startedAt);
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
  };
}
