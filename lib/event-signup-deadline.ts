// When signing up for an event ends.
//
// Without a deadline it ends when the event starts. A deadline may lie
// before that, never after it: the booking page used to promise "Anmeldung
// bis 20:00 Uhr" for an event that starts at 19:00 (finding V2G-502).
//
// No database access here: the admin form uses it too.

export const SIGNUP_DEADLINE_MESSAGE =
  "Der Anmeldeschluss darf nicht nach dem Beginn der Veranstaltung liegen.";

/** What is wrong with a deadline, or null. */
export function signupDeadlineError(startsAt: Date, signupClosesAt: Date | null | undefined): string | null {
  if (!signupClosesAt) return null;
  return signupClosesAt.getTime() > startsAt.getTime() ? SIGNUP_DEADLINE_MESSAGE : null;
}

/**
 * The instant from which nobody can sign up any more: the deadline, and the
 * start at the latest. Events saved before the rule may still carry a later
 * deadline; for guests it counts as "until the start".
 */
export function signupClosesAtOf(event: { startsAt: Date; signupClosesAt: Date | null }): Date {
  const deadline = event.signupClosesAt;
  return deadline && deadline.getTime() < event.startsAt.getTime() ? deadline : event.startsAt;
}

/** The deadline a guest is shown: none when it does not come before the start. */
export function shownSignupDeadline(event: { startsAt: Date; signupClosesAt: Date | null }): Date | null {
  const deadline = event.signupClosesAt;
  return deadline && deadline.getTime() < event.startsAt.getTime() ? deadline : null;
}
