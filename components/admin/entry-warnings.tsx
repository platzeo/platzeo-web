"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { addDaysStr, todayStr } from "@/lib/dates";
import { entryWarnings, type EntryClosure, type OnlineLimits, type ShiftTimes } from "@/lib/staff-entry-warnings";

/**
 * What staff are told about the date, time and party size they are entering
 * or moving a reservation to (lib/staff-entry-warnings.ts). Loads the opening
 * hours while `active`. Without the permission to read them it says nothing
 * about them.
 */
export function useEntryWarnings({
  active,
  date,
  time,
  partySize,
  startLimit,
}: {
  active: boolean;
  date: string;
  time: string;
  partySize: number;
  /** From /api/admin/tables/availability for this date and time. */
  startLimit: OnlineLimits["startLimit"];
}): string[] {
  const { restaurant } = useAdminStore();
  const { can } = useAccess();
  const canReadHours = can("settings.read");
  const today = todayStr();
  const [shifts, setShifts] = useState<ShiftTimes[] | null>(null);
  const [closures, setClosures] = useState<EntryClosure[]>([]);

  useEffect(() => {
    if (!active || !canReadHours) return;
    let cancelled = false;
    api.admin
      .getShifts()
      .then((rows) => {
        if (!cancelled) setShifts(rows);
      })
      .catch(() => {
        if (!cancelled) setShifts(null);
      });
    // Special days (public holiday, company holiday) from the same settings,
    // from yesterday on: its hours may run past midnight.
    fetch(`/api/admin/shifts/closures?from=${addDaysStr(today, -1)}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (!cancelled) setClosures(Array.isArray(rows) ? (rows as EntryClosure[]) : []);
      })
      .catch(() => {
        if (!cancelled) setClosures([]);
      });
    return () => {
      cancelled = true;
    };
  }, [active, canReadHours, today]);

  return useMemo(
    () =>
      active
        ? entryWarnings({
            date,
            time,
            shifts,
            closures,
            limits: {
              partySize,
              minPartySize: restaurant?.minPartySize,
              sameDayCutoff: restaurant?.sameDayCutoff,
              startLimit,
            },
          })
        : [],
    [active, date, time, partySize, shifts, closures, restaurant, startLimit],
  );
}

/** The warnings in the form, with what staff can do all the same. */
export function EntryWarnings({ warnings, action }: { warnings: readonly string[]; action: string }) {
  if (warnings.length === 0) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2 text-sm text-[var(--color-warning,#7a5d00)] bg-[var(--color-warning-container,#fff3cd)] rounded-md px-3 py-2"
    >
      <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <div>
        {warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        <p className="text-xs mt-0.5">{action}</p>
      </div>
    </div>
  );
}
