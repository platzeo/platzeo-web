/**
 * The answers of the JSON routes as the pages read them through `lib/api.ts`.
 *
 * Each type follows what the route handler sends. Where that is a database
 * row it is derived from the Drizzle schema, so a new column shows up here
 * by itself. Types only: nothing in this file reaches the browser bundle.
 */
import type { WaitlistRow } from "@/lib/waitlist";
import type { PaymentBrief } from "@/lib/payments/words";
import type {
  areas,
  eventSignups,
  events,
  guests,
  loyaltyCards,
  loyaltyPrograms,
  organisations,
  reservations,
  resourceBookings,
  resourceCategories,
  resourceOpeningHours,
  resources,
  restaurants,
  shifts,
  tables,
  tags,
  users,
  webhookDeliveries,
  webhooks,
} from "@/lib/db/schema";
import type { PaymentView } from "@/lib/payments/booking";

/** A value after `Response.json()` and `res.json()`: a `Date` arrives as an ISO string. */
export type Json<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? Json<U>[]
    : T extends object
      ? { [K in keyof T]: Json<T[K]> }
      : T;

type Row<T extends { $inferSelect: unknown }> = Json<T["$inferSelect"]>;

/** `{ success: true }`: the route did it and has nothing more to say. */
export type Done = { success: true };

// ── Restaurant ──────────────────────────────────────────────────────

type RestaurantRow = Row<typeof restaurants>;

/** The restaurant row of an admin route (no billing data on it since migration 0071). */
export type RestaurantForCaller = RestaurantRow;

/** Answer of GET and PUT /api/admin/restaurant. */
export type AdminRestaurant = RestaurantForCaller & {
  /** Old addresses that still lead to the booking page. */
  slugRedirects: { oldSlug: string; expiresAt: string }[];
  /** Whether guests can pay here: off (not on this server), none (no Stripe account), unusable, ready. */
  guestPayments: "off" | "none" | "unusable" | "ready";
  /** A newsletter service is connected; without one guests see no newsletter box. */
  newsletterConnected: boolean;
};

// ── Tables, areas, tags, opening hours ──────────────────────────────

export type AreaRow = Row<typeof areas>;
export type TagRow = Row<typeof tags>;
export type TableRow = Row<typeof tables>;
/** A table of GET /api/admin/tables: the row and its area. */
export type TableWithArea = TableRow & { area: AreaRow | null };
/** A shift of /api/admin/shifts; both times as "HH:MM". */
export type ShiftRow = Row<typeof shifts>;

// ── Guests ──────────────────────────────────────────────────────────

export type GuestRow = Row<typeof guests>;

type LoyaltyCardRow = Row<typeof loyaltyCards>;
type LoyaltyProgramRow = Row<typeof loyaltyPrograms>;

/** A guest of GET /api/admin/guests, with the figures of the list. */
export type GuestListItem = Pick<
  GuestRow,
  "id" | "restaurantId" | "firstName" | "lastName" | "email" | "phone" | "notes" | "noShowCount" | "vip" | "createdAt" | "updatedAt"
> & {
  reservationCount: number;
  completedCount: number;
  totalGuests: number;
  lastVisitAt: string | null;
  loyaltyCard:
    | (Pick<LoyaltyCardRow, "status" | "stampCount" | "pointsBalance" | "redeemedCount"> &
        Pick<LoyaltyProgramRow, "mode" | "stampsRequired" | "rewardPointsCost">)
    | null;
};

/** A guest of GET /api/admin/guests?email=: who an address belongs to. */
export type GuestLookup = Pick<GuestRow, "id" | "firstName" | "lastName" | "email" | "phone" | "noShowCount"> & {
  reservationCount: number;
};

