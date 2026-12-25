import type { NotificationSettings } from "@/lib/events/mail/kinds";
import type { ReviewSettings } from "@/lib/reviews/rules";
import type { SmsSettings } from "@/lib/sms/rules";
import type { OwnTextLang, OwnTextMail } from "@/lib/events/mail/guest-texts/rules";
import { notifyIfSetupWrite } from "@/lib/organisation/setup-events";
import { followSetupDemand } from "@/lib/two-factor/client";
import type { DuplicateGuest } from "@/lib/guests/merge";
import type { ImportKind, Mapping } from "@/lib/import/columns";
import type { DescribedImport as ImportState, ImportCheck } from "@/lib/import/job";
import type { AccountView } from "@/lib/payments/account";
import type { PaymentDetail } from "@/lib/payments/summary";
import type { RefundProgress } from "@/lib/tickets/call-off";
import type { LedgerAnswer } from "@/app/api/admin/payments/route";
import type { PaymentView } from "@/lib/payments/booking";
import type {
  AdminReservation,
  AdminRestaurant,
  AnalyticsResponse,
  AreaRow,
  CalendarReservationRow,
  CreatedReservation,
  CreatedResourceBooking,
  CreatedRestaurant,
  Done,
  EventListItem,
  EventRow,
  EventSignupRow,
  FunnelResponse,
  GuestDetail,
  GuestListItem,
  GuestLookup,
  GuestRow,
  LoyaltyResponse,
  OrganisationListItem,
  OwnAccount,
  OwnTwoFactor,
  PublicReservation,
  ReservationWithGuest,
  ResourceBookingListItem,
  ResourceCategoryRow,
  ResourceHoursRow,
  ResourceListItem,
  ResourceRow,
  RestaurantForCaller,
  ShiftRow,
  TableRow,
  TableWithArea,
  TagRow,
  UpdatedAccount,
  UpdatedReservation,
  UpdatedResourceBooking,
  ListedWebhook,
  WebhookDeliveryPage,
  WaitlistAnswer,
  WebhookRow,
} from "@/lib/api-types";
import type { CustomDomainAnswer } from "@/lib/custom-domain/view";
import type { FoundGuest } from "@/lib/guests/search";
import type { SeriesOutcome } from "@/lib/series";

export type { DuplicateGuest, FoundGuest, ImportCheck };
/** An import as JSON: its dates are strings. */
export type DescribedImport = Omit<ImportState, "finishedAt" | "undoUntil"> & {
  finishedAt: string | null;
  undoUntil: string | null;
};
/** Answer of POST /api/admin/import. */
export type UploadedImport = DescribedImport & {
  /** The system whose documented columns the file has. */
  preset: "resmio" | null;
  rows: number;
  columns: { name: string; sample: string }[];
  mappings: Record<ImportKind, Mapping>;
};

export type BookingDaysFilter = { areaId?: string; token?: string; group?: string };
const filterQuery = (filter: BookingDaysFilter) =>
  Object.entries(filter)
    .filter(([, value]) => value)
    .map(([key, value]) => `&${key}=${encodeURIComponent(value ?? "")}`)
    .join("");

/** Answer of /api/admin/settings/notifications. */
export type NotificationSettingsAnswer = {
  settings: NotificationSettings;
  maxRecipients: number;
  /** Where the mails go while no address is chosen. */
  fallback: { source: "settings" | "restaurant" | "owners" | "none"; addresses: string[] };
};

/** Answer of /api/admin/settings/sms. */
export type SmsSettingsAnswer =
  | { available: false }
  | { available: true; settings: SmsSettings; defaultSender: string; numberAvailable: boolean; credits: number };

/** The newest text message to the guest of a reservation. */
export type SentGuestText = { kind: string; name: string; state: "waiting" | "sent" | "unconfirmed" | "delivered" | "unknown" | "failed" };

/** Own text in a mail to guests, and an error per text: `<mail>.<lang>.<above|below>`. */
export type GuestText = { mail: OwnTextMail; lang: OwnTextLang; above: string; below: string };

