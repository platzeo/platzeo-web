"use client";

import { useMemo } from "react";
import {
  Armchair,
  Users,
  Clock,
  Tag,
  Link2,
  MapPin,
  UtensilsCrossed,
  UserCheck,
  UserPlus,
  CircleSlash,
} from "lucide-react";
import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { adminErrorMessage } from "@/lib/admin-errors";
import { ErrorLine } from "@/components/admin/error-line";
import type { Table, TableStatus, Reservation } from "@/lib/types";
import { cn } from "@/lib/utils";
import { minuteOfDayInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { reservationTableIds } from "@/lib/table-state";
import { guestName, personsLabel, tableNames } from "@/components/admin/reservation-format";

const STATUS_COLOR_VARS: Record<TableStatus, string> = {
  free: "var(--color-status-confirmed)",
  reserved: "var(--color-status-pending)",
  occupied: "var(--color-status-seated)",
  maintenance: "var(--color-error)",
};

const STATUS_LABELS: Record<TableStatus, string> = {
  free: "Frei",
  reserved: "Reserviert",
  occupied: "Besetzt",
  maintenance: "Gesperrt",
};

const STATUS_ORDER: TableStatus[] = ["free", "reserved", "occupied", "maintenance"];

function tint(status: TableStatus, pct = 18) {
  return `color-mix(in oklab, ${STATUS_COLOR_VARS[status]} ${pct}%, var(--color-surface-container-lowest))`;
}

/** The time on the restaurant's clock, not on the browser's. */
function currentHHMM() {
  return timeStrInTz(new Date());
}

interface Props {
  table: Table | null;
  onClose: () => void;
}

export function TableInfoPanel({ table, onClose }: Props) {
  const {
    reservations,
    reservationsError,
    reservationsLoaded,
    refetchReservations,
    tables,
    tags,
    updateTableStatus,
    openNewReservation,
    openNewWalkin,
    openReservationDetail,
    showNotice,
  } = useAdminStore();
  const { can } = useAccess();
  const canSetStatus = can("tables.set_status");
  const canCreate = can("reservations.create");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Without the day's reservations this panel cannot know who sits here.
  const unknown = reservationsError !== null;
  const [retrying, setRetrying] = useState(false);
  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await refetchReservations();
    } finally {
      setRetrying(false);
    }
  }

  const tagNameById = useMemo(
    () => new Map(tags.map((t) => [t.id, t.name] as const)),
    [tags],
  );

  // Everybody who sits at this table (alone or as part of a combination)
  // and the next party due. The store holds the selected day; the tables
  // page keeps that on today.
  const partition = useMemo(() => {
    if (!table) return { seated: [] as Reservation[], next: null as Reservation | null };
    const now = currentHHMM();
    const forTable = reservations
      .filter((r) => reservationTableIds(r).includes(table.id))
      .sort((a, b) => a.time.localeCompare(b.time));
    const seated = forTable.filter((r) => r.status === "seated");
    const next = forTable.find(
      (r) => (r.status === "confirmed" || r.status === "pending") && r.time >= now,
    ) ?? null;
    return { seated, next };
  }, [table, reservations]);

  async function setStatus(status: TableStatus) {
    if (!table || busy) return;
    const leaving = status === "free" ? partition.seated : [];
    // The day's reservations are not loaded: nobody here knows whether a
    // party sat at the table. The server closes its visit all the same, so
    // the notice has to say what may have happened (finding S2CA-2).
    const blind = status === "free" && unknown && table.status !== "free";
    setBusy(true);
    setError(null);
    try {
      await updateTableStatus(table.id, status);
      if (leaving.length > 0) {
        showNotice({
          text:
            leaving.length === 1
              ? `Tisch ${table.name} ist frei. Der Besuch von ${guestName(leaving[0])} wurde abgeschlossen.`
              : `Tisch ${table.name} ist frei. ${leaving.length} Besuche wurden abgeschlossen.`,
        });
      } else if (blind) {
        showNotice({
          text: `Tisch ${table.name} ist frei. Saß dort noch jemand, wurde der Besuch damit abgeschlossen.`,
        });
      }
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const combinablePartners = useMemo(() => {
    if (!table) return [] as string[];
    return table.combinableWith
      .map((id) => tables.find((t) => t.id === id)?.name)
      .filter((n): n is string => Boolean(n));
  }, [table, tables]);

  const open = table !== null;

  return (
    <Drawer open={open} onClose={onClose} title={table?.name ?? ""} width="max-w-md">
      {table && (
        <div className="flex flex-col gap-5">
          {/* Status + area */}
          <div className="flex items-center gap-3 flex-wrap">
            <span
              className="inline-flex items-center gap-2 text-sm font-semibold"
              style={{ color: STATUS_COLOR_VARS[table.status] }}
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: STATUS_COLOR_VARS[table.status] }}
              />
              {STATUS_LABELS[table.status]}
            </span>
            {table.area && (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--color-on-surface-variant)]">
                <MapPin className="w-3 h-3" />
                {table.area}
              </span>
            )}
          </div>

          {/* Current / next reservation */}
          {(partition.seated.length > 0 || partition.next) && (
            <div className="flex flex-col gap-3">
              {partition.seated.map((r) => (
                <ReservationRow
                  key={r.id}
                  label="Sitzt gerade am Tisch"
                  reservation={r}
                  tables={tables}
                  accent={STATUS_COLOR_VARS.occupied}
                  onOpen={() => {
                    onClose();
                    openReservationDetail(r.id);
                  }}
                />
              ))}
              {partition.next && (
                <ReservationRow
                  label="Nächste Reservierung"
                  reservation={partition.next}
                  tables={tables}
                  accent={STATUS_COLOR_VARS.reserved}
                  onOpen={() => {
                    const id = partition.next!.id;
                    onClose();
                    openReservationDetail(id);
                  }}
                />
              )}
            </div>
          )}
          {unknown ? (
            <div role="alert" data-testid="table-panel-reservations-error" className="flex flex-col items-start gap-2">
              <p className="text-sm text-[var(--color-on-surface)]">
                <span className="font-semibold text-[var(--color-error)]">
                  Die Reservierungen von heute sind nicht geladen.
                </span>{" "}
                Ob an diesem Tisch Gäste sitzen und was als Nächstes reserviert ist, ist deshalb nicht zu sehen.
              </p>
              <button
                type="button"
                disabled={retrying}
                onClick={() => void retry()}
                className="min-h-11 px-4 rounded-md text-sm font-medium bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)] transition-colors disabled:opacity-60"
              >
                Erneut versuchen
              </button>
            </div>
          ) : (
            reservationsLoaded &&
            table.status === "occupied" &&
            partition.seated.length === 0 && (
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Von Hand als besetzt markiert, ohne Reservierung.
              </p>
            )
          )}

          {/* Details */}
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
              Details
            </p>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
              <DetailRow
                icon={<Users className="w-3.5 h-3.5" />}
                label="Kapazität"
                value={`${table.minCapacity}–${table.maxCapacity} Personen`}
              />
              <DetailRow
                icon={<Armchair className="w-3.5 h-3.5" />}
                label="Form / Größe"
                value={`${table.shape === "round" ? "Rund" : "Rechteckig"} · ${table.size.toUpperCase()}`}
              />
              {combinablePartners.length > 0 && (
                <DetailRow
                  icon={<Link2 className="w-3.5 h-3.5" />}
                  label="Kombinierbar"
                  value={combinablePartners.join(", ")}
                />
              )}
              {table.tags.length > 0 && (
                <DetailRow
                  icon={<Tag className="w-3.5 h-3.5" />}
                  label="Tags"
                  value={table.tags
                    .map((id) => tagNameById.get(id))
                    .filter(Boolean)
                    .join(", ")}
                />
              )}
              <DetailRow
                icon={<UtensilsCrossed className="w-3.5 h-3.5" />}
                label="Online buchbar"
                value={table.isOnlineBookable ? "Ja" : "Nein"}
              />
            </dl>
          </div>

          <ErrorLine>{error}</ErrorLine>

          {/* Status actions */}
          {canSetStatus && (
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
              Status ändern
            </p>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_ORDER.map((s) => {
                const isCurrent = table.status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={busy}
                    aria-pressed={isCurrent}
                    onClick={() => setStatus(s)}
                    className={cn(
                      "flex items-center gap-2 px-3 min-h-11 rounded-md text-sm transition-colors border disabled:opacity-60",
                      isCurrent
                        ? "font-semibold"
                        : "hover:bg-[var(--color-surface-container)]",
                    )}
                    style={{
                      backgroundColor: isCurrent ? tint(s, 22) : "transparent",
                      borderColor: isCurrent
                        ? STATUS_COLOR_VARS[s]
                        : "var(--color-outline-variant)",
                      color: isCurrent
                        ? STATUS_COLOR_VARS[s]
                        : "var(--color-on-surface)",
                    }}
                  >
                    <span
                      className="w-2 h-2 rounded-full flex-shrink-0"
                      style={{ backgroundColor: STATUS_COLOR_VARS[s] }}
                    />
                    {STATUS_LABELS[s]}
                  </button>
                );
              })}
            </div>
            {partition.seated.length > 0 && (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                „Frei“ schließt den Besuch ab, der gerade am Tisch sitzt.
              </p>
            )}
            {unknown && table.status !== "free" && (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                „Frei“ schließt auch einen Besuch ab, der hier gerade sitzt. Bitte sehen Sie erst am Tisch nach.
              </p>
            )}
          </div>
          )}

          {/* Quick actions */}
          {(canCreate || (canSetStatus && table.status !== "free" && !unknown)) && (
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
              Schnellaktionen
            </p>
            <div className="flex flex-col gap-2">
              {/* Only at a free table: the server refuses a walk-in where a
                  party sits or the table is marked by hand. */}
              {canCreate && table.status === "free" && (
                <QuickAction
                  icon={<UserCheck className="w-4 h-4" />}
                  label={`Walk-in an ${table.name} platzieren`}
                  onClick={() => {
                    onClose();
                    openNewWalkin({ tableId: table.id });
                  }}
                />
              )}
              {canCreate && (
                <QuickAction
                  icon={<UserPlus className="w-4 h-4" />}
                  label={`Reservierung für ${table.name} anlegen`}
                  onClick={() => {
                    onClose();
                    openNewReservation({ tableId: table.id });
                  }}
                />
              )}
              {/* Not offered while nobody can say whether guests sit here;
                  "Frei" under "Status ändern" stays, with its warning. */}
              {canSetStatus && table.status !== "free" && !unknown && (
                <QuickAction
                  icon={<CircleSlash className="w-4 h-4" />}
                  label={partition.seated.length > 0 ? "Tisch freigeben und Besuch abschließen" : "Tisch freigeben"}
                  onClick={() => setStatus("free")}
                />
              )}
            </div>
          </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

function DetailRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <>
      <dt className="flex items-center gap-1.5 text-xs text-[var(--color-on-surface-variant)]">
        {icon}
        {label}
      </dt>
      <dd className="text-sm text-[var(--color-on-surface)]">{value}</dd>
    </>
  );
}

