import { cn } from "@/lib/utils";
import type { ReservationStatus } from "@/lib/types";

const STATUS: Record<ReservationStatus, { label: string; color: string }> = {
  pending: { label: "Anfrage", color: "var(--color-status-pending)" },
  confirmed: { label: "Bestätigt", color: "var(--color-status-confirmed)" },
  seated: { label: "Am Tisch", color: "var(--color-status-seated)" },
  completed: { label: "Abgeschl.", color: "var(--color-status-completed)" },
  cancelled: { label: "Storniert", color: "var(--color-status-cancelled)" },
  no_show: { label: "No-Show", color: "var(--color-status-no-show)" },
};

/** The status of a reservation: a dot in its colour and the word, as on the guest's manage page. */
export function StatusLabel({
  status,
  label,
  className,
}: {
  status: ReservationStatus;
  /** Another word for the status, e.g. "Abgelehnt" for a declined request. */
  label?: string;
  className?: string;
}) {
  const { color, label: word } = STATUS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap text-[var(--color-on-surface)]",
        className,
      )}
    >
      <span aria-hidden className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
      {label ?? word}
    </span>
  );
}

/** Small dot badge for compact contexts */
export function StatusDot({ status }: { status: ReservationStatus }) {
  const { color, label } = STATUS[status];
  return (
    <span
      className="inline-block w-2 h-2 rounded-full flex-shrink-0"
      style={{ backgroundColor: color }}
      title={label}
    />
  );
}