/** A mail to a guest that was not delivered (/api/admin/reservations/[id]/mail). */
export type FailedGuestMail = {
  kind: string;
  /** What staff call the mail, "Bestätigung". */
  name: string;
  reason: "refused" | "late";
  /** Null without the right to see contact data. */
  address: string | null;
};

/** Whose code was read at the door (POST /api/admin/events/check-in). */
export type CheckedIn = {
  signup: { id: string; firstName: string; lastName: string; partySize: number; status: string; notes: string | null; arrivedAt: string | null };
  event: { id: string; title: string; startsAt: string };
  /** The code was used before, then. */
  already: string | null;
  /** "90 € bezahlt" */
  payment: string | null;
};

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

export class ApiError extends Error {
  status: number;
  /** Machine-readable error code from the server (e.g. a BookingErrorCode), if any. */
  code?: string;
  /** Per-field validation errors (`errors` in the JSON body), if any. */
  fieldErrors?: Record<string, string>;
  /** Message params that belong to `code` (e.g. `{ max: 8 }`), if any. */
  params?: Record<string, string | number>;
  /** Parsed JSON error body (e.g. `code`, `existingUserId`), if any. */
  body: Record<string, unknown>;
  /**
   * `message` is always the server's `error` string (or the HTTP status
   * text) so existing `err.message` consumers keep working; `code` /
   * `params` let the booking UI re-translate via booking-i18n.
   */
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    if (typeof body.code === "string") this.code = body.code;
    if (body.errors && typeof body.errors === "object" && !Array.isArray(body.errors)) {
      this.fieldErrors = body.errors as Record<string, string>;
    }
    if (body.params && typeof body.params === "object" && !Array.isArray(body.params)) {
      this.params = body.params as Record<string, string | number>;
    }
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });
  if (!res.ok) {
    const body = await parseErrorBody(res);
    followSetupDemand(body.code);
    throw new ApiError(res.status, body.error || res.statusText, body);
  }
  const data = (await res.json()) as T;
  // Saved hours, a new table, a changed profile: the first-steps guide ticks
  // the step right away.
  notifyIfSetupWrite(url, options?.method);
  return data;
}

/** Parse a JSON error body; non-JSON bodies fall back to the status text. */
async function parseErrorBody(res: Response): Promise<Record<string, unknown> & { error: string }> {
  const body: unknown = await res.json().catch(() => null);
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const fields = body as Record<string, unknown>;
    return { ...fields, error: typeof fields.error === "string" ? fields.error : res.statusText };
  }
  return { error: res.statusText };
}

/** A file the server sends as a download, with the name it suggests. */
export type DownloadedFile = { blob: Blob; filename: string | null };

/** The file name of a `Content-Disposition` header (the UTF-8 form first). */
function dispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const extended = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (extended) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch {
      // fall through to the plain name
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

/** Like `request`, for an answer that is a file. Errors are the same ApiError. */
async function download(url: string): Promise<DownloadedFile> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    const body = await parseErrorBody(res);
    throw new ApiError(res.status, body.error || res.statusText, body);
  }
  return {
    blob: await res.blob(),
    filename: dispositionFilename(res.headers.get("Content-Disposition")),
  };
}

