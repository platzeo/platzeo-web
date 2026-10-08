/**
 * Until when guests sign up for an event (finding V2G-502): the deadline,
 * and the start at the latest.
 */
import { describe, expect, it } from "vitest";
import { shownSignupDeadline, signupClosesAtOf, signupDeadlineError } from "@/lib/event-signup-deadline";
import { eventCreateSchema } from "@/lib/validations";

const at = (iso: string) => new Date(iso);
const startsAt = at("2026-11-27T18:00:00Z");

describe("the sign-up deadline of an event", () => {
  it("may lie before the start or on it, not after it", () => {
    expect(signupDeadlineError(startsAt, null)).toBeNull();
    expect(signupDeadlineError(startsAt, at("2026-11-25T17:00:00Z"))).toBeNull();
    expect(signupDeadlineError(startsAt, startsAt)).toBeNull();
    expect(signupDeadlineError(startsAt, at("2026-11-27T19:00:00Z"))).toMatch(/nicht nach dem Beginn/);
  });

  it("closes at the start at the latest, also for an event stored with a later deadline", () => {
    const early = at("2026-11-25T17:00:00Z");
    const late = at("2026-11-27T19:00:00Z");
    expect(signupClosesAtOf({ startsAt, signupClosesAt: null })).toEqual(startsAt);
    expect(signupClosesAtOf({ startsAt, signupClosesAt: early })).toEqual(early);
    expect(signupClosesAtOf({ startsAt, signupClosesAt: late })).toEqual(startsAt);
    expect(shownSignupDeadline({ startsAt, signupClosesAt: early })).toEqual(early);
    expect(shownSignupDeadline({ startsAt, signupClosesAt: late })).toBeNull();
    expect(shownSignupDeadline({ startsAt, signupClosesAt: startsAt })).toBeNull();
  });

  it("is refused by the schema of a new event", () => {
    const input = {
      title: "Weinabend",
      slug: "weinabend",
      startsAt: "2026-11-27T19:00",
      endsAt: "2026-11-27T22:00",
      signupEnabled: true,
    };
    expect(eventCreateSchema.safeParse({ ...input, signupClosesAt: "2026-11-27T19:00" }).success).toBe(true);
    const late = eventCreateSchema.safeParse({ ...input, signupClosesAt: "2026-11-27T20:00" });
    expect(late.success).toBe(false);
    expect(late.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([
      ["signupClosesAt", "Der Anmeldeschluss darf nicht nach dem Beginn der Veranstaltung liegen."],
    ]);
  });
});
