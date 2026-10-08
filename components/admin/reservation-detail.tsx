"use client";

import { Drawer } from "@/components/ui/drawer";
import { useAdminStore, type ModalState } from "@/lib/store";
import { StatusRibbon } from "@/components/ui/status-ribbon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ReservationStatus } from "@/lib/types";

/* ── Status action config ─────────────────────────────────────────── */
type ActionDef = {
  label: string;
  target: ReservationStatus;
  variant: "primary" | "secondary" | "destructive" | "tertiary";
};

const STATUS_ACTIONS: Record<ReservationStatus, ActionDef[]> = {
  pending: [
    { label: "Bestätigen",         target: "confirmed", variant: "primary" },
    { label: "Ablehnen",           target: "cancelled", variant: "destructive" },
  ],
  confirmed: [
    { label: "Gast erschienen",    target: "seated",    variant: "primary" },
    { label: "No-Show markieren",  target: "no_show",   variant: "destructive" },
    { label: "Stornieren",         target: "cancelled", variant: "secondary" },
  ],
  seated: [
    { label: "Abschließen",        target: "completed", variant: "primary" },
  ],
  completed: [],
  cancelled: [],
  no_show:   [],
};

const SOURCE_LABELS: Record<string, string> = {
  online: "Online",
  phone:  "Telefon",
  walkin: "Walk-in",
  google: "Google",
  api:    "API",
};

export function ReservationDetail() {
  const { modal, closeModal, reservations, updateReservationStatus } = useAdminStore();

  const open = modal.type === "reservation-detail";
  const reservationId = open
    ? (modal as Extract<ModalState, { type: "reservation-detail" }>).reservationId
    : null;
  const reservation = reservationId
    ? reservations.find((r) => r.id === reservationId) ?? null
    : null;

  const actions = reservation ? STATUS_ACTIONS[reservation.status] : [];

  return (
    <Drawer
      open={open}
      onClose={closeModal}
      title={
        reservation
          ? `${reservation.guest.firstName} ${reservation.guest.lastName}`
          : "Reservierung"
      }
      width="max-w-sm"
    >
      {reservation ? (
        <div className="space-y-6">
          {/* Status + source */}
          <div className="flex items-center gap-2 flex-wrap">
            <StatusRibbon status={reservation.status} />
            <Badge variant="muted">{SOURCE_LABELS[reservation.source]}</Badge>
          </div>

          {/* Detail rows */}
          <div className="space-y-0">
            {[
              { label: "Datum",    value: reservation.date },
              { label: "Zeit",     value: `${reservation.time} Uhr` },
              { label: "Personen", value: `${reservation.partySize} Person${reservation.partySize !== 1 ? "en" : ""}` },
              { label: "Tisch",    value: reservation.table?.name ?? "-" },
              { label: "Bereich",  value: reservation.table?.area ?? "-" },
              { label: "E-Mail",   value: reservation.guest.email },
              { label: "Telefon",  value: reservation.guest.phone },
              ...(reservation.occasion
                ? [{ label: "Anlass", value: reservation.occasion }]
                : []),
            ].map(({ label, value }) => (
              <div
                key={label}
                className="flex justify-between gap-4 py-3 border-b border-[var(--color-surface-container-low)] last:border-0"
              >
                <span className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] flex-shrink-0 pt-0.5">
                  {label}
                </span>
                <span className="text-sm text-[var(--color-on-surface)] font-medium text-right">
                  {value}
                </span>
              </div>
            ))}
          </div>

          {/* Custom fields */}
          {reservation.customFields && reservation.customFields.length > 0 && (
            <div className="space-y-0">
              {reservation.customFields.map(({ label, value }, index) => (
                <div
                  // Two fields may carry the same label; the position is the key.
                  key={index}
                  className="flex justify-between gap-4 py-3 border-b border-[var(--color-surface-container-low)] last:border-0"
                >
                  <span className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] flex-shrink-0 pt-0.5">
                    {label}
                  </span>
                  <span className="text-sm text-[var(--color-on-surface)] font-medium text-right">
                    {value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Notes */}
          {reservation.notes && (
            <div className="bg-[var(--color-surface-container-low)] rounded-lg p-4">
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                Notizen
              </p>
              <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
                {reservation.notes}
              </p>
            </div>
          )}

          {/* Actions */}
          {actions.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[var(--color-surface-container)]">
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                Status ändern
              </p>
              {actions.map(({ label, target, variant }) => (
                <Button
                  key={target}
                  variant={variant}
                  className="w-full"
                  onClick={() => {
                    updateReservationStatus(reservation.id, target);
                    closeModal();
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}

          {/* No-action note */}
          {actions.length === 0 && (
            <p className="text-xs text-[var(--color-outline)] text-center py-4">
              Keine weiteren Aktionen für diesen Status.
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Reservierung nicht gefunden.
        </p>
      )}
    </Drawer>
  );
}
