"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Clock, UserCheck, XCircle, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { statusColor } from "@/components/ui/status-ribbon";
import { useAdminStore, mapApiReservation } from "@/lib/store";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { todayStr } from "@/lib/dates";
import type { Reservation } from "@/lib/types";
import { germanDayMonth, guestName } from "@/components/admin/reservation-format";

interface NotificationPanelProps {
  open: boolean;
  onClose: () => void;
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "gerade eben";
  if (mins < 60) return `vor ${mins} Min.`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  return `vor ${days} Tag${days > 1 ? "en" : ""}`;
}

const statusIcon: Record<string, typeof CalendarDays> = {
  pending: Clock,
  confirmed: CalendarDays,
  seated: UserCheck,
  cancelled: XCircle,
  no_show: AlertTriangle,
  completed: UserCheck,
};

const statusMessage: Record<string, (r: Reservation) => string> = {
  pending: (r) => r.waitingFor === "payment" ? `${guestName(r)} bezahlt gerade: ${germanDayMonth(r.date)}, ${r.time} Uhr` : `${guestName(r)} möchte am ${germanDayMonth(r.date)} um ${r.time} Uhr reservieren (${r.partySize} Pers.)`,
  confirmed: (r) => `Reservierung von ${guestName(r)} bestätigt: ${germanDayMonth(r.date)}, ${r.time} Uhr`,
  seated: (r) => `${guestName(r)} ist eingetroffen`,
  cancelled: (r) =>
    r.declined ? `Anfrage von ${guestName(r)} abgelehnt` : `Reservierung von ${guestName(r)} storniert`,
  no_show: (r) => `${guestName(r)} ist nicht erschienen`,
  completed: (r) => `Besuch von ${guestName(r)} abgeschlossen`,
};

const changeMessage = (r: Reservation, wish: NonNullable<Reservation["changeRequest"]>) =>
  `${guestName(r)} möchte ändern auf ${germanDayMonth(wish.date)}, ${wish.time} Uhr (${wish.partySize} Pers.)`;

/** A request is as old as its creation; everything else as its last change. */
function activityTime(r: Reservation): string {
  return r.status === "pending" ? r.createdAt : r.updatedAt || r.createdAt;
}

export function NotificationPanel({ open, onClose }: NotificationPanelProps) {
  const {
    reservations,
    reservationsError,
    reservationsLoaded,
    selectedDate,
    openRequests,
    openRequestsError,
    refetchOpenRequests,
    openReservationDetail,
  } = useAdminStore();

  // "Letzte Aktivität heute" is about today. The store holds the day the
  // reservation list is looking at; when that is another day, the panel
  // asks for today itself instead of calling tomorrow's bookings today's.
  const today = todayStr();
  const storeIsToday = selectedDate === today;
  const [own, setOwn] = useState<{ day: string; rows: Reservation[] | null; error: string | null }>({
    day: "",
    rows: null,
    error: null,
  });
  useEffect(() => {
    if (!open || storeIsToday) return;
    let cancelled = false;
    api.admin
      .getReservations(today)
      .then((rows) => {
        if (!cancelled) setOwn({ day: today, rows: (rows || []).map((r) => mapApiReservation(r)), error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setOwn({
            day: today,
            rows: null,
            error: adminErrorMessage(err, "Die Reservierungen von heute konnten nicht geladen werden."),
          });
        }
      });
    return () => {
      cancelled = true;
    };
    // `reservations`: look again when something changed while the panel is open.
  }, [open, storeIsToday, today, reservations]);
  const ownAnswer = own.day === today ? own : null;
  const todays = storeIsToday ? reservations : ownAnswer?.rows ?? [];
  const todaysError = storeIsToday ? reservationsError : ownAnswer?.error ?? null;
  const todaysLoaded = storeIsToday ? reservationsLoaded : !!ownAnswer?.rows;

  // Every open request from today on, the earliest visit first: the same
  // list the bell counts.
  const pending = openRequests ?? [];
  const pendingFailed = openRequests === null && openRequestsError !== null;
  const recent = [...todays]
    .sort((a, b) => new Date(activityTime(b)).getTime() - new Date(activityTime(a)).getTime())
    .slice(0, 15);

  const handleClick = (id: string) => {
    onClose();
    setTimeout(() => openReservationDetail(id), 200);
  };

  return (
    <Drawer open={open} onClose={onClose} title="Benachrichtigungen" width="max-w-md">
      {/* Pending requests */}
      {pendingFailed && (
        <div className="mb-6">
          <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-3">Offene Anfragen</h3>
          <p className="text-sm text-[var(--color-on-surface)]">{openRequestsError}</p>
          <Button variant="secondary" className="h-11 mt-3" onClick={() => void refetchOpenRequests()}>
            Erneut versuchen
          </Button>
        </div>
      )}
      {pending.length > 0 && (
        <div className="mb-6">
          <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-3">
            Offene Anfragen ({pending.length})
          </h3>
          <div className="space-y-2">
            {pending.map((r) => {
              const Icon = statusIcon[r.status] || CalendarDays;
              return (
                <button
                  key={r.id}
                  onClick={() => handleClick(r.id)}
                  className="w-full flex items-start gap-3 p-3 rounded-lg bg-[var(--color-tertiary-container)]/30 hover:bg-[var(--color-tertiary-container)]/50 transition-colors text-left cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-full bg-[var(--color-status-pending)]/15 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <Icon className="w-4 h-4 text-[var(--color-status-pending)]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-[var(--color-on-surface)]">
                      {r.changeRequest ? changeMessage(r, r.changeRequest) : statusMessage[r.status]?.(r) ?? "Neue Reservierung"}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      {timeAgo(r.createdAt)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent activity */}
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-3">
          Letzte Aktivität heute
        </h3>
        {todaysError ? (
          // A list that did not arrive is not a day without activity. (No
          // alert role: the panel is in the page while it is closed, and the
          // screen behind it announces the failure already.)
          <p className="text-sm text-[var(--color-on-surface)] py-8 text-center">
            {todaysError}
          </p>
        ) : !todaysLoaded ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] py-8 text-center">
            Wird geladen…
          </p>
        ) : recent.length === 0 ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] py-8 text-center">
            Keine Aktivität
          </p>
        ) : (
          <div className="space-y-1">
            {recent.map((r) => {
              const Icon = statusIcon[r.status] || CalendarDays;
              return (
                // The status is in the sentence; its colour is the line on
                // the left edge of the row (the status ribbon of DESIGN.md).
                <button
                  key={r.id}
                  type="button"
                  onClick={() => handleClick(r.id)}
                  className="w-full flex items-start gap-3 p-3 rounded-r-lg hover:bg-[var(--color-surface-container-low)] transition-colors text-left cursor-pointer"
                  style={{ borderLeft: `4px solid ${statusColor(r.status)}` }}
                >
                  <div className="w-7 h-7 rounded-full bg-[var(--color-surface-container)] flex items-center justify-center flex-shrink-0 mt-0.5">
                    <Icon className="w-3.5 h-3.5 text-[var(--color-on-surface-variant)]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-[var(--color-on-surface)] line-clamp-2">
                      {statusMessage[r.status]?.(r) ?? "Reservierung"}
                    </p>
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      {timeAgo(activityTime(r))}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Drawer>
  );
}
