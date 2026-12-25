/**
 * The requests of the booking page. A file of its own: guests load it, and
 * lib/api.ts brings those of the whole admin.
 */
import { request } from "@/lib/api-request";
import type { PublicReservation } from "@/lib/api-types";
import type { PaymentView } from "@/lib/payments/booking";

export type BookingDaysFilter = { areaId?: string; token?: string; group?: string };
const filterQuery = (filter: BookingDaysFilter) =>
  Object.entries(filter)
    .filter(([, value]) => value)
    .map(([key, value]) => `&${key}=${encodeURIComponent(value ?? "")}`)
    .join("");

/** What a restaurant asks for a booking (GET /api/booking/[slug]/guarantee). */
export type OfferedGuarantee = {
  /** Sent back with the booking: these terms were on the screen. */
  id: string;
  kind: "card" | "deposit";
  amount: number;
  text: string;
  button: string;
  stripe: { publishableKey: string; account: string };
};

export const bookingApi = {
  getRestaurant: (slug: string) => request<unknown>(`/api/booking/${slug}`),
  /** `filter`: an area, the manage token of the reservation that is moved, `group` for a party above the maximum. */
  getSlots: (slug: string, date: string, partySize: number, filter: BookingDaysFilter = {}) =>
    request<{ slots: { time: string; available: boolean; requestMode: boolean }[]; durationMinutes: number }>(
      `/api/booking/${slug}/slots?date=${date}&partySize=${partySize}${filterQuery(filter)}`
    ),
  /** `closedHolidays`: days of the month the restaurant closes for a public holiday (lib/holidays.ts). */
  getAvailability: (slug: string, year: number, month: number, partySize: number, filter: BookingDaysFilter = {}) =>
    request<{ availableDays: string[]; fullDays?: string[]; closedHolidays?: { date: string; holiday: string }[] }>(
      `/api/booking/${slug}/availability?year=${year}&month=${month}&partySize=${partySize}${filterQuery(filter)}`
    ),
  reserve: (slug: string, data: Record<string, unknown>) =>
    request<PublicReservation>(`/api/booking/${slug}/reserve`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getGuarantee: (slug: string, q: { date: string; time: string; partySize: number; lang: string }) =>
    request<{ guarantee: OfferedGuarantee | null }>(
      `/api/booking/${slug}/guarantee?date=${q.date}&time=${q.time}&partySize=${q.partySize}&lang=${q.lang}`
    ),
  getPayment: (slug: string, token: string, options: { stored?: boolean } = {}) =>
    request<PaymentView>(
      `/api/booking/${slug}/payment?token=${encodeURIComponent(token)}${options.stored ? "&stored=1" : ""}`
    ),
  buyVoucher: (
    slug: string,
    data: { value: number; email: string; recipientName: string; message: string; deliver: { to: string; on: string } | null; lang: "de" | "en"; browserKey: string },
  ) => request<{ payment: PaymentView }>(`/api/booking/${slug}/vouchers`, { method: "POST", body: JSON.stringify(data) }),
  withdrawVoucher: (slug: string, data: { name: string; contract: string; email: string; lang: "de" | "en" }) =>
    request<{ receivedAt: string; mailed: boolean }>(`/api/booking/${slug}/voucher-withdrawal`, { method: "POST", body: JSON.stringify(data) }),
  // Also when the page is left right now.
  leavePayment: (slug: string, token: string) =>
    fetch(`/api/booking/${slug}/payment?token=${encodeURIComponent(token)}`, { method: "DELETE", keepalive: true }),
};
