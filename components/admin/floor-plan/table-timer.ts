import type { Reservation, Table } from "@/lib/types";
import { dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { reservationTableIds } from "@/lib/table-state";
import { minutesSince, seatedMoment } from "@/lib/seated-now";

// ── Live floor-plan countdown ─────────────────────────────────────────
// Turns the abstract "reserved"/"occupied" status into a concrete, ticking
// sense of time so staff can read the room at a glance:
//   • occupied  → how much of the seated party's slot is left (drains to 0)
//   • reserved  → how long until the next booking is due to arrive
// Both feed a progress ring + a minute badge rendered on the table token.

export interface TableTimer {
  kind: "occupied" | "reserved";
  /** Minutes left until the slot ends (occupied) or until arrival (reserved). Negative = overdue. */
  remainingMinutes: number;
  /** Span the ring represents — the slot duration, or the lead-in window. */
  totalMinutes: number;
  /** 0..1 share of `totalMinutes` still remaining (the ring fills as this drains). */
  fractionRemaining: number;
  /** True once the slot is nearly over / arrival is imminent. */
  urgent: boolean;
}

const OCCUPIED_URGENT_MIN = 15;
const RESERVED_LEAD_WINDOW_MIN = 60; // ring fills over the last hour before arrival
const RESERVED_SHOW_WITHIN_MIN = 180; // don't clutter far-future reservations
const RESERVED_URGENT_MIN = 10;
const DEFAULT_SLOT_MIN = 120;

const SEATED: Reservation["status"][] = ["seated"];
const UPCOMING: Reservation["status"][] = ["confirmed", "pending"];

/** Minutes since local midnight for an "HH:MM" string, or null if unparseable. */
function hhmmToMinutes(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || "");
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/**
 * Derive the on-table countdown for the live floor plan. Gated on the table's
 * current status so the timer always matches the colour staff already see.
 * Returns null when there is nothing meaningful to show.
 */
export function getTableTimer(
  table: Table,
  reservations: Reservation[],
  now: Date,
): TableTimer | null {
  // Reservation times are restaurant wall-clock time; so is "now".
  const nowMin = minuteOfDayInTz(now);
  // The list may hold another day (the store keeps the day somebody last
  // looked at), and a party on combined tables sits at every one of them.
  const today = dateStrInTz(now);
  const atTable = reservations.filter((r) => reservationTableIds(r).includes(table.id));
  const forTable = atTable.filter((r) => r.date == null || r.date === today);

  if (table.status === "occupied") {
    // Prefer the seated party whose window contains "now"; otherwise the one
    // that sits longest (covers slight clock drift / early seating). A party
    // seated the evening before is still there after midnight: its minutes
    // count from its own date (S2SS-01), so pass `stillSeated` along.
    const seated = atTable
      .filter((r) => SEATED.includes(r.status) && (r.date == null || r.date <= today))
      .map((r) => {
        const start = hhmmToMinutes(r.time);
        if (start == null) return null;
        const total = r.durationMinutes > 0 ? r.durationMinutes : DEFAULT_SLOT_MIN;
        // From when the party sat down where that is known, as "seit … Uhr".
        const elapsed = r.date ? minutesSince(seatedMoment(r), now) : nowMin - start;
        return { elapsed, total };
      })
      .filter((x): x is { elapsed: number; total: number } => x != null)
      .sort((a, b) => b.elapsed - a.elapsed);
    if (seated.length === 0) return null;
    const current = seated.find((s) => s.elapsed >= 0 && s.elapsed < s.total) ?? seated[0];
    const remaining = current.total - current.elapsed;
    return {
      kind: "occupied",
      remainingMinutes: remaining,
      totalMinutes: current.total,
      fractionRemaining: clamp01(remaining / current.total),
      urgent: remaining <= OCCUPIED_URGENT_MIN,
    };
  }

  if (table.status === "reserved") {
    const next = forTable
      .filter((r) => UPCOMING.includes(r.status))
      .map((r) => hhmmToMinutes(r.time))
      .filter((m): m is number => m != null && m - nowMin >= -5) // small grace for "just now"
      .sort((a, b) => a - b)[0];
    if (next == null) return null;
    const remaining = next - nowMin;
    if (remaining > RESERVED_SHOW_WITHIN_MIN) return null;
    return {
      kind: "reserved",
      remainingMinutes: remaining,
      totalMinutes: RESERVED_LEAD_WINDOW_MIN,
      fractionRemaining: clamp01(remaining / RESERVED_LEAD_WINDOW_MIN),
      urgent: remaining <= RESERVED_URGENT_MIN,
    };
  }

  return null;
}

/** True when a seated party has stayed past its planned time. */
export function isOvertime(timer: TableTimer | null | undefined): boolean {
  return !!timer && timer.kind === "occupied" && timer.remainingMinutes < 0;
}

/**
 * Compact label on the table, e.g. "25′". A seated party that has overstayed
 * shows the minutes over with a plus sign ("+35′"); a reservation that is
 * due shows "0′".
 */
export function timerBadgeText(timer: TableTimer): string {
  if (isOvertime(timer)) return `+${-timer.remainingMinutes}′`;
  return `${Math.max(0, timer.remainingMinutes)}′`;
}

/** Full-text tooltip for the timer. */
export function timerTitle(timer: TableTimer): string {
  const m = timer.remainingMinutes;
  if (timer.kind === "occupied") {
    if (m > 0) return `Noch ${m} Min besetzt`;
    return m === 0 ? "Zeitfenster läuft ab" : `Zeitfenster überzogen (${-m} Min)`;
  }
  return m > 0 ? `Nächste Reservierung in ${m} Min` : "Reservierung fällig";
}
