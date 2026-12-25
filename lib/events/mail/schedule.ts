/**
 * The in-process trigger of the drains: mails to guests and to restaurants,
 * and texts to guests. Kept apart from the drains themselves: record.ts is
 * loaded wherever an event is recorded, and should not pull the mail
 * templates and the SMTP client in with it.
 */

type State = { running: boolean; again: boolean };
const globalForMail = globalThis as unknown as { __platzeoMailDrain?: State; __platzeoTextDrain?: State };

/** Send the mails that are due soon, without waiting for it. */
export function scheduleMailDrain(): void {
  schedule((globalForMail.__platzeoMailDrain ??= { running: false, again: false }), async () => {
    const [{ drainRestaurantMail }, { drainGuestMail }] = await Promise.all([import("./drain"), import("./guest-drain")]);
    await Promise.all([drainGuestMail(), drainRestaurantMail()]);
  });
}

/** The same for the texts, by themselves: a slow provider must not hold up a mail. */
export function scheduleTextDrain(): void {
  schedule((globalForMail.__platzeoTextDrain ??= { running: false, again: false }), async () => {
    const { drainGuestTexts } = await import("@/lib/sms/drain");
    await drainGuestTexts();
  });
}

/**
 * One drain at a time per process; a call that arrives while one runs makes
 * it run once more.
 */
function schedule(state: State, drain: () => Promise<void>): void {
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  setImmediate(async () => {
    try {
      do {
        state.again = false;
        await drain();
      } while (state.again);
    } catch (err) {
      console.error("[mail] drain could not start:", err);
    } finally {
      state.running = false;
    }
  });
}
