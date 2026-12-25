/**
 * What a webhook says: one explicit payload per event type.
 *
 * Until version 2 the `data` of an event was whatever database rows the call
 * site had at hand. That sent a loyalty card's QR token (the secret staff
 * scan to stamp and redeem), wallet ids, admin notes, a guest's internal
 * notes and no-show count to the receiver, and stored all of it in the
 * delivery log (findings MA-07, LF-03). Now every event has a shape that is
 * written down here, built by this file and by nothing else: a field that is
 * not listed below is not sent, whatever a call site passes in.
 *
 * Pure (no database, no Node imports): the admin's webhook page shows the
 * samples and the field lists, the tests check the shapes, and the help
 * article is checked against this file.
 *
 * Changing a payload: add fields freely. Removing or renaming one, or
 * changing what a field means, is a new `WEBHOOK_PAYLOAD_VERSION`, and the
 * change belongs in the help article "Webhook-Events".
 */

export const WEBHOOK_PAYLOAD_VERSION = 2;

export const WEBHOOK_EVENTS = [
  "reservation.created",
  "reservation.updated",
  "reservation.confirmed",
  "reservation.cancelled",
  "reservation.seated",
  "reservation.completed",
  "reservation.no_show",
  "guest.created",
  "guest.updated",
  "event_signup.created",
  "event_signup.updated",
  "event_signup.cancelled",
  "resource_booking.created",
  "resource_booking.updated",
  "resource_booking.cancelled",
  "waitlist.created",
  "waitlist.offered",
  "waitlist.booked",
  "waitlist.removed",
  "payment.card_saved",
  "payment.paid",
  "payment.collected",
  "payment.refunded",
  "payment.disputed",
  "voucher.sold",
  "voucher.redeemed",
  "voucher.undone",
  "voucher.paid_out",
  "loyalty.card.created",
  "loyalty.stamp.added",
  "loyalty.reward.redeemed",
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  "reservation.created": "Reservierung erstellt",
  "reservation.updated": "Reservierung aktualisiert",
  "reservation.confirmed": "Reservierung bestätigt",
  "reservation.cancelled": "Reservierung storniert",
  "reservation.seated": "Gast eingecheckt",
  "reservation.completed": "Reservierung abgeschlossen",
  "reservation.no_show": "Gast nicht erschienen",
  "guest.created": "Neuer Gast",
  "guest.updated": "Gast aktualisiert",
  "event_signup.created": "Anmeldung zur Veranstaltung",
  "event_signup.updated": "Anmeldung geändert",
  "event_signup.cancelled": "Anmeldung storniert",
  "resource_booking.created": "Aktivität gebucht",
  "resource_booking.updated": "Buchung einer Aktivität geändert",
  "resource_booking.cancelled": "Buchung einer Aktivität storniert",
  "waitlist.created": "Eintrag auf der Warteliste",
  "waitlist.offered": "Tisch von der Warteliste angeboten",
  "waitlist.booked": "Angebotener Tisch angenommen",
  "waitlist.removed": "Von der Warteliste genommen",
  "payment.card_saved": "Karte hinterlegt",
  "payment.paid": "Anzahlung, Veranstaltung oder Aktivität bezahlt",
  "payment.collected": "Gebühr eingezogen",
  "payment.refunded": "Betrag erstattet",
  "payment.disputed": "Zahlung bei der Bank beanstandet",
  "voucher.sold": "Gutschein verkauft",
  "voucher.redeemed": "Vom Gutschein eingelöst",
  "voucher.undone": "Einlösung zurückgenommen",
  "voucher.paid_out": "Gutschein ausgezahlt",
  "loyalty.card.created": "Treuekarte erstellt",
  "loyalty.stamp.added": "Stempel/Punkte vergeben",
  "loyalty.reward.redeemed": "Belohnung eingelöst",
};

// ── The shapes ────────────────────────────────────────────────────

export type WebhookReservation = {
  id: string;
  /** Counts the changes; the public API takes it back with a change. */
  revision: number;
  status: string;
  /** YYYY-MM-DD, the restaurant's day. */
  date: string;
  /** HH:MM, the restaurant's clock. */
  time: string;
  partySize: number;
  durationMinutes: number;
  /** Empty while no table is assigned. */
  tables: { id: string; name: string | null }[];
  /** online | phone | walkin | … : how the reservation came in. */
  source: string;
  occasion: string | null;
  /** What the guest asked for with this reservation. */
  notes: string | null;
  /** The restaurant's own questions on the booking form, as answered. */
  customFields: { label: string; value: string }[];
  createdAt: string | null;
  updatedAt: string | null;
};

export type WebhookGuest = {
  id: string;
  firstName: string;
  lastName: string;
  /** null when the restaurant has no address for the guest. */
  email: string | null;
  phone: string | null;
};