/** Minutes a seated party of today has stayed beyond its planned time. */
function overtime(reservation: Reservation): number {
  if (reservation.status !== "seated" || reservation.date !== todayStr()) return 0;
  const [h, m] = reservation.time.split(":").map(Number);
  return Math.max(0, minuteOfDayInTz(new Date()) - (h * 60 + m + (reservation.durationMinutes || 90)));
}

function ReservationRow({
  label,
  reservation,
  tables,
  accent,
  onOpen,
}: {
  label: string;
  reservation: Reservation;
  tables: Table[];
  accent: string;
  onOpen: () => void;
}) {
  const name = guestName(reservation);
  const over = overtime(reservation);
  const combined = reservation.combinedTableIds.length > 1 ? tableNames(reservation, tables) : "";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="rounded-lg p-3 border text-left w-full"
      style={{
        backgroundColor: `color-mix(in oklab, ${accent} 8%, var(--color-surface-container-lowest))`,
        borderColor: `color-mix(in oklab, ${accent} 40%, transparent)`,
      }}
    >
      <p
        className="text-xs font-semibold mb-1"
        style={{ color: accent }}
      >
        {label}
      </p>
      <p className="font-display text-base font-semibold text-[var(--color-on-surface)] leading-tight">
        {name}
      </p>
      <div className="flex items-center gap-3 mt-1 text-xs text-[var(--color-on-surface-variant)]">
        <span className="inline-flex items-center gap-1">
          <Clock className="w-3 h-3" />
          {reservation.time}
        </span>
        <span className="inline-flex items-center gap-1">
          <Users className="w-3 h-3" />
          {personsLabel(reservation.partySize)}
        </span>
        {combined && <span>{combined}</span>}
      </div>
      {over > 0 && (
        <p className="mt-1.5 text-xs font-semibold text-[var(--color-error)]">
          {over} Min. über der geplanten Zeit
        </p>
      )}
      {reservation.notes && (
        <p className="mt-1.5 text-xs text-[var(--color-on-surface-variant)] italic">
          „{reservation.notes}“
        </p>
      )}
    </button>
  );
}

function QuickAction({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      type="button"
      className="flex items-center gap-2 w-full px-3 min-h-11 rounded-md text-sm text-left text-[var(--color-on-surface)] bg-[var(--color-surface-container-low)] hover:bg-[var(--color-surface-container)] transition-colors"
    >
      {icon}
      {label}
    </button>
  );
}
