"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import { useAccess } from "@/components/access-provider";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { DEFAULT_TIMEZONE, addDaysStr, todayStr } from "@/lib/dates";
import { floorDay, inFloorDay } from "@/lib/resource-day";
import type { Resource, TableStatus } from "@/lib/types";

interface BookingToday {
  id: string;
  startsAt: string;
  endsAt: string;
  partySize: number;
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
  guest: { firstName: string; lastName: string } | null;
}

const FLOOR_STATUS: Record<TableStatus, { label: string; color: string }> = {
  free: { label: "Frei", color: "var(--color-status-confirmed)" },
  reserved: { label: "Heute gebucht", color: "var(--color-status-pending)" },
  occupied: { label: "Gerade belegt", color: "var(--color-status-seated)" },
  maintenance: { label: "Inaktiv", color: "var(--color-error)" },
};

const STATUS_LABEL: Record<BookingToday["status"], string> = {
  pending: "Offen",
  confirmed: "Bestätigt",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "Nicht erschienen",
};

// The restaurant's clock, whatever zone the browser is in.
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("de-DE", { timeZone: DEFAULT_TIMEZONE, hour: "2-digit", minute: "2-digit" });

/**
 * What the floor plan shows for an activity that was tapped: who has booked
 * it today and when, with the way to the full list.
 */
export function ResourceInfoPanel({ resource, onClose }: { resource: Resource | null; onClose: () => void }) {
  const { can } = useAccess();
  const canRead = can("resources.bookings.read");
  // What was loaded, and for which activity: an answer for another one is "still loading".
  const [loaded, setLoaded] = useState<{ resourceId: string; bookings?: BookingToday[]; midnight?: number; error?: string } | null>(null);
  const resourceId = resource?.id ?? null;

  useEffect(() => {
    if (!resourceId || !canRead) return;
    let cancelled = false;
    // Today for the room runs past midnight (a start at 00:30 belongs to
    // this evening), and a booking from last night may still be running.
    const today = todayStr();
    const day = floorDay();
    api.admin
      .listResourceBookings({ resourceId, from: addDaysStr(today, -1), to: addDaysStr(today, 1), order: "asc", limit: 200 })
      .then((res) => {
        if (cancelled) return;
        setLoaded({
          resourceId,
          midnight: day.midnight.getTime(),
          bookings: res.bookings.filter((b) => inFloorDay(b, day)),
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setLoaded({ resourceId, error: adminErrorMessage(err, "Die Buchungen konnten nicht geladen werden.") });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [resourceId, canRead]);

  const current = loaded && loaded.resourceId === resourceId ? loaded : null;
  const bookings = current?.bookings ?? null;
  const error = current?.error ?? null;

  const status = resource ? FLOOR_STATUS[resource.floorStatus] : null;
  const shown = (bookings ?? []).filter((b) => b.status !== "cancelled");

  return (
    <Drawer open={resource !== null} onClose={onClose} title={resource?.name ?? ""} width="max-w-md">
      {resource && status && (
        <div className="flex flex-col gap-5">
          <p className="inline-flex items-center gap-2 text-sm font-semibold" style={{ color: status.color }}>
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: status.color }} />
            {status.label}
            <span className="font-normal text-[var(--color-on-surface-variant)]">
              · {resource.quantity > 1 ? `${resource.quantity}× · ` : ""}höchstens {resource.maxPartySize} Personen
            </span>
          </p>

          {!canRead ? (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Die Buchungen dieser Aktivität dürfen Sie mit Ihrer Rolle nicht einsehen.
            </p>
          ) : (
            <div>
              <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] mb-2">Buchungen heute</h3>
              {error ? (
                <p role="alert" className="text-sm text-[var(--color-error)]">
                  {error}
                </p>
              ) : bookings === null ? (
                <p className="text-sm text-[var(--color-on-surface-variant)] flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Lade …
                </p>
              ) : shown.length === 0 ? (
                <p className="text-sm text-[var(--color-on-surface-variant)]">Heute ist nichts gebucht.</p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {shown.map((b) => (
                    <li key={b.id} className="text-sm [overflow-wrap:anywhere]">
                      <p className="font-medium text-[var(--color-on-surface)]">
                        {current?.midnight != null && new Date(b.startsAt).getTime() >= current.midnight
                          ? "Nach Mitternacht, "
                          : ""}
                        {clock(b.startsAt)}–{clock(b.endsAt)} Uhr ·{" "}
                        {b.guest ? `${b.guest.firstName} ${b.guest.lastName}`.trim() : "Gast"}
                      </p>
                      <p className="text-xs text-[var(--color-on-surface-variant)]">
                        {b.partySize} {b.partySize === 1 ? "Person" : "Personen"} · {STATUS_LABEL[b.status]}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href={`/admin/resources?tab=bookings&resourceId=${resource.id}`}
                className="inline-flex items-center min-h-11 mt-2 text-sm font-medium text-[var(--color-primary)] hover:underline"
              >
                Alle Buchungen dieser Aktivität
              </Link>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