/** `guest.created` and `guest.updated` also say whether the guest may get advertising. */
export type WebhookGuestProfile = WebhookGuest & {
  marketingConsent: boolean;
  createdAt: string | null;
};

export type WebhookWaitlistEntry = {
  id: string;
  /** waiting | offered | booked */
  status: string;
  /** YYYY-MM-DD, the restaurant's day. */
  date: string;
  /** HH:MM: the earliest and the latest start the guest would take. */
  timeFrom: string;
  timeTo: string;
  partySize: number;
  createdAt: string | null;
};

export type WebhookLoyaltyCard = {
  id: string;
  cardNumber: string;
  guestId: string;
  programId: string;
  /** active | blocked | … */
  status: string;
  stamps: number;
  points: number;
  rewardsRedeemed: number;
  issuedAt: string | null;
  expiresAt: string | null;
};

export type WebhookEventSignup = {
  id: string;
  /** pending | confirmed | cancelled */
  status: string;
  partySize: number;
  notes: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type WebhookResourceBooking = {
  id: string;
  /** pending | confirmed | completed | no_show | cancelled */
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  partySize: number;
  priceCents: number;
  notes: string | null;
  source: string;
  /** The table reservation it was booked with. */
  reservationId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type WebhookPayment = {
  id: string;
  /** card: a card on file. deposit: money paid ahead. ticket: an event, an activity or a voucher, paid in full. */
  kind: string;
  /** open | secured | paid | expired | cancelled | released | skipped */
  status: string;
  /** Cents: the most the guest agreed to, what was paid, and what went back of it. */
  amount: number;
  paid: number;
  refunded: number;
  currency: string;
  /** What it is for: one of the four. */
  reservationId: string | null;
  signupId: string | null;
  bookingId: string | null;
  voucherId: string | null;
};

/** Without its code: whoever knows that can spend it. */
export type WebhookVoucher = {
  id: string;
  value: number;
  balance: number;
  soldBy: string;
  validUntil: string | null;
};

type CancelledBy = "guest" | "restaurant" | "expired";

export type WebhookData =
  | {
      signup: WebhookEventSignup;
      event: { id: string; title: string; startsAt: string | null; endsAt: string | null };
      /** A sign-up has its own contact data and no record in the guest list. */
      guest: Omit<WebhookGuest, "id">;
      cancelledBy?: CancelledBy;
    }
  | {
      booking: WebhookResourceBooking;
      resource: { id: string; name: string };
      guest: WebhookGuest | null;
      cancelledBy?: CancelledBy;
    }
  | {
      reservation: WebhookReservation;
      /** Without `email` and `phone` for an API key that may not look guests up. */
      guest: (Omit<WebhookGuest, "email" | "phone"> & Partial<WebhookGuest>) | null;
      cancelledBy?: CancelledBy;
    }
  | {
      entry: WebhookWaitlistEntry;
      /** Somebody on the list has no record in the guest list yet. Contact data as for a reservation. */
      guest: Omit<WebhookGuest, "id" | "email" | "phone"> & Partial<Pick<WebhookGuest, "email" | "phone">>;
      reservation?: WebhookReservation;
      removedBy?: "guest" | "restaurant";
    }
  | {
      payment: WebhookPayment;
      /** What this event is about, in cents: a refund can be a part of the payment. */
      amount: number;
      /** Who signed up for an event has no id: they are not in the guest list. */
      guest: WebhookGuest | Omit<WebhookGuest, "id"> | null;
    }
  | {
      voucher: WebhookVoucher;
      /** What was sold or redeemed, in cents. */
      amount: number;
    }
  | { guest: WebhookGuestProfile }
  | { card: WebhookLoyaltyCard; delta?: number; reward?: { id: string | null; title: string } };

/** Every field of every payload, for the reference in the admin and the help article. */
export const WEBHOOK_FIELDS = {
  reservation: {
    id: "Kennung der Reservierung",
    revision: "zählt die Änderungen an der Reservierung",
    status: "pending, confirmed, seated, completed, cancelled oder no_show",
    date: "Tag der Reservierung, JJJJ-MM-TT",
    time: "Uhrzeit, HH:MM",
    partySize: "Personenzahl",
    durationMinutes: "geplante Dauer in Minuten",
    tables: "zugewiesene Tische mit id und name; leer, solange kein Tisch zugewiesen ist",
    source: "wie die Reservierung entstand, zum Beispiel online, phone oder walkin",
    occasion: "Anlass, sonst null",
    notes: "Wünsche des Gastes zu dieser Reservierung, sonst null",
    customFields: "Antworten auf Ihre eigenen Fragen im Buchungsformular, je label und value",
    createdAt: "angelegt, ISO 8601",
    updatedAt: "zuletzt geändert, ISO 8601",
  },
  guest: {
    id: "Kennung des Gastes",
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail-Adresse, null wenn keine bekannt ist",
    phone: "Telefonnummer, null wenn keine bekannt ist",
  },
  guestProfile: {
    marketingConsent: "true, wenn der Gast Werbung zugestimmt hat",
    createdAt: "angelegt, ISO 8601",
  },
  signup: {
    id: "Kennung der Anmeldung",
    status: "pending, confirmed oder cancelled",
    partySize: "Personenzahl",
    notes: "Anmerkung des Gastes, sonst null",
    createdAt: "angelegt, ISO 8601",
    updatedAt: "zuletzt geändert, ISO 8601",
  },
  event: {
    id: "Kennung der Veranstaltung",
    title: "Titel",
    startsAt: "Beginn, ISO 8601",
    endsAt: "Ende, ISO 8601",
  },
  booking: {
    id: "Kennung der Buchung",
    status: "pending, confirmed, completed, no_show oder cancelled",
    startsAt: "Beginn, ISO 8601",
    endsAt: "Ende, ISO 8601",
    partySize: "Personenzahl",
    priceCents: "Preis in Cent, 0 wenn sie nichts kostet",
    notes: "Anmerkung des Gastes, sonst null",
    source: "wie die Buchung entstand, zum Beispiel online oder phone",
    reservationId: "Kennung der Tischreservierung dazu, sonst null",
    createdAt: "angelegt, ISO 8601",
    updatedAt: "zuletzt geändert, ISO 8601",
  },
  resource: {
    id: "Kennung der Aktivität",
    name: "Name der Aktivität",
  },
  entry: {
    id: "Kennung des Eintrags",
    status: "waiting, offered oder booked",
    date: "Tag, JJJJ-MM-TT",
    timeFrom: "früheste Uhrzeit, HH:MM",
    timeTo: "späteste Uhrzeit, HH:MM",
    partySize: "Personenzahl",
    createdAt: "eingetragen, ISO 8601",
  },
  payment: {
    id: "Kennung der Zahlung",
    kind: "card für eine hinterlegte Karte, deposit für eine Anzahlung, ticket für eine bezahlte Veranstaltung, eine Aktivität oder einen Gutschein",
    status: "secured (Karte hinterlegt), paid (bezahlt), released (Karte gelöscht), cancelled oder expired",
    amount: "vereinbarter Höchstbetrag in Cent",
    paid: "davon bezahlt, in Cent",
    refunded: "davon erstattet oder auf dem Weg zurück, in Cent",
    currency: "eur",
    reservationId: "Kennung der Reservierung, sonst null",
    signupId: "Kennung der Anmeldung zu einer Veranstaltung, sonst null",
    bookingId: "Kennung der Buchung einer Aktivität, sonst null",
    voucherId: "Kennung des Gutscheins, sonst null",
  },
  voucher: {
    id: "Kennung des Gutscheins",
    value: "verkaufter Wert in Cent",
    balance: "was noch darauf ist, in Cent",
    soldBy: "online oder counter (im Restaurant)",
    validUntil: "gültig bis, JJJJ-MM-TT",
  },
  card: {
    id: "Kennung der Karte",
    cardNumber: "Kartennummer, wie sie auf der Karte steht",
    guestId: "Kennung des Gastes",
    programId: "Kennung des Treueprogramms",
    status: "active oder blocked",
    stamps: "Stempel auf der Karte",
    points: "Punkte auf der Karte",
    rewardsRedeemed: "bisher eingelöste Belohnungen",
    issuedAt: "ausgestellt, ISO 8601",
    expiresAt: "Ablauf, ISO 8601, sonst null",
  },
} as const;

// ── From rows to payloads ─────────────────────────────────────────

type Row = Record<string, unknown>;

const PLACEHOLDER_EMAIL = /@platzeo\.invalid$/i;

function isRow(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : value;
}

function int(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === "string" && value !== "") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/** "16:00:00" → "16:00", as the API gives times. */
function clock(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 5) : "";
}

/** Ids of the tables a reservation row holds, the main one first. */
export function reservationTableIds(row: Row): string[] {
  const combined = Array.isArray(row.combinedTableIds) ? row.combinedTableIds : [];
  const ids = [row.tableId, ...combined].filter((id): id is string => typeof id === "string" && id !== "");
  return [...new Set(ids)];
}

export function reservationPayload(row: Row, tableNames: ReadonlyMap<string, string> = new Map()): WebhookReservation {
  const fields = Array.isArray(row.customFields) ? row.customFields : [];
  return {
    id: String(row.id ?? ""),
    revision: int(row.revision) || 1,
    status: String(row.status ?? ""),
    date: String(row.date ?? ""),
    time: clock(row.time),
    partySize: int(row.partySize),
    durationMinutes: int(row.durationMinutes),
    tables: reservationTableIds(row).map((id) => ({ id, name: tableNames.get(id) ?? null })),
    source: String(row.source ?? ""),
    occasion: text(row.occasion),
    notes: text(row.notes),
    customFields: fields
      .filter(isRow)
      .map((f) => ({ label: String(f.label ?? ""), value: String(f.value ?? "") }))
      .filter((f) => f.label !== "" && f.value !== ""),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * The guest of a reservation. null for the rows that are not a person: the
 * shared walk-in row and a deleted guest (both have an address under
 * platzeo.invalid and no last name of their own). A guest who is known by
 * phone only keeps the name and gets `email: null`.
 */
export function guestPayload(row: Row | null | undefined): WebhookGuest | null {
  if (!isRow(row)) return null;
  const email = typeof row.email === "string" ? row.email : "";
  const placeholder = PLACEHOLDER_EMAIL.test(email);
  if (placeholder && /^(walk-in|geloeschter-gast)@/i.test(email)) return null;
  return {
    id: String(row.id ?? ""),
    firstName: String(row.firstName ?? ""),
    lastName: String(row.lastName ?? ""),
    email: placeholder || email === "" ? null : email,
    phone: text(row.phone),
  };
}

export function guestProfilePayload(row: Row): WebhookGuestProfile {
  const base = guestPayload(row) ?? {
    id: String(row.id ?? ""),
    firstName: String(row.firstName ?? ""),
    lastName: String(row.lastName ?? ""),
    email: null,
    phone: null,
  };
  return { ...base, marketingConsent: row.marketingConsent === true, createdAt: iso(row.createdAt) };
}

export function cardPayload(row: Row): WebhookLoyaltyCard {
  return {
    id: String(row.id ?? ""),
    cardNumber: String(row.cardNumber ?? ""),
    guestId: String(row.guestId ?? ""),
    programId: String(row.programId ?? ""),
    status: String(row.status ?? ""),
    stamps: int(row.stampCount),
    points: int(row.pointsBalance),
    rewardsRedeemed: int(row.redeemedCount),
    issuedAt: iso(row.issuedAt),
    expiresAt: iso(row.expiresAt),
  };
}

function signupPayload(row: Row): WebhookEventSignup {
  return {
    id: String(row.id ?? ""),
    status: String(row.status ?? ""),
    partySize: int(row.partySize),
    notes: text(row.notes),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function bookingPayload(row: Row): WebhookResourceBooking {
  return {
    id: String(row.id ?? ""),
    status: String(row.status ?? ""),
    startsAt: iso(row.startsAt),
    endsAt: iso(row.endsAt),
    partySize: int(row.partySize),
    priceCents: int(row.priceCents),
    notes: text(row.notes),
    source: String(row.source ?? ""),
    reservationId: text(row.linkedReservationId),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/** Who signs up for an event is not in the guest list. */
function paymentGuest(row: Row | null): WebhookGuest | Omit<WebhookGuest, "id"> | null {
  const guest = guestPayload(row);
  if (!guest || guest.id) return guest;
  const { id: _none, ...person } = guest;
  void _none;
  return person;
}

function paymentPayload(row: Row): WebhookPayment {
  return {
    id: String(row.id ?? ""),
    kind: String(row.kind ?? ""),
    status: String(row.status ?? ""),
    amount: int(row.amount),
    paid: int(row.paid),
    refunded: int(row.refunded),
    currency: String(row.currency ?? "eur"),
    reservationId: row.subjectType === "reservation" ? text(row.subjectId) : null,
    signupId: row.subjectType === "signup" ? text(row.subjectId) : null,
    bookingId: row.subjectType === "activity" ? text(row.subjectId) : null,
    voucherId: row.subjectType === "voucher" ? text(row.subjectId) : null,
  };
}

const CANCELLED_BY: Record<string, CancelledBy> = {
  guest_self_service: "guest",
  verification_expired: "expired",
};

/**
 * The `data` of an event, from what the call site handed to
 * dispatchWebhook(). `lookups` are the rows the dispatcher read in addition:
 * the guest when the call site did not pass one, and the names of the tables.
 */
export function webhookData(
  event: WebhookEvent,
  raw: Row,
  lookups: { guest?: Row | null; tableNames?: ReadonlyMap<string, string> } = {},
): WebhookData {
  const cancelled = event.endsWith(".cancelled")
    ? { cancelledBy: CANCELLED_BY[String(raw.source ?? "")] ?? ("restaurant" as const) }
    : {};
  if (event.startsWith("reservation.")) {
    const reservation = isRow(raw.reservation) ? raw.reservation : {};
    const guest = isRow(raw.guest) ? raw.guest : (lookups.guest ?? null);
    return {
      reservation: reservationPayload(reservation, lookups.tableNames),
      guest: guestPayload(guest),
      ...cancelled,
    };
  }
  if (event.startsWith("event_signup.")) {
    const signup = isRow(raw.signup) ? raw.signup : {};
    const of = isRow(raw.event) ? raw.event : {};
    const { id: _none, ...guest } = guestPayload(signup) ?? { id: "", firstName: "", lastName: "", email: null, phone: null };
    void _none;
    return {
      signup: signupPayload(signup),
      event: { id: String(of.id ?? ""), title: String(of.title ?? ""), startsAt: iso(of.startsAt), endsAt: iso(of.endsAt) },
      guest,
      ...cancelled,
    };
  }
  if (event.startsWith("resource_booking.")) {
    const resource = isRow(raw.resource) ? raw.resource : {};
    return {
      booking: bookingPayload(isRow(raw.booking) ? raw.booking : {}),
      resource: { id: String(resource.id ?? ""), name: String(resource.name ?? "") },
      guest: guestPayload(isRow(raw.guest) ? raw.guest : null),
      ...cancelled,
    };
  }
  if (event.startsWith("waitlist.")) {
    const entry = isRow(raw.entry) ? raw.entry : {};
    return {
      entry: {
        id: String(entry.id ?? ""),
        status: String(entry.status ?? ""),
        date: String(entry.date ?? ""),
        timeFrom: clock(entry.timeFrom),
        timeTo: clock(entry.timeTo),
        partySize: int(entry.partySize),
        createdAt: iso(entry.createdAt),
      },
      guest: {
        firstName: String(entry.firstName ?? ""),
        lastName: String(entry.lastName ?? ""),
        email: text(entry.email),
        phone: text(entry.phone),
      },
      ...(isRow(raw.reservation) ? { reservation: reservationPayload(raw.reservation, lookups.tableNames) } : {}),
      ...(event === "waitlist.removed"
        ? { removedBy: raw.removedBy === "guest" ? ("guest" as const) : ("restaurant" as const) }
        : {}),
    };
  }
  if (event.startsWith("payment.")) {
    return {
      payment: paymentPayload(isRow(raw.payment) ? raw.payment : {}),
      amount: int(raw.amount),
      guest: paymentGuest(isRow(raw.guest) ? raw.guest : null),
    };
  }
  if (event.startsWith("voucher.")) {
    const voucher = isRow(raw.voucher) ? raw.voucher : {};
    return {
      voucher: {
        id: String(voucher.id ?? ""),
        value: int(voucher.value),
        balance: int(raw.balance),
        soldBy: String(voucher.soldBy ?? ""),
        validUntil: text(voucher.validUntil),
      },
      amount: int(raw.amount),
    };
  }
  if (event.startsWith("guest.")) {
    return { guest: guestProfilePayload(isRow(raw.guest) ? raw.guest : {}) };
  }
  const reward = isRow(raw.reward) ? raw.reward : null;
  return {
    card: cardPayload(isRow(raw.card) ? raw.card : {}),
    ...(event === "loyalty.card.created" ? {} : { delta: int(raw.delta) }),
    ...(event === "loyalty.reward.redeemed" && reward
      ? // The reward of a stamp programme is a line of the programme, not a
        // row of its own: it has a title and no id.
        { reward: { id: reward.id == null || reward.id === "" ? null : String(reward.id), title: String(reward.title ?? "") } }
      : {}),
  };
}

/** What an API key needs to be told of an event: at least the right to read the same thing. */
export function permissionForEvent(event: WebhookEvent): "api.reservations.read" | "api.guests.read" {
  return event.startsWith("reservation.") || event.startsWith("waitlist.") ? "api.reservations.read" : "api.guests.read";
}

/**
 * A reservation as somebody sees it who may not look guests up: the name,
 * but no contact data, and nothing the guest wrote (allergies, for one).
 */
export function withoutGuestDetails<R extends Pick<WebhookReservation, "occasion" | "notes" | "customFields">>(seen: {
  reservation: R;
  guest: WebhookGuest | null;
}): { reservation: R; guest: Pick<WebhookGuest, "id" | "firstName" | "lastName"> | null } {
  const { guest } = seen;
  return {
    reservation: { ...seen.reservation, occasion: null, notes: null, customFields: [] },
    guest: guest && { id: guest.id, firstName: guest.firstName, lastName: guest.lastName },
  };
}

/** The data of an event for a webhook whose key may not look guests up. */
export function withoutContactData(data: WebhookData): WebhookData {
  if ("entry" in data) {
    const { firstName, lastName } = data.guest;
    return {
      ...data,
      guest: { firstName, lastName },
      ...(data.reservation ? { reservation: withoutGuestDetails({ reservation: data.reservation, guest: null }).reservation } : {}),
    };
  }
  if (!("reservation" in data)) return data;
  return { ...data, ...withoutGuestDetails({ reservation: data.reservation, guest: data.guest as WebhookGuest | null }) };
}

/** The body of a delivery in the standard format. */
export function webhookEnvelope(args: {
  id: string;
  event: WebhookEvent;
  /** Seconds since 1970: when the event happened. */
  timestamp: number;
  restaurantId: string;
  data: WebhookData;
  test?: boolean;
}): Record<string, unknown> {
  return {
    id: args.id,
    event: args.event,
    version: WEBHOOK_PAYLOAD_VERSION,
    timestamp: args.timestamp,
    restaurantId: args.restaurantId,
    ...(args.test ? { test: true } : {}),
    data: args.data,
  };
}

// ── Which events an action sends, and in which order ──────────────

export const STATUS_EVENTS: Record<string, WebhookEvent> = {
  confirmed: "reservation.confirmed",
  cancelled: "reservation.cancelled",
  seated: "reservation.seated",
  completed: "reservation.completed",
  no_show: "reservation.no_show",
};
const STATUS_EVENT_NAMES = new Set<string>(Object.values(STATUS_EVENTS));

/** Lower goes first. */
const EVENT_ORDER: Record<WebhookEvent, number> = {
  "guest.created": 0,
  "guest.updated": 1,
  "waitlist.created": 1,
  "waitlist.offered": 1,
  "waitlist.booked": 1,
  "waitlist.removed": 1,
  "reservation.created": 2,
  "reservation.updated": 3,
  "reservation.confirmed": 4,
  "reservation.seated": 4,
  "reservation.completed": 4,
  "reservation.no_show": 4,
  "reservation.cancelled": 4,
  "event_signup.created": 2,
  "event_signup.updated": 3,
  "event_signup.cancelled": 4,
  "resource_booking.created": 2,
  "resource_booking.updated": 3,
  "resource_booking.cancelled": 4,
  "payment.card_saved": 5,
  "payment.paid": 5,
  "payment.collected": 5,
  "payment.refunded": 5,
  "payment.disputed": 5,
  "voucher.sold": 5,
  "voucher.redeemed": 6,
  "voucher.undone": 7,
  "voucher.paid_out": 7,
  "loyalty.card.created": 5,
  "loyalty.stamp.added": 6,
  "loyalty.reward.redeemed": 7,
};

export type QueuedWebhookEvent = { event: WebhookEvent; data: Row };

function reservationIdOf(item: QueuedWebhookEvent): string | null {
  const reservation = item.data.reservation;
  return isRow(reservation) && typeof reservation.id === "string" ? reservation.id : null;
}

/**
 * The events of one action, as they are sent. The rules a receiver can rely
 * on:
 *
 *  1. One event per change of status. A reservation that changes its status
 *     sends the event of the new status (`reservation.confirmed`, `.seated`,
 *     `.completed`, `.no_show`, `.cancelled`) and no `reservation.updated`
 *     next to it. `reservation.updated` stands for everything else: day,
 *     time, party, table, notes (and a status without an event of its own).
 *  2. A reservation that starts in a status with an event sends that event
 *     right after `reservation.created`: an online booking that is confirmed
 *     at once, a reservation staff enter as confirmed, a walk-in that is
 *     seated. So "every confirmed reservation" is one subscription.
 *  3. The order: the guest before the reservation, `created` before the
 *     status. Events of the same kind keep the order they happened in.
 *
 * Call sites dispatch what happened, one call per event; this function is
 * where the rules are applied, so they hold for every call site.
 */
export function orderWebhookEvents(items: readonly QueuedWebhookEvent[]): QueuedWebhookEvent[] {
  const statusFor = new Set<string>();
  for (const item of items) {
    const id = reservationIdOf(item);
    if (id && STATUS_EVENT_NAMES.has(item.event)) statusFor.add(`${id}:${item.event}`);
  }
  const hasStatusEvent = (id: string) => [...statusFor].some((key) => key.startsWith(`${id}:`));

  const out: (QueuedWebhookEvent & { index: number })[] = [];
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const id = reservationIdOf(item);
    // Rule 1.
    if (item.event === "reservation.updated" && id && hasStatusEvent(id)) return;
    // The same event for the same reservation twice in one action is one event.
    if (id) {
      const key = `${id}:${item.event}`;
      if (seen.has(key)) return;
      seen.add(key);
    }
    out.push({ ...item, index });
    // Rule 2.
    if (item.event === "reservation.created" && id) {
      const reservation = item.data.reservation as Row;
      const initial = STATUS_EVENTS[String(reservation.status ?? "")];
      if (initial && !statusFor.has(`${id}:${initial}`)) {
        out.push({ event: initial, data: item.data, index });
        seen.add(`${id}:${initial}`);
      }
    }
  });
  return out
    .sort((a, b) => EVENT_ORDER[a.event] - EVENT_ORDER[b.event] || a.index - b.index)
    .map(({ event, data }) => ({ event, data }));
}

// ── Samples ───────────────────────────────────────────────────────
// Made-up rows that go through the same functions as real ones, so the test
// delivery, the preview in the admin and the documentation cannot show a
// shape that no real event has. The rows carry the fields that must NOT come
// out the other end on purpose.

const SAMPLE_TABLE = "5f0c2f6e-9d1b-4c1e-8a57-2b1f0c3d4e5f";
const SAMPLE_TABLE_NAMES = new Map([[SAMPLE_TABLE, "Tisch 4"]]);

const SAMPLE_GUEST: Row = {
  id: "0d9c8b7a-6f5e-4d3c-9b2a-1f0e9d8c7b6a",
  restaurantId: "9b206577-1a4b-4497-9378-48b66f49c18c",
  firstName: "Anna",
  lastName: "Beispiel",
  email: "anna.beispiel@example.com",
  phone: "+49 30 1234567",
  notes: "intern",
  marketingConsent: false,
  noShowCount: 1,
  accountId: null,
  createdAt: "2026-03-02T09:15:00.000Z",
  updatedAt: "2026-04-15T14:30:00.000Z",
};

const SAMPLE_RESERVATION: Row = {
  id: "3a4b5c6d-7e8f-4a1b-9c2d-3e4f5a6b7c8d",
  revision: 1,
  restaurantId: "9b206577-1a4b-4497-9378-48b66f49c18c",
  guestId: SAMPLE_GUEST.id,
  tableId: SAMPLE_TABLE,
  combinedTableIds: [],
  date: "2026-04-20",
  time: "19:30:00",
  partySize: 4,
  durationMinutes: 120,
  status: "confirmed",
  occasion: "Geburtstag",
  notes: "Bitte ein Tisch am Fenster.",
  customFields: [{ id: "f1", label: "Kinderstuhl", value: "Ja" }],
  source: "online",
  reminderSentAt: null,
  createdAt: "2026-04-15T14:30:00.000Z",
  updatedAt: "2026-04-15T14:30:00.000Z",
};

const SAMPLE_WAITLIST_ENTRY: Row = {
  id: "1f2e3d4c-5b6a-4798-8a9b-0c1d2e3f4a5b",
  date: "2026-04-20",
  timeFrom: "19:00:00",
  timeTo: "20:30:00",
  partySize: 4,
  firstName: "Anna",
  lastName: "Beispiel",
  email: "anna.beispiel@example.com",
  phone: "+49 30 1234567",
  createdAt: "2026-04-15T14:30:00.000Z",
};

const SAMPLE_CARD: Row = {
  id: "7c6b5a49-3827-4615-a0b9-c8d7e6f5a4b3",
  programId: "2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b",
  guestId: SAMPLE_GUEST.id,
  accountId: null,
  cardNumber: "PLZ-4821-7730",
  qrToken: "never-sent",
  stampCount: 7,
  pointsBalance: 0,
  redeemedCount: 1,
  status: "active",
  appleSerialNumber: "never-sent",
  googleObjectId: "never-sent",
  adminNotes: "never-sent",
  issuedAt: "2026-03-02T09:15:00.000Z",
  expiresAt: null,
};

const SAMPLE_SIGNUP: Row = {
  ...SAMPLE_GUEST,
  id: "8e7d6c5b-4a39-4281-9706-f5e4d3c2b1a0",
  partySize: 2,
  notes: "Eine Person isst vegetarisch.",
  createdAt: "2026-04-15T14:30:00.000Z",
  updatedAt: "2026-04-15T14:30:00.000Z",
};

const SAMPLE_EVENT: Row = {
  id: "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a",
  title: "Weinprobe",
  startsAt: "2026-05-08T17:00:00.000Z",
  endsAt: "2026-05-08T21:00:00.000Z",
};

const SAMPLE_BOOKING: Row = {
  id: "1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7081",
  startsAt: "2026-04-20T18:00:00.000Z",
  endsAt: "2026-04-20T19:00:00.000Z",
  partySize: 4,
  priceCents: 1200,
  notes: null,
  source: "online",
  linkedReservationId: SAMPLE_RESERVATION.id,
  createdAt: "2026-04-15T14:30:00.000Z",
  updatedAt: "2026-04-15T14:30:00.000Z",
};

const SAMPLE_RESOURCE: Row = { id: "2c3d4e5f-6071-4829-8b3c-4d5e6f708192", name: "Billardtisch" };

const SAMPLE_PAYMENT: Row = {
  id: "4d5e6f70-8192-4a3b-8c4d-5e6f70819203",
  kind: "deposit",
  status: "paid",
  subjectType: "reservation",
  subjectId: SAMPLE_RESERVATION.id,
  amount: 8000,
  paid: 8000,
  refunded: 0,
  currency: "eur",
  browserKeyHash: "never-sent",
  stripeCustomerId: "never-sent",
  stripePaymentMethodId: "never-sent",
};

const SAMPLE_VOUCHER: Row = {
  id: "5e6f7081-92a3-4b4c-9d5e-6f7081920314",
  code: "never-sent",
  value: 10000,
  soldBy: "online",
  validUntil: "2029-12-31",
  buyerEmail: "never-sent",
};

const SAMPLE_STATUS: Partial<Record<WebhookEvent, string>> = {
  "reservation.created": "confirmed",
  "reservation.updated": "confirmed",
  "reservation.confirmed": "confirmed",
  "reservation.cancelled": "cancelled",
  "reservation.seated": "seated",
  "reservation.completed": "completed",
  "reservation.no_show": "no_show",
};

/** The `data` of a realistic example of `event`. */
export function sampleWebhookData(event: WebhookEvent): WebhookData {
  if (event.startsWith("reservation.")) {
    return webhookData(
      event,
      {
        reservation: { ...SAMPLE_RESERVATION, status: SAMPLE_STATUS[event] },
        guest: SAMPLE_GUEST,
        ...(event === "reservation.cancelled" ? { source: "guest_self_service" } : {}),
      },
      { tableNames: SAMPLE_TABLE_NAMES },
    );
  }
  if (event.startsWith("waitlist.")) {
    const status = event === "waitlist.offered" ? "offered" : event === "waitlist.booked" ? "booked" : "waiting";
    const reservation = { ...SAMPLE_RESERVATION, status: status === "booked" ? "confirmed" : "pending" };
    return webhookData(
      event,
      { entry: { ...SAMPLE_WAITLIST_ENTRY, status }, removedBy: "guest", ...(status === "waiting" ? {} : { reservation }) },
      { tableNames: SAMPLE_TABLE_NAMES },
    );
  }
  if (event.startsWith("guest.")) return webhookData(event, { guest: SAMPLE_GUEST });
  if (event.startsWith("payment.")) {
    const card = event === "payment.card_saved" || event === "payment.collected";
    const payment = {
      ...SAMPLE_PAYMENT,
      ...(card ? { kind: "card" } : {}),
      ...(event === "payment.card_saved" ? { status: "secured", paid: 0 } : {}),
      ...(event === "payment.refunded" ? { refunded: 8000 } : {}),
    };
    return webhookData(event, { payment, amount: 8000, guest: SAMPLE_GUEST });
  }
  if (event.startsWith("voucher.")) {
    const [balance, amount] = event === "voucher.sold" || event === "voucher.undone" ? [10000, event === "voucher.sold" ? 10000 : 6350] : event === "voucher.paid_out" ? [0, 3650] : [3650, 6350];
    return webhookData(event, { voucher: SAMPLE_VOUCHER, balance, amount });
  }
  const status = event.endsWith(".cancelled") ? "cancelled" : "confirmed";
  if (event.startsWith("event_signup.")) {
    return webhookData(event, { signup: { ...SAMPLE_SIGNUP, status }, event: SAMPLE_EVENT, source: "guest_self_service" });
  }
  if (event.startsWith("resource_booking.")) {
    return webhookData(event, {
      booking: { ...SAMPLE_BOOKING, status },
      resource: SAMPLE_RESOURCE,
      guest: SAMPLE_GUEST,
      source: "guest_self_service",
    });
  }
  if (event === "loyalty.card.created") return webhookData(event, { card: { ...SAMPLE_CARD, stampCount: 0, redeemedCount: 0 } });
  if (event === "loyalty.stamp.added") return webhookData(event, { card: SAMPLE_CARD, delta: 1 });
  return webhookData(event, {
    card: { ...SAMPLE_CARD, stampCount: 0, redeemedCount: 2 },
    delta: -10,
    reward: { id: "6b5a4938-2716-4504-b9a8-d7c6e5f4a3b2", title: "Gratis Kaffee" },
  });
}

/** The event the test button sends for a webhook: the first one it listens to. */
export function testEventFor(subscribed: readonly string[]): WebhookEvent {
  return WEBHOOK_EVENTS.find((event) => subscribed.includes(event)) ?? "reservation.created";
}