/** Answer of GET /api/admin/guests/[id]: the guest, every reservation, the loyalty card. */
export type GuestDetail = GuestRow & {
  /** When the guest was sent to the newsletter service to confirm, without a consent on our record; null otherwise. */
  newsletterWishAt: string | null;
  reservations: (ReservationRow & { table: TableRow | null })[];
  loyaltyCard:
    | (Pick<
        LoyaltyCardRow,
        "id" | "cardNumber" | "status" | "stampCount" | "pointsBalance" | "redeemedCount" | "issuedAt" | "lastUsedAt" | "expiresAt"
      > & {
        program: Pick<
          LoyaltyProgramRow,
          "id" | "mode" | "stampsRequired" | "rewardPointsCost" | "rewardTitle" | "unitNameSingular" | "unitNamePlural"
        >;
      })
    | null;
};

// ── Reservations ────────────────────────────────────────────────────

/** `phone`, the number given with the booking, is there with `guests.read` only (lib/reservation-answer.ts). */
export type ReservationRow = Omit<Row<typeof reservations>, "phone"> & { phone?: string | null };

/** The guest on a reservation: the whole row with `guests.read`, the name without. */
export type ReservationGuest = Pick<GuestRow, "id" | "firstName" | "lastName"> &
  Partial<Omit<GuestRow, "id" | "firstName" | "lastName">> & {
    /** Whether a mail can reach the guest; sent to every role, the address is not. */
    hasEmail?: boolean;
    /** Visits before today and the last of them (lib/guests/shown.ts); with `guests.read`. */
    visits?: number;
    lastVisit?: string | null;
    /** Somebody else with this number who often did not come. */
    sameNumberAs?: { name: string; noShowCount: number } | null;
  };

/** A reservation with its guest and its (first) table, as the lists send it. */
export type ReservationWithGuest = ReservationRow & {
  guest: ReservationGuest | null;
  table: TableRow | null;
};

/** A reservation of the day list, of the search and of GET /api/admin/reservations/[id]. */
export type AdminReservation = ReservationWithGuest & {
  /** With `cancelled`: a request the restaurant declined. */
  declined: boolean;
  /** With `cancelled`: a request the guest cancelled, or that ran out unconfirmed. */
  withdrawn: boolean;
  /** What the guest would like instead, while the restaurant has not answered. */
  changeRequest?: { date: string; time: string; partySize: number } | null;
  /** The card or deposit it was booked with. */
  payment: PaymentBrief | null;
};

/** Answer of /api/admin/waitlist. Contact data only with `guests.read`. */
export type WaitlistAnswer = {
  enabled: boolean;
  entries: (Omit<Json<WaitlistRow>, "email" | "phone"> & { email: string | null; phone: string | null })[];
};

/** A reservation of /api/admin/reservations/week, with every table of a combination. */
export type CalendarReservationRow = ReservationWithGuest & {
  tableIds: string[];
  tableNames: string[];
};

/** Answer of POST /api/admin/reservations. `duplicate`: the same entry was sent twice. */
export type CreatedReservation = ReservationRow & {
  guest: ReservationGuest | null;
  duplicate?: true;
};

/** Answer of PATCH /api/admin/reservations/[id]. */
export type UpdatedReservation = ReservationRow & {
  declined: boolean;
  withdrawn: boolean;
  /** Which mail the guest got about the change, if any. */
  guestNotified: "confirmed" | "declined" | "cancelled" | "changed" | "reopened" | "unconfirmed" | null;
};

// ── Webhooks ────────────────────────────────────────────────────────

/** A webhook. `secret` is a masked hint, except in the answer to creating one. */
export type WebhookRow = Omit<Row<typeof webhooks>, "payloadTemplate"> & {
  // A text column; the routes store nothing else.
  payloadTemplate: "standard" | "raw";
};
/** A webhook of the list: also whether its last send was the test button. */
export type ListedWebhook = WebhookRow & { lastDeliveryTest: boolean };
export type WebhookDeliveryRow = Row<typeof webhookDeliveries>;
/** One page of GET /api/admin/webhooks/[id]/deliveries, newest first. */
export type WebhookDeliveryPage = {
  deliveries: WebhookDeliveryRow[];
  /** Every entry the filter matches, not only this page. */
  total: number;
  /** Pass as `cursor` for the next page; null on the last one. */
  nextCursor: string | null;
};