export const api = {
  admin: {
    getReservationPayment: (id: string) =>
      request<{ payment: PaymentDetail | null }>(`/api/admin/reservations/${id}/payment`),
    markDeducted: (id: string, deducted: boolean) =>
      request<{ payment: PaymentDetail | null }>(`/api/admin/reservations/${id}/payment`, { method: "POST", body: JSON.stringify({ deducted }) }),
    collectFee: (paymentId: string, data: { amount: number; collected: number }) =>
      request<{ paid: number; waitsForGuestUntil: string | null }>(`/api/admin/payments/${paymentId}/collect`, { method: "POST", body: JSON.stringify(data) }),
    refundPayment: (paymentId: string, data: { amount: number; refunded: number; reason?: string }) =>
      request<{ paid: number; refunded: number }>(`/api/admin/payments/${paymentId}/refund`, { method: "POST", body: JSON.stringify(data) }),
    getPayment: (paymentId: string) => request<{ payment: PaymentDetail }>(`/api/admin/payments/${paymentId}`),
    getPayments: (month: string) => request<LedgerAnswer>(`/api/admin/payments?month=${month}`),
    getPaymentAccount: () => request<AccountView>("/api/platform/my-organisation/payments"),
    openPaymentAccount: (action: "setup" | "dashboard") =>
      request<{ url: string }>("/api/platform/my-organisation/payments", { method: "POST", body: JSON.stringify({ action }) }),
    setSmallBusiness: (smallBusiness: boolean) =>
      request<Done>("/api/platform/my-organisation/payments", { method: "PUT", body: JSON.stringify({ smallBusiness }) }),
    disconnectPaymentAccount: () => request<Done>("/api/platform/my-organisation/payments", { method: "DELETE" }),
    getRestaurant: () => request<AdminRestaurant>("/api/admin/restaurant"),
    updateRestaurant: (data: Record<string, unknown>) =>
      request<AdminRestaurant>("/api/admin/restaurant", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    getNotificationSettings: () => request<NotificationSettingsAnswer>("/api/admin/settings/notifications"),
    updateNotificationSettings: (data: Partial<NotificationSettings>) =>
      request<NotificationSettingsAnswer>("/api/admin/settings/notifications", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    getGuestTexts: () => request<{ texts: GuestText[] }>("/api/admin/settings/guest-texts"),
    updateGuestTexts: (texts: GuestText[]) =>
      request<{ texts: GuestText[] }>("/api/admin/settings/guest-texts", { method: "PUT", body: JSON.stringify({ texts }) }),
    getReviewSettings: () => request<ReviewSettings>("/api/admin/settings/reviews"),
    updateReviewSettings: (data: Partial<ReviewSettings>) =>
      request<ReviewSettings>("/api/admin/settings/reviews", { method: "PUT", body: JSON.stringify(data) }),
    getSmsSettings: () => request<SmsSettingsAnswer>("/api/admin/settings/sms"),
    updateSmsSettings: (data: Partial<SmsSettings>) =>
      request<SmsSettingsAnswer>("/api/admin/settings/sms", { method: "PUT", body: JSON.stringify(data) }),
    /** The mail as a guest gets it; with `send` also to the own address. */
    previewGuestText: (text: GuestText, send = false) =>
      request<{ subject: string; html: string; sentTo?: string }>("/api/admin/settings/guest-texts/preview", {
        method: "POST",
        body: JSON.stringify({ ...text, send }),
      }),
    /**
     * The reservations of a day. `withSeated` (for today): also every party
     * that is still seated from an earlier day (lib/seated-now.ts).
     */
    getReservations: (date: string, opts: { withSeated?: boolean } = {}) =>
      request<AdminReservation[]>(
        `/api/admin/reservations?date=${date}${opts.withSeated ? "&include=seated" : ""}`,
      ),
    /** Every open request for today or later, the earliest visit first. */
    /** Requests, and reservations whose guest asks for a change. */
    getOpenRequests: () => request<AdminReservation[]>("/api/admin/reservations?requests=all"),
    answerChangeRequest: (id: string, answer: "accept" | "decline") =>
      request<{ status: string; date?: string }>(`/api/admin/reservations/${id}/change-request`, {
        method: "POST",
        body: JSON.stringify({ answer }),
      }),
    acceptWaitlistOffer: (reservationId: string) =>
      request<{ id: string; status: string }>(`/api/admin/reservations/${reservationId}/accept-offer`, { method: "POST" }),
    getWaitlist: (date: string) => request<WaitlistAnswer>(`/api/admin/waitlist?date=${date}`),
    offerWaitlistTable: (id: string, time: string) =>
      request<{ time: string; until: string }>(`/api/admin/waitlist/${id}/offer`, { method: "POST", body: JSON.stringify({ time }) }),
    endWaitlistOffer: (id: string) => request<{ ok: true }>(`/api/admin/waitlist/${id}/offer`, { method: "DELETE" }),
    removeFromWaitlist: (id: string) => request<{ ok: true }>(`/api/admin/waitlist/${id}`, { method: "DELETE" }),
    /** Reservations of any day whose guest matches `query`. */
    searchReservations: (query: string) =>
      request<AdminReservation[]>(`/api/admin/reservations?q=${encodeURIComponent(query)}`),
    getReservation: (id: string) => request<AdminReservation>(`/api/admin/reservations/${id}`),
    /** The mail the guest of this reservation did not get, or null. */
    getGuestMail: (id: string) => request<{ failed: FailedGuestMail | null; text: SentGuestText | null }>(`/api/admin/reservations/${id}/mail`),
    resendGuestMail: (id: string) =>
      request<{ state: "sent" | "waiting" | "failed" | "skipped" }>(`/api/admin/reservations/${id}/mail`, { method: "POST" }),
    /** The few guests that match what is being typed. */
    findGuests: (text: string) => request<FoundGuest[]>(`/api/admin/guests?q=${encodeURIComponent(text)}`),
    /** The guest with exactly this e-mail address, if there is one. */
    lookupGuest: (email: string) =>
      request<GuestLookup[]>(`/api/admin/guests?email=${encodeURIComponent(email)}`),
    getUpcomingReservations: (limit = 10) =>
      request<ReservationWithGuest[]>(`/api/admin/reservations/upcoming?limit=${limit}`),
    getWeekReservations: (from: string, to: string) =>
      request<{ reservations: CalendarReservationRow[]; shifts: ShiftRow[] }>(
        `/api/admin/reservations/week?from=${from}&to=${to}`
      ),
    getReservationSummary: (year: number, month: number) =>
      request<Record<string, number>>(
        `/api/admin/reservations/summary?year=${year}&month=${month}`
      ),
    createReservation: (data: Record<string, unknown>) =>
      request<CreatedReservation>("/api/admin/reservations", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateReservation: (id: string, data: Record<string, unknown>) =>
      request<UpdatedReservation>(`/api/admin/reservations/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    /** A reservation that repeats (lib/series). */
    createSeries: (data: Record<string, unknown>) =>
      request<{ seriesId: string; first: CreatedReservation; outcome: SeriesOutcome }>("/api/admin/reservation-series", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    getSeries: (id: string) =>
      request<{ id: string; intervalWeeks: number; until: string | null }>(`/api/admin/reservation-series/${id}`),
    /** Changes or cancels one date and all that follow. */
    updateSeries: (id: string, data: Record<string, unknown>) =>
      request<{ outcome: SeriesOutcome; guestNotified: UpdatedReservation["guestNotified"] }>(
        `/api/admin/reservation-series/${id}`,
        { method: "PATCH", body: JSON.stringify(data) },
      ),
    getTables: () => request<TableWithArea[]>("/api/admin/tables"),
    createTable: (data: Record<string, unknown>) =>
      request<TableRow>("/api/admin/tables", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    /** Several at once: "8 tables for 4, from number 12 on". */
    createTables: (data: { count: number; seats: number; firstNumber: number; prefix: string; areaId: string | null }) =>
      request<TableRow[]>("/api/admin/tables/several", { method: "POST", body: JSON.stringify(data) }),
    updateTable: (id: string, data: Record<string, unknown>) =>
      request<TableRow>(`/api/admin/tables/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    /** `force`: delete although reservations still use the table. */
    deleteTable: (id: string, force = false) =>
      request<Done>(`/api/admin/tables/${id}${force ? "?force=1" : ""}`, { method: "DELETE" }),
    getAreas: () => request<AreaRow[]>("/api/admin/areas"),
    createArea: (data: Record<string, unknown>) =>
      request<AreaRow>("/api/admin/areas", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateArea: (id: string, data: Record<string, unknown>) =>
      request<AreaRow>(`/api/admin/areas/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteArea: (id: string) =>
      request<Done>(`/api/admin/areas/${id}`, { method: "DELETE" }),
    getTags: () => request<TagRow[]>("/api/admin/tags"),
    createTag: (data: Record<string, unknown>) =>
      request<TagRow>("/api/admin/tags", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateTag: (id: string, data: Record<string, unknown>) =>
      request<TagRow>(`/api/admin/tags/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteTag: (id: string) =>
      request<Done>(`/api/admin/tags/${id}`, { method: "DELETE" }),
    getGuests: () => request<GuestListItem[]>("/api/admin/guests"),
    getGuest: (id: string) => request<GuestDetail>(`/api/admin/guests/${id}`),
    updateGuest: (id: string, data: Record<string, unknown>) =>
      request<GuestRow>(`/api/admin/guests/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    /** Everything stored about one guest, as a file to hand out. */
    exportGuest: (id: string, format: "json" | "csv") =>
      download(`/api/admin/guests/${id}/export?format=${format}`),
    /** Deletes the guest; the reservations stay without personal data. */
    deleteGuest: (id: string) =>
      request<{ ok: true; anonymised: Record<string, number> }>(`/api/admin/guests/${id}`, {
        method: "DELETE",
      }),
    /** Who may be the same person as this guest. */
    getGuestDuplicates: (id: string) => request<DuplicateGuest[]>(`/api/admin/guests/${id}/duplicates`),
    /** The first guest stays and takes over the other one. */
    mergeGuests: (keptId: string, otherId: string) =>
      request<GuestRow>(`/api/admin/guests/${keptId}/merge`, { method: "POST", body: JSON.stringify({ otherId }) }),
    exportReservations: (filter: { from: string; to: string; status: string | null; q: string }) =>
      download(
        `/api/admin/export/reservations?${new URLSearchParams({
          from: filter.from,
          to: filter.to,
          ...(filter.status ? { status: filter.status } : {}),
          ...(filter.q ? { q: filter.q } : {}),
        })}`,
      ),
    /** Import from another system (app/api/admin/import). */
    listImports: () => request<DescribedImport[]>("/api/admin/import"),
    uploadImport: async (file: File): Promise<UploadedImport> => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/admin/import", { method: "POST", body: form, credentials: "include" });
      if (!res.ok) {
        const body = await parseErrorBody(res);
        throw new ApiError(res.status, body.error || res.statusText, body);
      }
      return (await res.json()) as UploadedImport;
    },
    getImport: (id: string) => request<DescribedImport>(`/api/admin/import/${id}`),
    discardImport: (id: string) => request<{ ok: true }>(`/api/admin/import/${id}`, { method: "DELETE" }),
    checkImport: (id: string, kind: ImportKind, mapping: Mapping, dateOrder: "dmy" | "mdy" | null = null) =>
      request<ImportCheck & { problemCount: number }>(`/api/admin/import/${id}/check`, {
        method: "POST",
        body: JSON.stringify({ kind, mapping, dateOrder }),
      }),
    getImportProblems: (id: string) => download(`/api/admin/import/${id}/problems`),
    startImport: (id: string) => request<DescribedImport>(`/api/admin/import/${id}/start`, { method: "POST" }),
    undoImport: (id: string) => request<DescribedImport>(`/api/admin/import/${id}/undo`, { method: "POST" }),
    getShifts: () => request<ShiftRow[]>("/api/admin/shifts"),
    updateShifts: (shifts: Record<string, unknown>[]) =>
      request<ShiftRow[]>("/api/admin/shifts", {
        method: "PUT",
        body: JSON.stringify({ shifts }),
      }),
    getDashboard: () => request<unknown>("/api/admin/dashboard"),
    getAnalytics: (from: string, to: string) =>
      request<AnalyticsResponse>(`/api/admin/analytics?from=${from}&to=${to}`),
    getAnalyticsFunnel: (from: string, to: string) =>
      request<FunnelResponse>(`/api/admin/analytics/funnel?from=${from}&to=${to}`),
    getAnalyticsLoyalty: (from: string, to: string) =>
      request<LoyaltyResponse>(`/api/admin/analytics/loyalty?from=${from}&to=${to}`),
    /** A picture for the entry in the directory; saved with `directoryImages`. */
    uploadDirectoryImage: async (file: File): Promise<string> => {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/admin/directory/image", { method: "POST", credentials: "include", body });
      if (!res.ok) {
        const refusal = await parseErrorBody(res);
        throw new ApiError(res.status, refusal.error || res.statusText, refusal);
      }
      return ((await res.json()) as { url: string }).url;
    },
    uploadImage: async (file: File, type: "logo" | "hero" | "og") => {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("type", type);
      const res = await fetch("/api/admin/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      if (!res.ok) {
        const body = await parseErrorBody(res);
        throw new ApiError(res.status, body.error || res.statusText, body);
      }
      return res.json() as Promise<{ url: string; restaurant: RestaurantForCaller }>;
    },
    removeImage: (type: "logo" | "hero" | "og") =>
      request<{ restaurant: RestaurantForCaller }>("/api/admin/upload", {
        method: "DELETE",
        body: JSON.stringify({ type }),
      }),
    getCustomDomain: () => request<CustomDomainAnswer>("/api/admin/custom-domain"),
    setCustomDomain: (name: string) =>
      request<CustomDomainAnswer>("/api/admin/custom-domain", { method: "PUT", body: JSON.stringify({ name }) }),
    removeCustomDomain: () => request<CustomDomainAnswer>("/api/admin/custom-domain", { method: "DELETE" }),
    checkCustomDomain: () => request<CustomDomainAnswer>("/api/admin/custom-domain/check", { method: "POST" }),
    listWebhooks: () => request<ListedWebhook[]>("/api/admin/webhooks"),
    getWebhookEvents: () =>
      request<{ key: string; label: string }[]>("/api/admin/webhooks/events"),
    createWebhook: (data: Record<string, unknown>) =>
      request<WebhookRow>("/api/admin/webhooks", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateWebhook: (id: string, data: Record<string, unknown>) =>
      request<WebhookRow>(`/api/admin/webhooks/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    deleteWebhook: (id: string) =>
      request<Done & { id: string }>(`/api/admin/webhooks/${id}`, { method: "DELETE" }),
    testWebhook: (id: string, event?: string) =>
      request<{
        success: boolean;
        statusCode: number | null;
        responseBody: string | null;
        error: string | null;
        durationMs: number;
        event?: string;
      }>(`/api/admin/webhooks/${id}/test`, {
        method: "POST",
        body: JSON.stringify({ event }),
      }),
    resendWebhookDelivery: (id: string, deliveryId: string) =>
      request<{ success: boolean }>(`/api/admin/webhooks/${id}/deliveries/${deliveryId}/resend`, { method: "POST" }),
    rotateWebhookSecret: (id: string) =>
      request<{ id: string; secret: string }>(
        `/api/admin/webhooks/${id}/rotate-secret`,
        { method: "POST" },
      ),
    getWebhookDeliveries: (
      id: string,
      options: { limit?: number; cursor?: string | null; failedOnly?: boolean } = {},
    ) => {
      const query = new URLSearchParams({ limit: String(options.limit ?? 50) });
      if (options.cursor) query.set("cursor", options.cursor);
      if (options.failedOnly) query.set("status", "failed");
      return request<WebhookDeliveryPage>(`/api/admin/webhooks/${id}/deliveries?${query}`);
    },
    listResourceCategories: () =>
      request<ResourceCategoryRow[]>("/api/admin/resource-categories"),
    createResourceCategory: (data: Record<string, unknown>) =>
      request<ResourceCategoryRow>("/api/admin/resource-categories", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateResourceCategory: (id: string, data: Record<string, unknown>) =>
      request<ResourceCategoryRow>(`/api/admin/resource-categories/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteResourceCategory: (id: string) =>
      request<Done>(`/api/admin/resource-categories/${id}`, { method: "DELETE" }),
    listResources: () => request<ResourceListItem[]>("/api/admin/resources"),
    getResource: (id: string) => request<ResourceRow & { openingHours: ResourceHoursRow[] }>(`/api/admin/resources/${id}`),
    createResource: (data: Record<string, unknown>) =>
      request<ResourceRow>("/api/admin/resources", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateResource: (id: string, data: Record<string, unknown>) =>
      request<ResourceRow>(`/api/admin/resources/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    /** `force`: also cancel the bookings that are still to come (their guests are mailed). */
    deleteResource: (id: string, force = false) =>
      request<Done & { cancelledBookings: number; guestsNotified: number }>(`/api/admin/resources/${id}${force ? "?force=1" : ""}`, { method: "DELETE" }),
    getResourceHours: (id: string) =>
      request<ResourceHoursRow[]>(`/api/admin/resources/${id}/hours`),
    updateResourceHours: (id: string, hours: Record<string, unknown>[]) =>
      request<ResourceHoursRow[]>(`/api/admin/resources/${id}/hours`, {
        method: "PUT",
        body: JSON.stringify({ hours }),
      }),
    /** Filters: from, to, status, resourceId, q, order, limit, offset. */
    listResourceBookings: (filters: Record<string, string | number | undefined> = {}) => {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined && value !== "") qs.set(key, String(value));
      }
      return request<{ bookings: ResourceBookingListItem[]; total: number; limit: number; offset: number; openRequests: number }>(
        `/api/admin/resource-bookings?${qs.toString()}`,
      );
    },
    createResourceBooking: (data: Record<string, unknown>) =>
      request<CreatedResourceBooking>("/api/admin/resource-bookings", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateResourceBooking: (id: string, data: Record<string, unknown>) =>
      request<UpdatedResourceBooking>(`/api/admin/resource-bookings/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    /** `notifyGuest: false`: no cancellation mail for a booking that is still to come. */
    deleteResourceBooking: (id: string, notifyGuest = true) =>
      request<Done & { guestNotified: boolean }>(`/api/admin/resource-bookings/${id}${notifyGuest ? "" : "?notifyGuest=0"}`, {
        method: "DELETE",
      }),
    listEvents: () => request<EventListItem[]>("/api/admin/events"),
    getEvent: (id: string) => request<EventRow>(`/api/admin/events/${id}`),
    createEvent: (data: Record<string, unknown>) =>
      request<EventRow>("/api/admin/events", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateEvent: (id: string, data: Record<string, unknown>) =>
      request<EventRow & { guestsNotified: number }>(`/api/admin/events/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteEvent: (id: string, options?: { force?: boolean }) =>
      request<Done & { signupsCancelled: number; personsCancelled: number; guestsNotified: number }>(`/api/admin/events/${id}${options?.force ? "?force=1" : ""}`, { method: "DELETE" }),
    /** Calls the event off: everybody is told and paid back. */
    cancelEvent: (id: string) =>
      request<{ signups: number; persons: number; guestsNotified: number; refunds: RefundProgress }>(`/api/admin/events/${id}/cancel`, { method: "POST", body: "{}" }),
    getEventRefunds: (id: string) => request<RefundProgress>(`/api/admin/events/${id}/cancel`),
    checkIn: (code: string, undo = false) =>
      request<CheckedIn>("/api/admin/events/check-in", { method: "POST", body: JSON.stringify({ code, undo }) }),
    listEventSignups: (id: string) =>
      request<EventSignupRow[]>(`/api/admin/events/${id}/signups`),
    updateEventSignup: (
      eventId: string,
      signupId: string,
      data: Record<string, unknown>,
    ) =>
      request<EventSignupRow & { guestNotified: boolean }>(`/api/admin/events/${eventId}/signups/${signupId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    createEventSignup: (eventId: string, data: Record<string, unknown>) =>
      request<EventSignupRow & { guestNotified: boolean }>(`/api/admin/events/${eventId}/signups`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    deleteEventSignup: (eventId: string, signupId: string) =>
      request<Done>(`/api/admin/events/${eventId}/signups/${signupId}`, {
        method: "DELETE",
      }),
  },
  booking: {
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
    // Also when the page is left right now.
    leavePayment: (slug: string, token: string) =>
      fetch(`/api/booking/${slug}/payment?token=${encodeURIComponent(token)}`, { method: "DELETE", keepalive: true }),
  },
  account: {
    get: () => request<OwnAccount>("/api/platform/settings"),
    // Changing the login e-mail needs `currentPassword`.
    update: (data: { firstName?: string; lastName?: string; email?: string; currentPassword?: string }) =>
      request<UpdatedAccount>("/api/platform/settings", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    // Sends the mails of the waiting e-mail change again.
    resendEmailChange: () =>
      request<Pick<UpdatedAccount, "pendingEmail" | "mailed">>("/api/platform/settings/email-change", {
        method: "POST",
      }),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ success: true }>("/api/platform/settings/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    twoFactor: () => request<OwnTwoFactor>("/api/platform/settings/two-factor"),
    beginTwoFactor: (data: { currentPassword: string } | { mailCode: string }) =>
      request<{ key: string; uri: string }>("/api/platform/settings/two-factor", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    // The code of "Code per E-Mail" on the login page.
    sendLoginCode: (email: string) =>
      request<{ ok: true }>("/api/auth/login-code", { method: "POST", body: JSON.stringify({ email }) }),
    confirmTwoFactor: (code: string) =>
      request<{ backupCodes: string[] }>("/api/platform/settings/two-factor", {
        method: "PUT",
        body: JSON.stringify({ code }),
      }),
    removeTwoFactor: (data: { code: string; currentPassword?: string }) =>
      request<{ success: true }>("/api/platform/settings/two-factor", {
        method: "DELETE",
        body: JSON.stringify(data),
      }),
    renewBackupCodes: (data: { code: string; currentPassword?: string }) =>
      request<{ backupCodes: string[] }>("/api/platform/settings/two-factor/backup-codes", {
        method: "POST",
        body: JSON.stringify(data),
      }),
  },
  platform: {
    getRestaurants: () => request<unknown[]>("/api/platform/restaurants"),
    getRestaurant: (id: string) => request<unknown>(`/api/platform/restaurants/${id}`),
    createRestaurant: (data: Record<string, unknown>) =>
      request<CreatedRestaurant>("/api/platform/restaurants", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateRestaurant: (id: string, data: Record<string, unknown>) =>
      request<unknown>(`/api/platform/restaurants/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    removeCustomDomain: (id: string) =>
      request<{ customDomain: null }>(`/api/platform/restaurants/${id}/custom-domain`, { method: "DELETE" }),
    updateRestaurantStatus: (id: string, status: string) =>
      request<unknown>(`/api/platform/restaurants/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    getRestaurantUsers: (id: string) =>
      request<unknown[]>(`/api/platform/restaurants/${id}/users`),
    getOrganisations: () => request<OrganisationListItem[]>("/api/platform/organisations"),
    createOrganisation: (data: Record<string, unknown>) =>
      request<unknown>("/api/platform/organisations", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateOrganisation: (id: string, data: Record<string, unknown>) =>
      request<unknown>(`/api/platform/organisations/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteOrganisation: (id: string) =>
      request<unknown>(`/api/platform/organisations/${id}`, { method: "DELETE" }),
    getUsers: () => request<unknown[]>("/api/platform/users"),
    inviteUser: (data: Record<string, unknown>) =>
      request<{ emailSent: boolean }>("/api/platform/users/invite", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    resendUserInvite: (id: string) =>
      request<{ success: true; email: string }>(`/api/platform/users/${id}/resend-invite`, {
        method: "POST",
      }),
    updateUser: (id: string, data: Record<string, unknown>) =>
      request<unknown>(`/api/platform/users/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteUser: (id: string) =>
      request<{ success: true }>(`/api/platform/users/${id}`, {
        method: "DELETE",
      }),
    setUserPassword: (id: string, newPassword: string) =>
      request<{ success: true }>(`/api/platform/users/${id}/password`, {
        method: "PUT",
        body: JSON.stringify({ newPassword }),
      }),
    sendUserPasswordReset: (id: string) =>
      request<{ success: true }>(`/api/platform/users/${id}/reset-password`, {
        method: "POST",
      }),
    getUserRestaurants: (id: string) =>
      request<unknown[]>(`/api/platform/users/${id}/restaurants`),
    assignUserRestaurant: (userId: string, restaurantId: string, role?: string) =>
      request<unknown>(`/api/platform/users/${userId}/restaurants`, {
        method: "POST",
        body: JSON.stringify({ restaurantId, role }),
      }),
    removeUserRestaurant: (userId: string, restaurantId: string) =>
      request<unknown>(`/api/platform/users/${userId}/restaurants/${restaurantId}`, {
        method: "DELETE",
      }),
    updateUserRestaurantRole: (userId: string, restaurantId: string, role: string) =>
      request<unknown>(`/api/platform/users/${userId}/restaurants/${restaurantId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }),
    getBilling: () => request<unknown>("/api/platform/billing"),
  },
  billing: {
    createCheckout: (plan: string) =>
      request<{ url: string }>("/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify({ plan }),
      }),
    createPortalSession: () =>
      request<{ url: string }>("/api/billing/portal", {
        method: "POST",
      }),
  },
};
