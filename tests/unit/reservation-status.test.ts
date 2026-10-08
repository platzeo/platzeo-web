/**
 * Which status of a reservation may follow which: the one list the server
 * enforces and the admin's drawer offers. A request the restaurant declined
 * is stored as "cancelled" but goes back to an open request only (VO-03).
 */
import { describe, expect, it } from "vitest";
import {
  ALLOWED_TRANSITIONS,
  RESERVATION_STATUSES,
  allowedNextStatuses,
  canChangeStatus,
  reservationStatusLabel,
} from "@/lib/reservation-status";

describe("the steps of a reservation", () => {
  it("allows the forward steps and the ways back that undo a mis-tap, fourteen in all", () => {
    const allowed = RESERVATION_STATUSES.flatMap((from) => ALLOWED_TRANSITIONS[from].map((to) => `${from}>${to}`));
    expect(allowed.sort()).toEqual(
      [
        "pending>confirmed",
        "pending>cancelled",
        "pending>seated",
        "confirmed>seated",
        "confirmed>cancelled",
        "confirmed>no_show",
        "confirmed>pending",
        "seated>completed",
        "seated>confirmed",
        "completed>seated",
        "cancelled>confirmed",
        "cancelled>pending",
        "no_show>confirmed",
        "no_show>seated",
      ].sort(),
    );
  });

  it("a finished visit does not become a request or a cancellation", () => {
    expect(canChangeStatus("completed", "pending")).toBe(false);
    expect(canChangeStatus("completed", "cancelled")).toBe(false);
    expect(canChangeStatus("completed", "seated")).toBe(true);
  });

  it("the same status again is no change and never refused", () => {
    for (const status of RESERVATION_STATUSES) expect(canChangeStatus(status, status)).toBe(true);
  });

  it("a declined request goes back to an open request only", () => {
    expect(allowedNextStatuses("cancelled", true)).toEqual(["pending"]);
    expect(canChangeStatus("cancelled", "pending", true)).toBe(true);
    expect(canChangeStatus("cancelled", "confirmed", true)).toBe(false);
    expect(canChangeStatus("cancelled", "seated", true)).toBe(false);
  });

  it("a cancelled reservation comes back confirmed", () => {
    expect(canChangeStatus("cancelled", "confirmed", false)).toBe(true);
  });

  it("`declined` only means something for a cancelled reservation", () => {
    expect(allowedNextStatuses("confirmed", true)).toEqual(ALLOWED_TRANSITIONS.confirmed);
    expect(reservationStatusLabel("confirmed", true)).toBe("Bestätigt");
  });

  it("a declined request is called Abgelehnt, a cancelled reservation Storniert", () => {
    expect(reservationStatusLabel("cancelled", true)).toBe("Abgelehnt");
    expect(reservationStatusLabel("cancelled")).toBe("Storniert");
  });
});