// ── Activities ──────────────────────────────────────────────────────

export type ResourceCategoryRow = Row<typeof resourceCategories>;
export type ResourceRow = Row<typeof resources>;
export type ResourceHoursRow = Row<typeof resourceOpeningHours>;

/** An activity of GET /api/admin/resources, with what the floor plan and the delete dialog need. */
export type ResourceListItem = ResourceRow & {
  floorStatus: "free" | "reserved" | "occupied" | "maintenance";
  /** Open and confirmed bookings that are not over yet. */
  comingBookings: number;
};

type ResourceBookingRow = Row<typeof resourceBookings>;

/** The guest on an activity booking: the name, with `guests.read` also address and phone. */
export type BookingGuest = { id: string; firstName: string; lastName: string; email?: string; phone?: string };

/** A booking of GET /api/admin/resource-bookings. */
export type ResourceBookingListItem = ResourceBookingRow & {
  resource: Pick<ResourceRow, "id" | "name" | "maxPartySize" | "isActive"> | null;
  guest: BookingGuest | null;
  /** Whether a mail can reach the guest. */
  guestHasEmail: boolean;
  payment?: PaymentBrief | null;
};

/** Answer of POST /api/admin/resource-bookings. */
export type CreatedResourceBooking = ResourceBookingListItem & {
  /** The time is outside the opening hours or off the booking grid. */
  warnings: { code: string; message: string }[];
  guestNotified: boolean;
};

/** Answer of PATCH /api/admin/resource-bookings/[id]. */
export type UpdatedResourceBooking = ResourceBookingRow & {
  guestNotified: boolean;
  /** `EVENT_WHOLE_HOUSE`: the booking now stands in a time an event takes the whole house. */
  warnings: { code: string; message: string }[];
};

// ── Events ──────────────────────────────────────────────────────────

export type EventRow = Row<typeof events>;
/** An event of GET /api/admin/events: sign-ups and the seats they take. */
export type EventListItem = EventRow & { signupCount: number; signupPersons: number };
/** With how it is paid, in the list of an event. */
export type EventSignupRow = Row<typeof eventSignups> & { payment?: PaymentBrief | null };

// ── Analytics ───────────────────────────────────────────────────────

/** Answer of GET /api/admin/analytics. */
export interface AnalyticsResponse {
  range: { from: string; to: string };
  totals: {
    reservations: number;
    covers: number;
    cancelled: number;
    noShow: number;
    avgPartySize: number;
    noShowRate: number;
    cancellationRate: number;
    avgLeadTimeHours: number;
  };
  daily: { date: string; reservations: number; covers: number; cancelled: number; noShow: number }[];
  sources: { source: string; count: number; covers: number }[];
  statuses: { status: string; count: number }[];
  hours: { hour: number; count: number; covers: number }[];
  dayOfWeek: { dow: number; count: number; covers: number }[];
  occasions: { occasion: string; count: number }[];
  partySizes: { size: number; count: number }[];
  topGuests: {
    guestId: string;
    firstName: string;
    lastName: string;
    visits: number;
    covers: number;
  }[];
  /** The role may not see guests: `topGuests` is empty on purpose. */
  guestsHidden?: boolean;
}

/** Answer of GET /api/admin/analytics/funnel. */
export interface FunnelResponse {
  range: { from: string; to: string };
  funnel: {
    view: number;
    date_selected: number;
    time_selected: number;
    submit_started: number;
    submit_succeeded: number;
    submit_failed: number;
  };
  totals: {
    sessions: number;
    conversions: number;
    failures: number;
    conversionRate: number;
    avgSessionSeconds: number;
  };
  daily: { date: string; sessions: number; conversions: number }[];
  requestedTimes: { time: string; count: number }[];
  requestedDates: { date: string; count: number }[];
  partySizes: { size: number; count: number }[];
  referrers: { referrer: string; sessions: number }[];
  devices: { bucket: string; sessions: number }[];
}

