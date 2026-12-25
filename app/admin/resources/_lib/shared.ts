import {
  CircleDot,
  Dices,
  DoorOpen,
  Gamepad2,
  Music,
  Target,
  Trophy,
  Volleyball,
  type LucideIcon,
} from "lucide-react";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import type { PaymentMode } from "@/lib/payments/guarantee";
import type { PaymentBrief } from "@/lib/payments/words";
import type { ResourcePriceMode } from "@/lib/resource-pricing";

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface ResourceRow {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  quantity: number;
  maxPartySize: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  slotIntervalMinutes: number;
  minAdvanceHours: number;
  maxAdvanceDays: number;
  bufferMinutes: number;
  priceMode: ResourcePriceMode;
  priceCents: number;
  taxRate: number;
  cancellationHours: number;
  paymentMode: PaymentMode;
  payWithinHours: number;
  confirmationMode: "instant" | "request";
  isOnlineBookable: boolean;
  isActive: boolean;
  useRestaurantHours: boolean;
  sortOrder: number;
  /** Open and confirmed bookings that are not over yet. */
  comingBookings?: number;
}

/** A row of the hours editor: both times as a clock shows them ("17:00", "01:00"). */
export interface HoursRow {
  /**
   * "Rund um die Uhr": the same time twice means 24 hours. Without it the
   * same time twice is a window without length and is refused.
   */
  allDay?: boolean;
  dayOfWeek: number;
  startTime: string;
  endClock: string;
}

export type BookingStatus = "pending" | "confirmed" | "cancelled" | "completed" | "no_show";

export interface BookingRow {
  id: string;
  startsAt: string;
  endsAt: string;
  partySize: number;
  status: BookingStatus;
  /** "payment": the guest is paying, or got the link after a yes. */
  waitingFor: "payment" | null;
  payment?: PaymentBrief | null;
  priceCents: number;
  notes: string | null;
  resource: { id: string; name: string; maxPartySize: number; isActive: boolean } | null;
  /** E-mail address and phone number only for roles that may read guest data. */
  guest: { id: string; firstName: string; lastName: string; email?: string; phone?: string } | null;
  /** Whether a mail can reach the guest; known also without the address itself. */
  guestHasEmail?: boolean;
}

export const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "Offen",
  confirmed: "Bestätigt",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "Nicht erschienen",
};

export const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as BookingStatus[]).map((value) => ({
  value,
  label: STATUS_LABEL[value],
}));

/** The dot in front of a status written as text. */
export const STATUS_DOT: Record<BookingStatus, string> = {
  pending: "var(--color-status-pending)",
  confirmed: "var(--color-status-confirmed)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

export const DAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

/** The symbols a category can have, by the name they are stored under. */
export const CATEGORY_ICONS: { value: string; label: string; Icon: LucideIcon }[] = [
  { value: "Gamepad2", label: "Spiel", Icon: Gamepad2 },
  { value: "CircleDot", label: "Billard", Icon: CircleDot },
  { value: "Target", label: "Dart", Icon: Target },
  { value: "Trophy", label: "Kegeln und Bowling", Icon: Trophy },
  { value: "Volleyball", label: "Ballsport", Icon: Volleyball },
  { value: "Dices", label: "Brettspiele", Icon: Dices },
  { value: "Music", label: "Musik und Karaoke", Icon: Music },
  { value: "DoorOpen", label: "Raum", Icon: DoorOpen },
];

export function categoryIcon(name: string | null | undefined): LucideIcon {
  return CATEGORY_ICONS.find((i) => i.value === name)?.Icon ?? Gamepad2;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 80)
    .replace(/-+$/, "");
}

// Booking times are shown on the restaurant's clock, whatever zone the browser is in.
const DAY: Intl.DateTimeFormatOptions = {
  timeZone: DEFAULT_TIMEZONE,
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
};
const TIME: Intl.DateTimeFormatOptions = { timeZone: DEFAULT_TIMEZONE, hour: "2-digit", minute: "2-digit" };

/** "Do., 08.10.2026, 20:00–22:00 Uhr" */
export function formatBookingTime(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  return `${start.toLocaleDateString("de-DE", DAY)}, ${start.toLocaleTimeString("de-DE", TIME)}–${end.toLocaleTimeString("de-DE", TIME)} Uhr`;
}

export function guestName(guest: BookingRow["guest"]): string {
  return guest ? `${guest.firstName} ${guest.lastName}`.trim() || "Gast" : "Gast";
}

/** Open or confirmed, and not over yet: the guest still expects it to happen. */
export function isComing(booking: Pick<BookingRow, "status" | "endsAt">): boolean {
  return (
    (booking.status === "pending" || booking.status === "confirmed") &&
    new Date(booking.endsAt).getTime() > Date.now()
  );
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// A finger needs about 44 px, a mouse does not.
export const ICON_BUTTON = "w-11 h-11 px-0 pointer-fine:w-9 pointer-fine:h-8";
export const TOUCH = "pointer-coarse:h-11";
export const CHECK_ROW =
  "flex items-start gap-2 text-sm cursor-pointer min-h-11 pointer-fine:min-h-0 py-2 pointer-fine:py-0.5";
