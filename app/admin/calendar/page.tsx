"use client";

import { useState } from "react";
import { AdminHeader, QuickAddButton, QuickWalkInButton } from "@/components/admin/header";
import { WeekCalendar } from "@/components/admin/week-calendar";
import { DayCalendar } from "@/components/admin/day-calendar";
import { MonthCalendar } from "@/components/admin/month-calendar";
import { OccupancyCalendar } from "@/components/admin/occupancy-calendar";
import { cn } from "@/lib/utils";
import { todayAsLocalDate } from "@/lib/dates";

type CalendarView = "day" | "week" | "month" | "occupancy";

const VIEW_LABELS: Record<CalendarView, string> = {
  day: "Tag",
  week: "Woche",
  month: "Monat",
  occupancy: "Belegung",
};

export default function CalendarPage() {
  const [view, setView] = useState<CalendarView>("week");
  // The calendars calculate with local Date fields; start on the restaurant's day.
  const [date, setDate] = useState(() => todayAsLocalDate());

  function handleDayClick(d: Date) {
    setDate(d);
    setView("day");
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader
        title="Kalender"
        action={
          <div className="flex items-center gap-3">
            {/* View switcher */}
            <div className="flex items-center bg-[var(--color-surface-container)] rounded-lg p-0.5">
              {(["day", "week", "month", "occupancy"] as CalendarView[]).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={cn(
                    "px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-[0.04em] transition-colors",
                    view === v
                      ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                      : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
                  )}
                >
                  {VIEW_LABELS[v]}
                </button>
              ))}
            </div>
            <QuickWalkInButton />
            <QuickAddButton />
          </div>
        }
      />
      <main className="flex-1 px-4 sm:px-8 py-4 sm:py-6 overflow-hidden flex flex-col">
        {view === "day" && (
          <DayCalendar date={date} onDateChange={setDate} />
        )}
        {view === "week" && (
          <WeekCalendar date={date} onDateChange={setDate} />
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
      </main>
    </div>
  );
}
