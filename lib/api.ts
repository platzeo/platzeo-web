import type { NotificationSettings } from "@/lib/events/mail/kinds";

/** Answer of /api/admin/settings/notifications. */
export type NotificationSettingsAnswer = {
  settings: NotificationSettings;
  maxRecipients: number;
  /** Where the mails go while no address is chosen. */
  fallback: { source: "settings" | "restaurant" | "owners" | "none"; addresses: string[] };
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
  body: Record<string, any>;
  /**
   * `message` is always the server's `error` string (or the HTTP status
   * text) so existing `err.message` consumers keep working; `code` /
   * `params` let the booking UI re-translate via booking-i18n.
   */
  constructor(status: number, message: string, body: Record<string, any> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    if (typeof body.code === "string") this.code = body.code;
    if (body.errors && typeof body.errors === "object" && !Array.isArray(body.errors)) {
      this.fieldErrors = body.errors;
    }
    if (body.params && typeof body.params === "object" && !Array.isArray(body.params)) {
      this.params = body.params;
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
    throw new ApiError(res.status, body.error || res.statusText, body);
  }
  return res.json();
}

/** Parse a JSON error body; non-JSON bodies fall back to the status text. */
async function parseErrorBody(res: Response): Promise<Record<string, any>> {
  const body = await res.json().catch(() => null);
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return typeof body.error === "string" ? body : { ...body, error: res.statusText };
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
    getRestaurant: () => request<any>("/api/admin/restaurant"),
    updateRestaurant: (data: Record<string, unknown>) =>
      request<any>("/api/admin/restaurant", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    getNotificationSettings: () => request<NotificationSettingsAnswer>("/api/admin/settings/notifications"),
    updateNotificationSettings: (data: Partial<NotificationSettings>) =>
      request<NotificationSettingsAnswer>("/api/admin/settings/notifications", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    getReservations: (date: string) =>
      request<any[]>(`/api/admin/reservations?date=${date}`),
    /** Reservations of any day whose guest matches `query`. */
    searchReservations: (query: string) =>
      request<any[]>(`/api/admin/reservations?q=${encodeURIComponent(query)}`),
    getReservation: (id: string) => request<any>(`/api/admin/reservations/${id}`),
    /** The guest with exactly this e-mail address, if there is one. */
    lookupGuest: (email: string) =>
      request<any[]>(`/api/admin/guests?email=${encodeURIComponent(email)}`),
    getUpcomingReservations: (limit = 10) =>
      request<any[]>(`/api/admin/reservations/upcoming?limit=${limit}`),
    getWeekReservations: (from: string, to: string) =>
      request<{ reservations: any[]; shifts: any[] }>(
        `/api/admin/reservations/week?from=${from}&to=${to}`
      ),
    getReservationSummary: (year: number, month: number) =>
      request<Record<string, number>>(
        `/api/admin/reservations/summary?year=${year}&month=${month}`
      ),
    createReservation: (data: Record<string, unknown>) =>
      request<any>("/api/admin/reservations", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateReservation: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/reservations/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    getTables: () => request<any[]>("/api/admin/tables"),
    createTable: (data: Record<string, unknown>) =>
      request<any>("/api/admin/tables", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateTable: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/tables/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    /** `force`: delete although reservations still use the table. */
    deleteTable: (id: string, force = false) =>
      request<any>(`/api/admin/tables/${id}${force ? "?force=1" : ""}`, { method: "DELETE" }),
    getAreas: () => request<any[]>("/api/admin/areas"),
    createArea: (data: Record<string, unknown>) =>
      request<any>("/api/admin/areas", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateArea: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/areas/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteArea: (id: string) =>
      request<any>(`/api/admin/areas/${id}`, { method: "DELETE" }),
    getTags: () => request<any[]>("/api/admin/tags"),
    createTag: (data: Record<string, unknown>) =>
      request<any>("/api/admin/tags", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateTag: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/tags/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteTag: (id: string) =>
      request<any>(`/api/admin/tags/${id}`, { method: "DELETE" }),
    getGuests: () => request<any[]>("/api/admin/guests"),
    getGuest: (id: string) => request<any>(`/api/admin/guests/${id}`),
    updateGuest: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/guests/${id}`, {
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
    getShifts: () => request<any[]>("/api/admin/shifts"),
    updateShifts: (shifts: Record<string, unknown>[]) =>
      request<any>("/api/admin/shifts", {
        method: "PUT",
        body: JSON.stringify({ shifts }),
      }),
    getDashboard: () => request<any>("/api/admin/dashboard"),
    getAnalytics: (from: string, to: string) =>
      request<any>(`/api/admin/analytics?from=${from}&to=${to}`),
    getAnalyticsFunnel: (from: string, to: string) =>
      request<any>(`/api/admin/analytics/funnel?from=${from}&to=${to}`),
    getAnalyticsLoyalty: (from: string, to: string) =>
      request<any>(`/api/admin/analytics/loyalty?from=${from}&to=${to}`),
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
      return res.json() as Promise<{ url: string; restaurant: any }>;
    },
    removeImage: (type: "logo" | "hero" | "og") =>
      request<{ restaurant: any }>("/api/admin/upload", {
        method: "DELETE",
        body: JSON.stringify({ type }),
      }),
    listWebhooks: () => request<any[]>("/api/admin/webhooks"),
    getWebhookEvents: () =>
      request<{ key: string; label: string }[]>("/api/admin/webhooks/events"),
    createWebhook: (data: Record<string, unknown>) =>
      request<any>("/api/admin/webhooks", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateWebhook: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/webhooks/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    deleteWebhook: (id: string) =>
      request<any>(`/api/admin/webhooks/${id}`, { method: "DELETE" }),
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
    rotateWebhookSecret: (id: string) =>
      request<{ id: string; secret: string }>(
        `/api/admin/webhooks/${id}/rotate-secret`,
        { method: "POST" },
      ),
    getWebhookDeliveries: (id: string, limit = 50) =>
      request<any[]>(`/api/admin/webhooks/${id}/deliveries?limit=${limit}`),
    listResourceCategories: () =>
      request<any[]>("/api/admin/resource-categories"),
    createResourceCategory: (data: Record<string, unknown>) =>
      request<any>("/api/admin/resource-categories", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateResourceCategory: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/resource-categories/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteResourceCategory: (id: string) =>
      request<any>(`/api/admin/resource-categories/${id}`, { method: "DELETE" }),
    listResources: () => request<any[]>("/api/admin/resources"),
    getResource: (id: string) => request<any>(`/api/admin/resources/${id}`),
    createResource: (data: Record<string, unknown>) =>
      request<any>("/api/admin/resources", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateResource: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/resources/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    /** `force`: also cancel the bookings that are still to come (their guests are mailed). */
    deleteResource: (id: string, force = false) =>
      request<any>(`/api/admin/resources/${id}${force ? "?force=1" : ""}`, { method: "DELETE" }),
    getResourceHours: (id: string) =>
      request<any[]>(`/api/admin/resources/${id}/hours`),
    updateResourceHours: (id: string, hours: Record<string, unknown>[]) =>
      request<any>(`/api/admin/resources/${id}/hours`, {
        method: "PUT",
        body: JSON.stringify({ hours }),
      }),
    /** Filters: from, to, status, resourceId, q, order, limit, offset. */
    listResourceBookings: (filters: Record<string, string | number | undefined> = {}) => {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined && value !== "") qs.set(key, String(value));
      }
      return request<{ bookings: any[]; total: number; limit: number; offset: number; openRequests: number }>(
        `/api/admin/resource-bookings?${qs.toString()}`,
      );
    },
    createResourceBooking: (data: Record<string, unknown>) =>
      request<{ id: string; guestNotified?: boolean; warnings?: { code: string; message: string }[] }>("/api/admin/resource-bookings", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateResourceBooking: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/resource-bookings/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    /** `notifyGuest: false`: no cancellation mail for a booking that is still to come. */
    deleteResourceBooking: (id: string, notifyGuest = true) =>
      request<any>(`/api/admin/resource-bookings/${id}${notifyGuest ? "" : "?notifyGuest=0"}`, {
        method: "DELETE",
      }),
    listEvents: () => request<any[]>("/api/admin/events"),
    getEvent: (id: string) => request<any>(`/api/admin/events/${id}`),
    createEvent: (data: Record<string, unknown>) =>
      request<any>("/api/admin/events", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateEvent: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/admin/events/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteEvent: (id: string, options?: { force?: boolean }) =>
      request<any>(`/api/admin/events/${id}${options?.force ? "?force=1" : ""}`, { method: "DELETE" }),
    listEventSignups: (id: string) =>
      request<any[]>(`/api/admin/events/${id}/signups`),
    updateEventSignup: (
      eventId: string,
      signupId: string,
      data: Record<string, unknown>,
    ) =>
      request<any>(`/api/admin/events/${eventId}/signups/${signupId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    createEventSignup: (eventId: string, data: Record<string, unknown>) =>
      request<{ id: string; firstName: string; lastName: string; guestNotified?: boolean }>(`/api/admin/events/${eventId}/signups`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    deleteEventSignup: (eventId: string, signupId: string) =>
      request<any>(`/api/admin/events/${eventId}/signups/${signupId}`, {
        method: "DELETE",
      }),
  },
  booking: {
    getRestaurant: (slug: string) => request<any>(`/api/booking/${slug}`),
    getSlots: (slug: string, date: string, partySize: number) =>
      request<{ slots: { time: string; available: boolean; requestMode: boolean }[]; durationMinutes: number }>(
        `/api/booking/${slug}/slots?date=${date}&partySize=${partySize}`
      ),
    getAvailability: (slug: string, year: number, month: number, partySize: number) =>
      request<{ availableDays: string[] }>(
        `/api/booking/${slug}/availability?year=${year}&month=${month}&partySize=${partySize}`
      ),
    reserve: (slug: string, data: Record<string, unknown>) =>
      request<any>(`/api/booking/${slug}/reserve`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
  },
  account: {
    get: () => request<any>("/api/platform/settings"),
    // Changing the login e-mail needs `currentPassword`.
    update: (data: { firstName?: string; lastName?: string; email?: string; currentPassword?: string }) =>
      request<any>("/api/platform/settings", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ success: true }>("/api/platform/settings/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
  },
  platform: {
    getRestaurants: () => request<any[]>("/api/platform/restaurants"),
    getRestaurant: (id: string) => request<any>(`/api/platform/restaurants/${id}`),
    createRestaurant: (data: Record<string, unknown>) =>
      request<any>("/api/platform/restaurants", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateRestaurant: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/platform/restaurants/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    updateRestaurantStatus: (id: string, status: string) =>
      request<any>(`/api/platform/restaurants/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    getRestaurantUsers: (id: string) =>
      request<any[]>(`/api/platform/restaurants/${id}/users`),
    getOrganisations: () => request<any[]>("/api/platform/organisations"),
    createOrganisation: (data: Record<string, unknown>) =>
      request<any>("/api/platform/organisations", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateOrganisation: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/platform/organisations/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    deleteOrganisation: (id: string) =>
      request<any>(`/api/platform/organisations/${id}`, { method: "DELETE" }),
    getUsers: () => request<any[]>("/api/platform/users"),
    inviteUser: (data: Record<string, unknown>) =>
      request<any & { emailSent: boolean }>("/api/platform/users/invite", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    resendUserInvite: (id: string) =>
      request<{ success: true; email: string }>(`/api/platform/users/${id}/resend-invite`, {
        method: "POST",
      }),
    updateUser: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/platform/users/${id}`, {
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
      request<any[]>(`/api/platform/users/${id}/restaurants`),
    assignUserRestaurant: (userId: string, restaurantId: string, role?: string) =>
      request<any>(`/api/platform/users/${userId}/restaurants`, {
        method: "POST",
        body: JSON.stringify({ restaurantId, role }),
      }),
    removeUserRestaurant: (userId: string, restaurantId: string) =>
      request<any>(`/api/platform/users/${userId}/restaurants/${restaurantId}`, {
        method: "DELETE",
      }),
    updateUserRestaurantRole: (userId: string, restaurantId: string, role: string) =>
      request<any>(`/api/platform/users/${userId}/restaurants/${restaurantId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }),
    getBilling: () => request<any>("/api/platform/billing"),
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