/** Answer of GET /api/admin/analytics/loyalty. Without a programme only `hasProgram` and `range`. */
export interface LoyaltyResponse {
  hasProgram: boolean;
  range: { from: string; to: string };
  program?: {
    id: string;
    slug: string;
    active: boolean;
    mode: "stamp" | "points";
    stampsRequired: number;
    pointsPerVisit: number;
    rewardTitle: string;
    unitNameSingular: string | null;
    unitNamePlural: string | null;
  };
  cards?: {
    total: number;
    active: number;
    blocked: number;
    expired: number;
    newInRange: number;
    totalPoints: number;
    totalStamps: number;
    totalRedeemed: number;
  };
  transactions?: {
    earn: { count: number; delta: number };
    redeem: { count: number; delta: number };
    adjust: { count: number; delta: number };
    expire: { count: number; delta: number };
  };
  daily?: {
    date: string;
    earn: number;
    redeem: number;
    earnDelta: number;
    redeemDelta: number;
  }[];
  topGuests?: {
    cardId: string;
    cardNumber: string;
    name: string;
    email: string | null;
    points: number;
    stamps: number;
    redeemed: number;
    lastUsedAt: string | null;
  }[];
  /** The role may not see guests: `topGuests` is empty on purpose. */
  guestsHidden?: boolean;
  rewards?: {
    id: string;
    title: string;
    kind: string;
    cost: number;
    active: boolean;
    maxRedemptions: number | null;
  }[];
  rewardRedemptions?: { title: string; count: number }[];
}

// ── Booking page ────────────────────────────────────────────────────

/** Answer of POST /api/booking/[slug]/reserve: what the guest may know about the new reservation. */
export type PublicReservation = Pick<ReservationRow, "id" | "status" | "date" | "partySize" | "durationMinutes"> & {
  time: string;
  guest: { firstName: string; lastName: string; email: string };
  /** The guest has to open the link in the mail first. */
  verificationRequired?: true;
  /** This booking exists already: how it stands was sent to its address. */
  repeated?: true;
  /** The table is held while the guest pays or leaves a card. */
  payment?: PaymentView;
};

// ── Account and platform ────────────────────────────────────────────

/** Answer of GET /api/platform/settings: the caller's own account. */
export type OwnAccount = Pick<
  Row<typeof users>,
  "id" | "firstName" | "lastName" | "email" | "role" | "orgId" | "createdAt" | "lastLoginAt"
> & {
  /** The new login address that still waits for its confirmation. */
  pendingEmail: { newEmail: string; requestedAt: string; expiresAt: string } | null;
};

/** The two-factor login of the own account: GET /api/platform/settings/two-factor. */
export type OwnTwoFactor = {
  /** false: the server has no TWO_FACTOR_KEY, nobody can set it up. */
  available: boolean;
  enabledAt: string | null;
  backupCodesLeft: number;
  requiredBy: "platform" | "organisation" | null;
  /** false: the account signed up with Google and has no password. */
  hasPassword: boolean;
  email: string;
};

/** Answer of PUT /api/platform/settings. */
export type UpdatedAccount = OwnAccount & {
  /** A link went to the new address; the login changes when it is opened. */
  emailChangeRequested?: true;
  /** false: the mail with the link could not be sent; the change waits all the same. */
  mailed?: boolean;
};

/** Answer of POST /api/platform/restaurants. */
export type CreatedRestaurant = RestaurantRow & {
  /** The owner account, when the restaurant was created with one. */
  owner: { userId: string; created: boolean; emailSent: boolean } | null;
};

/** An organisation of GET /api/platform/organisations. */
export type OrganisationListItem = Pick<
  Row<typeof organisations>,
  "id" | "name" | "plan" | "billingEmail" | "createdAt"
> & {
  countedThisMonth: number;
  restaurantCount: number;
  archivedCount: number;
  ownerCount: number;
  periodLabel: string;
  hasLiveSubscription: boolean;
};
