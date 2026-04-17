export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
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
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, body.error || res.statusText);
  }
  return res.json();
}

export const api = {
  admin: {
    getRestaurant: () => request<any>("/api/admin/restaurant"),
    updateRestaurant: (data: Record<string, unknown>) =>
      request<any>("/api/admin/restaurant", {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    getReservations: (date: string) =>
      request<any[]>(`/api/admin/reservations?date=${date}`),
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
    deleteTable: (id: string) =>
      request<any>(`/api/admin/tables/${id}`, { method: "DELETE" }),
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
    uploadImage: async (file: File, type: "logo" | "hero") => {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("type", type);
      const res = await fetch("/api/admin/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: res.statusText }));
        throw new ApiError(res.status, body.error || res.statusText);
      }
      return res.json() as Promise<{ url: string; restaurant: any }>;
    },
    removeImage: (type: "logo" | "hero") =>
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
      request<any>("/api/platform/users/invite", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateUser: (id: string, data: Record<string, unknown>) =>
      request<any>(`/api/platform/users/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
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
