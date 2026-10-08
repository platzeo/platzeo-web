import { cn } from "@/lib/utils";
import type { ReservationStatus } from "@/lib/types";

const statusConfig: Record<
  ReservationStatus,
  { label: string; color: string; textColor: string; bg: string }
> = {
  pending:   { label: "Anfrage",     color: "var(--color-status-pending)",   textColor: "var(--color-status-pending)",   bg: "#fff8e1" },
  confirmed: { label: "Bestätigt",   color: "var(--color-status-confirmed)", textColor: "var(--color-status-confirmed)", bg: "#e8f5e9" },
  seated:    { label: "Am Tisch",    color: "var(--color-status-seated)",    textColor: "var(--color-status-seated)",    bg: "#e3f2fd" },
  completed: { label: "Abgeschl.",   color: "var(--color-status-completed)", textColor: "var(--color-status-completed)", bg: "var(--color-surface-container-low)" },
  cancelled: { label: "Storniert",   color: "var(--color-status-cancelled)", textColor: "var(--color-status-cancelled)", bg: "var(--color-surface-container-low)" },
  no_show:   { label: "No Show",     color: "var(--color-status-no-show)",   textColor: "var(--color-status-no-show)",   bg: "#fde8e8" },
};

interface StatusRibbonProps {
  status: ReservationStatus;
  /** Another word for the status, e.g. "Abgelehnt" for a declined request. */
  label?: string;
  className?: string;
}

/** Bespoke "Status Ribbon" - 4px left-side accent line per DESIGN.md */
export function StatusRibbon({ status, label, className }: StatusRibbonProps) {
  const cfg = statusConfig[status];
  return (
    <span
      className={cn("inline-flex items-center pl-2.5 pr-3 py-1 text-xs font-bold uppercase tracking-[0.05em] rounded-sm", className)}
      style={{
        borderLeft: `4px solid ${cfg.color}`,
        backgroundColor: cfg.bg,
        color: cfg.textColor,
      }}
    >
      {label ?? cfg.label}
    </span>
  );
}

/**
 * The status colour, for a row that carries the ribbon itself: a 4px accent
 * line on its left edge (DESIGN.md, "Status Ribbon") instead of a label.
 */
export function statusColor(status: ReservationStatus): string {
  return statusConfig[status].color;
}

/** Small dot badge for compact contexts */
export function StatusDot({ status }: { status: ReservationStatus }) {
  const cfg = statusConfig[status];
  return (
    <span
      className="inline-block w-2 h-2 rounded-full flex-shrink-0"
      style={{ backgroundColor: cfg.color }}
      title={cfg.label}
    />
  );
}
