/**
 * The in-process trigger of the mail drains, to guests and to restaurants. Kept apart from the drains
 * themselves: record.ts is loaded wherever an event is recorded, and should not
 * pull the mail templates and the SMTP client in with it.
 */

const globalForMail = globalThis as unknown as {
  __platzeoMailDrain?: { running: boolean; again: boolean };
};

/**
 * Send what is due soon, without waiting for it. One drain at a time per
 * process; a call that arrives while one runs makes it run once more.
 */
export function scheduleMailDrain(): void {
  const state = (globalForMail.__platzeoMailDrain ??= { running: false, again: false });
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  setImmediate(async () => {
    try {
      const [{ drainRestaurantMail }, { drainGuestMail }] = await Promise.all([import("./drain"), import("./guest-drain")]);
      do {
        state.again = false;
        await Promise.all([drainGuestMail(), drainRestaurantMail()]);
      } while (state.again);
    } catch (err) {
      console.error("[mail] drain could not start:", err);
    } finally {
      state.running = false;
    }
  });
}
