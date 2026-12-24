"use client";

import { useEffect, useState } from "react";
import { AdminHeader, QuickAddButton, QuickWalkInButton } from "@/components/admin/header";
import { WeekCalendar } from "@/components/admin/week-calendar";
import { DayCalendar } from "@/components/admin/day-calendar";
import { MonthCalendar } from "@/components/admin/month-calendar";
import { OccupancyCalendar } from "@/components/admin/occupancy-calendar";
import { ClosuresLoadHint, ClosuresProvider, Segmented } from "@/components/admin/calendar-parts";
import { PrintDay } from "@/components/admin/print-day";
import { useAccess } from "@/components/access-provider";
import { todayAsLocalDate } from "@/lib/dates";
import { useAdminStore } from "@/lib/store";
import { localDateStr } from "@/lib/utils";

type CalendarView = "day" | "week" | "month" | "occupancy";

const VIEWS: { value: CalendarView; label: string }[] = [
  { value: "day", label: "Tag" },
  { value: "week", label: "Woche" },
  { value: "month", label: "Monat" },
  { value: "occupancy", label: "Belegung" },
];

export default function CalendarPage() {
  const { can } = useAccess();
  // Without `reservations.read_all` (service, viewer) the server hands out the
  // day plan only: today's reservations. Those roles start on the day, where
  // everything they may see is, and are told why the other days are empty.
  const dayPlanOnly = !can("reservations.read_all");
  const [view, setView] = useState<CalendarView>(dayPlanOnly ? "day" : "week");
  // The calendars calculate with local Date fields; start on the restaurant's day.
  const [date, setDate] = useState(() => todayAsLocalDate());

  // "Neue Reservierung" starts on the day the day view shows, as it does on
  // the reservation list (V2A-403). The other views show many days.
  const { setViewedDate } = useAdminStore();
  const viewedDay = view === "day" ? localDateStr(date) : null;
  useEffect(() => {
    setViewedDate(viewedDay);
    return () => setViewedDate(null);
  }, [viewedDay, setViewedDate]);

  function handleDayClick(d: Date) {
    setDate(d);
    setView("day");
  }

  return (
    <ClosuresProvider>
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Kalender"
        action={
          can("reservations.create") ? (
            <div className="flex items-center gap-2">
              <QuickWalkInButton />
              <QuickAddButton />
            </div>
          ) : undefined
        }
      />
      <main className="flex-1 min-h-0 min-w-0 px-4 sm:px-8 py-3 sm:py-5 overflow-hidden flex flex-col">
        {/* The view switch has a row of its own below the header: in the
            header it pushed the actions and the bell out of a phone screen. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 flex-shrink-0">
          <Segmented
            kind="tabs"
            stretch
            label="Ansicht des Kalenders"
            options={VIEWS}
            value={view}
            onChange={setView}
            className="w-full sm:w-auto"
          />
          {dayPlanOnly && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Sie sehen den Tagesplan: nur die Reservierungen von heute.
            </p>
          )}
          <ClosuresLoadHint />
          {viewedDay && <PrintDay date={viewedDay} className="max-sm:hidden sm:ml-auto" />}
        </div>
        <div role="tabpanel" aria-label={VIEWS.find((v) => v.value === view)?.label} className="flex-1 min-h-0 flex flex-col">
          {view === "day" && (
            <DayCalendar date={date} onDateChange={setDate} />
          )}
          {view === "week" && (
            <WeekCalendar date={date} onDateChange={setDate} onDayClick={handleDayClick} />
          )}
          {view === "month" && (
            <MonthCalendar
              date={date}
              onDateChange={setDate}
              onDayClick={handleDayClick}
            />
          )}
          {view === "occupancy" && (
            <OccupancyCalendar date={date} onDateChange={setDate} />
          )}
        </div>
      </main>
    </div>
    </ClosuresProvider>
  );
}
