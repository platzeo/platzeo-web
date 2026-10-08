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
import { Drawer } from "@/components/ui/drawer";
import { Badge } from "@/components/ui/badge";
import { useAdminStore } from "@/lib/store";
import type { Table, TableStatus, Reservation } from "@/lib/types";
import { cn } from "@/lib/utils";
import { timeStrInTz } from "@/lib/dates";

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
    tables,
    tags,
    updateTableStatus,
    openNewReservation,
    openNewWalkin,
  } = useAdminStore();

  const tagNameById = useMemo(
    () => new Map(tags.map((t) => [t.id, t.name] as const)),
    [tags],
  );

  const partition = useMemo(() => {
    if (!table) return { current: null as Reservation | null, next: null as Reservation | null };
    const now = currentHHMM();
    const forTable = reservations
      .filter((r) => r.tableId === table.id)
      .sort((a, b) => a.time.localeCompare(b.time));
    const current = forTable.find((r) => r.status === "seated") ?? null;
    const next = forTable.find(
      (r) => (r.status === "confirmed" || r.status === "pending") && r.time >= now,
    ) ?? null;
    return { current, next };
  }, [table, reservations]);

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
          {/* Status chip + area */}
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-[0.04em]"
              style={{
                backgroundColor: tint(table.status, 20),
                color: STATUS_COLOR_VARS[table.status],
                border: `1px solid ${STATUS_COLOR_VARS[table.status]}`,
              }}
            >
              <span
                className="w-2 h-2 rounded-full"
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
          {(partition.current || partition.next) && (
            <div className="flex flex-col gap-3">
              {partition.current && (
                <ReservationRow
                  label="Aktuell eingesetzt"
                  reservation={partition.current}
                  accent={STATUS_COLOR_VARS.occupied}
                />
              )}
              {partition.next && (
                <ReservationRow
                  label="Nächste Reservierung"
                  reservation={partition.next}
                  accent={STATUS_COLOR_VARS.reserved}
                />
              )}
            </div>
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
                  value={
                    <div className="flex flex-wrap gap-1">
                      {table.tags.map((id) => {
                        const name = tagNameById.get(id);
                        if (!name) return null;
                        return (
                          <Badge key={id} variant="muted">
                            {name}
                          </Badge>
                        );
                      })}
                    </div>
                  }
                />
              )}
              <DetailRow
                icon={<UtensilsCrossed className="w-3.5 h-3.5" />}
                label="Online buchbar"
                value={table.isOnlineBookable ? "Ja" : "Nein"}
              />
            </dl>
          </div>

          {/* Status actions */}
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
                    onClick={() => updateTableStatus(table.id, s)}
                    className={cn(
                      "flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors border",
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
          </div>

          {/* Quick actions */}
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
              Schnellaktionen
            </p>
            <div className="flex flex-col gap-2">
              <QuickAction
                icon={<UserCheck className="w-4 h-4" />}
                label="Walk-in einsitzen"
                onClick={() => {
                  onClose();
                  openNewWalkin();
                }}
              />
              <QuickAction
                icon={<UserPlus className="w-4 h-4" />}
                label="Reservierung anlegen"
                onClick={() => {
                  onClose();
                  openNewReservation();
                }}
              />
              {table.status !== "free" && (
                <QuickAction
                  icon={<CircleSlash className="w-4 h-4" />}
                  label="Tisch freigeben"
                  onClick={() => updateTableStatus(table.id, "free")}
                />
              )}
            </div>
          </div>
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

function ReservationRow({
  label,
  reservation,
  accent,
}: {
  label: string;
  reservation: Reservation;
  accent: string;
}) {
  const g = reservation.guest;
  const name =
    [g.firstName, g.lastName].filter(Boolean).join(" ") || g.email || "Gast";
  return (
    <div
      className="rounded-lg p-3 border"
      style={{
        backgroundColor: `color-mix(in oklab, ${accent} 8%, var(--color-surface-container-lowest))`,
        borderColor: `color-mix(in oklab, ${accent} 40%, transparent)`,
      }}
    >
      <p
        className="text-[10px] font-bold uppercase tracking-[0.06em] mb-1"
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
          {reservation.partySize} {reservation.partySize === 1 ? "Person" : "Personen"}
        </span>
      </div>
      {reservation.notes && (
        <p className="mt-1.5 text-xs text-[var(--color-on-surface-variant)] italic">
          „{reservation.notes}“
        </p>
      )}
    </div>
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
      className="flex items-center gap-2 w-full px-3 py-2 rounded-md text-sm text-[var(--color-on-surface)] bg-[var(--color-surface-container-low)] hover:bg-[var(--color-surface-container)] transition-colors"
    >
      {icon}
      {label}
    </button>
  );
}
