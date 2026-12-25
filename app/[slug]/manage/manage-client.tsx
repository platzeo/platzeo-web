"use client";

// Client half of /[slug]/manage: loads the booking behind the e-mailed
// token (a table reservation, an activity booking or an event sign-up),
// shows it and offers to change it, to cancel it and to answer the reminder.
// Colours come exclusively from the
// booking CSS variables set by the server page (page.tsx) so the restaurant's
// theme (light / dark / auto, primary colour, font, corner radius, custom
// CSS) applies here exactly as on the booking page.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { CalendarLinks } from "@/components/booking/calendar-links";
import { DetailRow } from "@/components/booking/detail-row";
import { useStepFocus } from "@/components/booking/use-step-focus";
import { guestTexts } from "@/components/booking/guest-texts";
import { PartySizePicker } from "@/components/booking/pickers";
import { calendarLinks } from "@/lib/calendar-file";
import { TicketCode } from "@/components/booking/payment/ticket-code";
import type { ManagePayment } from "@/lib/payments/manage";
import type { GuestTicket } from "@/lib/tickets/manage";
import { ChangeForm } from "./change-form";
import { LostLink } from "./lost-link";
import {
  getBookingStrings,
  translateBookingError,
  type BookingLang,
} from "@/lib/booking-i18n";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { eventPriceLine, formatEventTimes } from "@/components/booking/event-format";

export interface ManageRestaurantInfo {
  /** The restaurant's name (the page's headline may be its own text). */
  name: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
}

export type ManageKind = "reservation" | "resource" | "event";

/** Query parameter of the API for each kind (lib/manage-links.ts). */
const TOKEN_PARAM: Record<ManageKind, string> = {
  reservation: "token",
  resource: "resource_token",
  event: "event_token",
};

interface ManageClientProps {
  slug: string;
  kind: ManageKind;
  token: string | null;
  lang: BookingLang;
  /** The language the link carried (`?lang=`), null when it followed the restaurant. */
  linkLang: BookingLang | null;
  /** Opened with "Wir kommen" of the reminder. */
  askComing?: boolean;
  restaurant: ManageRestaurantInfo;
}

interface ManageData {
  kind?: ManageKind;
  reservation?: {
    id: string;
    date: string;
    time: string;
    partySize: number;
    durationMinutes: number;
    status: string;
    /** Cancelled because the restaurant turned the request down. */
    declined?: boolean;
    revision: number;
    /** The guest answered the reminder. */
    coming: boolean;
    occasion: string | null;
    notes: string | null;
    customFields?: { label: string; value: string }[] | null;
  };
  /** An activity booking. */
  booking?: {
    id: string;
    resourceName: string;
    date: string;
    time: string;
    endTime: string;
    partySize: number;
    status: string;
    notes: string | null;
    priceCents: number | null;
    cancellationHours: number | null;
  };
  /** An event sign-up. */
  signup?: {
    id: string;
    eventTitle: string;
    date: string;
    time: string;
    /** Start and end as instants; absent in answers of an older server. */
    startsAt?: string;
    endsAt?: string;
    partySize: number;
    status: string;
    notes: string | null;
    priceCents: number | null;
  };
  guest: { firstName: string } | null;
  table?: { name: string } | null;
  /** The guest may still cancel online (the server decides, see cancelRefusal). */
  canCancel?: boolean;
  /** The card or the deposit of a reservation, in sentences (lib/payments/manage.ts). */
  payment?: ManagePayment | null;
  /** What was paid for a sign-up or an activity, and the code for the door (lib/tickets/manage.ts). */
  ticket?: GuestTicket | null;
  /** Whether a reservation can be changed online, and what the guest asked for. */
  change?: {
    allowed: boolean;
    refusal: string | null;
    request: { date: string; time: string; partySize: number } | null;
  };
  restaurant?: { groupMax?: number | null; minPartySize?: number; maxPartySize?: number; maxAdvanceDays?: number; guestChangeHours?: number };
}

/** What the page shows, whatever kind of booking it is. */
interface ManageView {
  status: string;
  /** A request the restaurant turned down; only a table reservation can be one. */
  declined?: boolean;
  /** Activity or event name; a table reservation has none. */
  subject: { label: string; value: string } | null;
  date: string;
  time: string;
  /** The time as it is shown, where `time` plus "Uhr" would not do (an event with its end). */
  timeText?: string;
  /** "49,90 € pro Person, zahlbar vor Ort" for an event with a price. */
  price?: string | null;
  partySize: number;
  occasion: string | null;
  notes: string | null;
  customFields: { label: string; value: string }[];
  cancellationHours: number | null;
}

/** The sentences about money, whatever it was paid for. */
const moneyOf = (data: ManageData): ManagePayment | null => data.payment ?? data.ticket ?? null;

function viewOf(data: ManageData, s: { activity: string; event: string }, lang: BookingLang): ManageView | null {
  if (data.booking) {
    const b = data.booking;
    return {
      status: b.status,
      subject: { label: s.activity, value: b.resourceName },
      date: b.date,
      time: `${b.time}–${b.endTime}`,
      partySize: b.partySize,
      occasion: null,
      notes: b.notes,
      customFields: [],
      cancellationHours: b.cancellationHours,
    };
  }
  if (data.signup) {
    const e = data.signup;
    return {
      status: e.status,
      subject: { label: s.event, value: e.eventTitle },
      date: e.date,
      time: e.time,
      // With the end, as on the card and in the mail (V2G-501).
      timeText: e.startsAt && e.endsAt ? formatEventTimes(e.startsAt, e.endsAt, lang) : undefined,
      price: data.ticket ? null : eventPriceLine(e.priceCents, lang, "commitment"),
      partySize: e.partySize,
      occasion: null,
      notes: e.notes,
      customFields: [],
      cancellationHours: null,
    };
  }
  if (data.reservation) {
    const r = data.reservation;
    return {
      status: r.status,
      declined: r.status === "cancelled" && r.declined === true,
      subject: null,
      date: r.date,
      // The database returns "17:00:00"; a guest reads "17:00".
      time: r.time.slice(0, 5),
      partySize: r.partySize,
      occasion: r.occasion,
      notes: r.notes,
      customFields: (r.customFields ?? []).filter(
        (f) => f && typeof f.value === "string" && f.value.trim() !== "",
      ),
      cancellationHours: null,
    };
  }
  return null;
}

type StatusKey = "confirmed" | "pending" | "seated" | "completed" | "cancelled" | "no_show";

const STATUS_COLORS: Record<StatusKey, string> = {
  confirmed: "var(--color-status-confirmed)",
  pending: "var(--color-status-pending)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

// Page-specific strings; everything that exists in lib/booking-i18n
// (summary labels, "Person(en)", "Uhr", "Weitere Reservierung") is taken
// from there so the wording stays identical to the booking page.
const STRINGS = {
  de: {
    loading: "Wird geladen…",
    otherRestaurant:
      "Dieser Link gehört nicht zu diesem Restaurant. Bitte öffnen Sie ihn genau so, wie er in Ihrer E-Mail steht.",
    invalidTitle: "Link ungültig",
    failedTitle: "Das hat nicht geklappt",
    retry: "Erneut versuchen",
    details: {
      reservation: "Reservierungsdetails",
      resource: "Buchungsdetails",
      event: "Ihre Anmeldung",
    } satisfies Record<ManageKind, string>,
    activity: "Aktivität",
    event: "Veranstaltung",
    price: "Preis",
    paid: "Bezahlt",
    pay: (isTicket: boolean) => (isTicket ? "Jetzt bezahlen" : "Reservierung abschließen"),
    fewer: "Es kommen weniger",
    fewerTitle: "Wie viele kommen?",
    fewerBack: (perPerson: string) => `Für jede Person, die nicht kommt, erhalten Sie ${perPerson} zurück.`,
    fewerLate: "Die Frist für eine Erstattung ist vorbei, bezahlte Plätze werden nicht erstattet.",
    fewerDone: "Ihre Anmeldung ist geändert.",
    fewerSave: "Speichern",
    backToBooking: "Zur Buchungsseite",
    tooLate: (hours: number | null) =>
      hours && hours > 0
        ? `Eine Stornierung ist online nur bis ${hours} ${hours === 1 ? "Stunde" : "Stunden"} vor dem Termin möglich. Bitte rufen Sie das Restaurant an.`
        : "Eine Stornierung ist online nicht mehr möglich. Bitte rufen Sie das Restaurant an.",
    restaurant: "Restaurant",
    status: {
      confirmed: "Bestätigt",
      pending: "Noch nicht bestätigt",
      seated: "Vor Ort",
      completed: "Abgeschlossen",
      cancelled: "Storniert",
      no_show: "Nicht erschienen",
    } satisfies Record<StatusKey, string>,
    declined: "Anfrage abgelehnt",
    declinedBody:
      "Das Restaurant konnte Ihre Anfrage für diesen Termin leider nicht annehmen. Es wurde keine Reservierung für Sie eingetragen.",
    cancel: {
      reservation: "Reservierung stornieren",
      resource: "Buchung stornieren",
      event: "Anmeldung stornieren",
    } satisfies Record<ManageKind, string>,
    cancelConfirmTitle: {
      reservation: "Reservierung wirklich stornieren?",
      resource: "Buchung wirklich stornieren?",
      event: "Anmeldung wirklich stornieren?",
    } satisfies Record<ManageKind, string>,
    cancelConfirmBody:
      "Diese Aktion kann nicht rückgängig gemacht werden. Sie erhalten eine Bestätigung per E-Mail.",
    keep: "Nicht stornieren",
    cancelYes: "Ja, stornieren",
    cancelling: "Wird storniert…",
    cancelledTitle: {
      reservation: "Reservierung storniert",
      resource: "Buchung storniert",
      event: "Anmeldung storniert",
    } satisfies Record<ManageKind, string>,
    cancelledBody: "Die Stornierung ist eingegangen. Sie erhalten eine Bestätigung per E-Mail.",
  },
  en: {
    loading: "Loading…",
    otherRestaurant:
      "This link does not belong to this restaurant. Please open it exactly as it appears in your e-mail.",
    invalidTitle: "Invalid link",
    failedTitle: "That did not work",
    retry: "Try again",
    details: {
      reservation: "Reservation details",
      resource: "Booking details",
      event: "Your sign-up",
    } satisfies Record<ManageKind, string>,
    activity: "Activity",
    event: "Event",
    price: "Price",
    paid: "Paid",
    pay: (isTicket: boolean) => (isTicket ? "Pay now" : "Complete reservation"),
    fewer: "Fewer of us are coming",
    fewerTitle: "How many are coming?",
    fewerBack: (perPerson: string) => `For each person who does not come you get ${perPerson} back.`,
    fewerLate: "The refund deadline is over, places you paid for are not refunded.",
    fewerDone: "Your sign-up has been changed.",
    fewerSave: "Save",
    backToBooking: "To the booking page",
    tooLate: (hours: number | null) =>
      hours && hours > 0
        ? `Online cancellation is only possible up to ${hours} ${hours === 1 ? "hour" : "hours"} before the start. Please call the restaurant.`
        : "Online cancellation is no longer possible. Please call the restaurant.",
    restaurant: "Restaurant",
    status: {
      confirmed: "Confirmed",
      pending: "Not confirmed yet",
      seated: "Seated",
      completed: "Completed",
      cancelled: "Cancelled",
      no_show: "No-show",
    } satisfies Record<StatusKey, string>,
    declined: "Request declined",
    declinedBody:
      "Unfortunately the restaurant could not accept your request for this date. No reservation has been made for you.",
    cancel: {
      reservation: "Cancel reservation",
      resource: "Cancel booking",
      event: "Cancel sign-up",
    } satisfies Record<ManageKind, string>,
    cancelConfirmTitle: {
      reservation: "Really cancel this reservation?",
      resource: "Really cancel this booking?",
      event: "Really cancel this sign-up?",
    } satisfies Record<ManageKind, string>,
    cancelConfirmBody: "This cannot be undone. You will receive a confirmation by e-mail.",
    keep: "Keep it",
    cancelYes: "Yes, cancel",
    cancelling: "Cancelling…",
    cancelledTitle: {
      reservation: "Reservation cancelled",
      resource: "Booking cancelled",
      event: "Sign-up cancelled",
    } satisfies Record<ManageKind, string>,
    cancelledBody: "Your cancellation has been received. You will receive a confirmation by e-mail.",
  },
} as const;

function formatDate(dateStr: string, lang: BookingLang): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Link back to the booking page. On the restaurant's own address
 * (`<slug>.platzeo.de` or its own name) the booking page is `/` — `/<slug>`
 * would be rewritten to a 404 by proxy.ts — while on root hosts (localhost,
 * platzeo.de), where this page is `/<slug>/manage`, it is `/<slug>`.
 * useSyncExternalStore keeps the server render (`/<slug>`) hydration-safe.
 */
const subscribeNoop = () => () => {};
function useBookingPageHref(slug: string, linkLang: BookingLang | null): string {
  const fallback = `/${slug}`;
  const path = useSyncExternalStore(
    subscribeNoop,
    () => (window.location.pathname.startsWith(`${fallback}/`) ? fallback : "/"),
    () => fallback,
  );
  // The language the guest booked in travels on: the booking page reads
  // `?lang=` like this page does (S2CB-01).
  return linkLang ? `${path}?lang=${linkLang}` : path;
}

export function ManageClient({ slug, kind, token, lang, linkLang, askComing, restaurant }: ManageClientProps) {
  const t = getBookingStrings(lang);
  const s = STRINGS[lang];
  const g = guestTexts(lang);
  const bookingHref = useBookingPageHref(slug, linkLang);

  const [data, setData] = useState<ManageData | null>(null);
  const [loading, setLoading] = useState(!!token);
  const [error, setError] = useState<string | null>(null);
  /** The link may well be right: too many requests, or no connection. */
  const [canRetry, setCanRetry] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [changing, setChanging] = useState(false);
  /** The new number of people of an event sign-up, while the guest picks it. */
  const [fewer, setFewer] = useState<number | null>(null);
  /** What the last step did, said above the details. */
  const [notice, setNotice] = useState<string | null>(null);
  /** How many come after all, once the guest changed it on the "Wir kommen" page. */
  const [coming, setComing] = useState<number | null>(null);
  const [answering, setAnswering] = useState(false);
  const [version, setVersion] = useState(0);
  // The button pressed is gone in the next state; the focus goes to its heading.
  const focus = useStepFocus<HTMLHeadingElement>(
    changing ? "change" : cancelled ? "cancelled" : showCancelConfirm ? "ask" : "details",
  );
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    fetch(`/api/booking/${slug}/manage?${TOKEN_PARAM[kind]}=${encodeURIComponent(token)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw body;
        setData(body as ManageData);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // This page only renders for a restaurant that exists, so "not
        // found" here means the link was opened on another restaurant's
        // address (VG-13).
        const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
        setCanRetry(code === undefined || code === "RATE_LIMITED" || code === "INTERNAL_ERROR");
        setError(code === "RESTAURANT_NOT_FOUND" ? s.otherRestaurant : translateBookingError(err, lang));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
    // `version`: again after a change.
  }, [slug, kind, token, lang, s.otherRestaurant, version]);

  /** The answer to the reminder, or taking back what was asked. */
  async function answer(action: "coming" | "withdraw_change") {
    setAnswering(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          kind,
          action,
          ...(action === "coming" && coming !== null ? { partySize: coming, revision: data?.reservation?.revision } : {}),
        }),
      });
      if (!res.ok) throw await res.json().catch(() => ({}));
      if (action === "coming") setNotice(g.comingDone);
      reload();
    } catch (err: unknown) {
      setNotice(translateBookingError(err, lang));
      // Staff may have changed the visit meanwhile: show it as it is.
      reload();
    } finally {
      setComing(null);
      setAnswering(false);
    }
  }

  async function saveFewer(partySize: number) {
    setAnswering(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, kind, action: "fewer", partySize }),
      });
      if (!res.ok) throw await res.json().catch(() => ({}));
      setNotice(s.fewerDone);
    } catch (err: unknown) {
      setNotice(translateBookingError(err, lang));
    } finally {
      setFewer(null);
      setAnswering(false);
      reload();
    }
  }

  async function handleCancel() {
    if (!token) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, kind, action: "cancel" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw body;
      }
      const answered = (await res.json().catch(() => ({}))) as Pick<ManageData, "payment" | "ticket">;
      setCancelled(true);
      setShowCancelConfirm(false);
      setData((d) =>
        d
          ? {
              ...d,
              canCancel: false,
              payment: answered.payment,
              ticket: answered.ticket,
              reservation: d.reservation && { ...d.reservation, status: "cancelled" },
              booking: d.booking && { ...d.booking, status: "cancelled" },
              signup: d.signup && { ...d.signup, status: "cancelled" },
            }
          : d,
      );
    } catch (err: unknown) {
      setCancelError(translateBookingError(err, lang));
    } finally {
      setCancelling(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-16 flex items-center justify-center gap-3 text-[var(--color-on-surface-variant)]">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">{s.loading}</span>
      </div>
    );
  }

  if ((error || !token) && !data) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-10">
        {error && (
          <>
            <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-2">{canRetry ? s.failedTitle : s.invalidTitle}</h2>
            <p className="text-sm text-[var(--color-on-surface-variant)]">{error}</p>
          </>
        )}
        {!canRetry && (
          <div className={error ? "mt-10" : undefined}>
            <LostLink slug={slug} lang={lang} />
          </div>
        )}
        {canRetry && (
          <Button size="lg" className="mt-6 w-full" onClick={() => { setError(null); setLoading(true); reload(); }}>
            {s.retry}
          </Button>
        )}
        {/* A dead link is not a dead end: the booking page is one tap away. */}
        <a
          href={bookingHref}
          className="inline-flex items-center mt-5 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline"
        >
          {s.backToBooking}
        </a>
      </div>
    );
  }

  const view = data ? viewOf(data, s, lang) : null;
  if (!data || !view) return null;

  const { guest, reservation } = data;
  const ticket = data.ticket ?? null;
  const money = moneyOf(data);
  const statusKey = (view.status in STATUS_COLORS ? view.status : "confirmed") as StatusKey;
  const stillOpen = ["pending", "confirmed"].includes(view.status) && !cancelled;
  // The server says whether cancelling online is still possible (before the
  // start, and for activities before their deadline).
  const canCancel = stillOpen && data.canCancel !== false;
  const tooLate = stillOpen && data.canCancel === false;
  const canChange = stillOpen && !!token && !!reservation && data.change?.allowed === true;
  const asked = stillOpen ? data.change?.request : null;
  const asksComing = askComing && stillOpen && view.status === "confirmed" && !!reservation && !reservation.coming;
  const restaurantAddress = formatRestaurantAddress(restaurant.address, restaurant.city);
  const time = view.timeText ?? `${view.time} ${t.timesUhr}`.trim();

  if (changing && canChange) {
    return (
      <div className="max-w-xl mx-auto px-4 sm:px-6 py-8">
        <ChangeForm
          heading={focus}
          slug={slug}
          token={token}
          lang={lang}
          current={{ date: view.date, time: view.time, partySize: view.partySize, status: view.status, revision: reservation.revision }}
          limits={{
            groupMax: data.restaurant?.groupMax ?? null,
            minPartySize: data.restaurant?.minPartySize ?? 1,
            maxPartySize: data.restaurant?.maxPartySize ?? view.partySize,
            maxAdvanceDays: data.restaurant?.maxAdvanceDays ?? 60,
          }}
          onBack={() => setChanging(false)}
          onStale={(message) => {
            setChanging(false);
            setNotice(message);
            window.scrollTo({ top: 0 });
            reload();
          }}
          onDone={(status) => {
            setChanging(false);
            setNotice(status === "changed" ? g.changed : null);
            window.scrollTo({ top: 0 });
            reload();
          }}
        />
      </div>
    );
  }

  const visit =
    reservation && token && stillOpen && view.status === "confirmed"
      ? {
          id: reservation.id,
          sequence: reservation.revision,
          date: view.date,
          time: view.time,
          durationMinutes: reservation.durationMinutes,
          partySize: view.partySize,
          restaurantName: restaurant.name ?? "",
          address: restaurantAddress,
          phone: restaurant.phone,
          manageUrl: `${window.location.origin}${window.location.pathname}?token=${encodeURIComponent(token)}${linkLang ? `&lang=${linkLang}` : ""}`,
          lang,
        }
      : null;

  return (
    <div className="max-w-xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {notice && (
        <p role="status" className="text-sm font-medium text-[var(--color-on-surface)]">{notice}</p>
      )}
      {cancelled && (
        <div role="status">
          <h3 ref={focus} tabIndex={-1} className="font-semibold text-[var(--color-on-surface)] mb-1 outline-none">{s.cancelledTitle[kind]}</h3>
          <p className="text-sm text-[var(--color-on-surface-variant)]">{s.cancelledBody}</p>
        </div>
      )}

      {/* The reminder leads here. The page itself answers nothing: programs
          that check the links of a mail open it as well. */}
      {asksComing && (
        <div className="space-y-5 pb-4">
          <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">{g.comingQuestion}</h2>
          <p className="text-base text-[var(--color-on-surface)]">
            {formatDate(view.date, lang)}, {time}
          </p>
          {view.partySize > 1 && data.change?.refusal !== "CHANGE_HAS_PAYMENT" ? (
            <div>
              <p id="coming-persons" className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">{g.comingPersons}</p>
              <PartySizePicker
                labelledBy="coming-persons"
                variant="stepper"
                value={coming ?? view.partySize}
                min={1}
                max={view.partySize}
                onChange={setComing}
                t={t}
              />
            </div>
          ) : (
            <p className="text-base text-[var(--color-on-surface)]">{g.persons(view.partySize)}</p>
          )}
          <Button size="lg" className="w-full" disabled={answering} onClick={() => answer("coming")}>
            {g.coming}
          </Button>
        </div>
      )}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-5">
          <h2
            ref={cancelled || showCancelConfirm ? undefined : focus}
            tabIndex={-1}
            className="font-display text-xl font-semibold text-[var(--color-on-surface)] outline-none"
          >
            {s.details[kind]}
          </h2>
          {/* Plain text with a dot in the status colour, no pill (G-33). */}
          <span className="inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap text-[var(--color-on-surface)]">
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: STATUS_COLORS[statusKey] }}
            />
            {view.declined ? s.declined : s.status[statusKey]}
          </span>
        </div>
        {view.declined && (
          <p className="text-sm text-[var(--color-on-surface-variant)] mb-5">{s.declinedBody}</p>
        )}
        {money?.afterCancel && (
          <p className="text-sm text-[var(--color-on-surface)] mb-5">{money.afterCancel}</p>
        )}

        <dl className="space-y-3">
          {view.subject && <DetailRow label={view.subject.label} value={view.subject.value} />}
          {guest?.firstName && <DetailRow label={t.summaryName} value={guest.firstName} />}
          <DetailRow label={t.summaryDate} value={formatDate(view.date, lang)} />
          <DetailRow label={t.summaryTime} value={time} />
          <DetailRow
            label={t.summaryPersons}
            value={String(view.partySize)}
          />
          {view.price && <DetailRow label={s.price} value={view.price} />}
          {ticket?.paid && <DetailRow label={s.paid} value={ticket.paid} />}
          {view.occasion && <DetailRow label={t.summaryOccasion} value={view.occasion} />}
          {view.customFields.map((f, i) => (
            // Two fields may carry the same label.
            <DetailRow key={`${f.label}-${i}`} label={f.label} value={f.value} />
          ))}
          {view.notes && <DetailRow label={t.notesLabel} value={view.notes} />}
        </dl>
      </section>

      {asked && (
        <div className="space-y-1">
          <p className="text-sm text-[var(--color-on-surface)]">
            {g.asked(`${formatDate(asked.date, lang)}, ${g.uhr(asked.time)}, ${g.persons(asked.partySize)}`)}
          </p>
          <button
            type="button"
            disabled={answering}
            onClick={() => answer("withdraw_change")}
            className="inline-flex items-center pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline disabled:opacity-50"
          >
            {g.askWithdraw}
          </button>
        </div>
      )}

      {stillOpen && money?.payUrl && (
        <a
          href={money.payUrl}
          className={buttonClass("primary", "lg", "w-full")}
        >
          {s.pay(ticket !== null)}
        </a>
      )}
      {stillOpen && ticket?.code && <TicketCode key={ticket.code} slug={slug} code={ticket.code} lang={lang} />}
      {canCancel && ticket?.fewer && view.partySize > 1 && fewer === null && !showCancelConfirm && (
        <Button size="lg" variant="secondary" className="w-full" onClick={() => { setNotice(null); setFewer(view.partySize - 1); }}>
          {s.fewer}
        </Button>
      )}
      {canCancel && ticket?.fewer && fewer !== null && (
        <section className="space-y-4">
          <h3 id="fewer-persons" className="font-semibold text-[var(--color-on-surface)]">{s.fewerTitle}</h3>
          <PartySizePicker labelledBy="fewer-persons" variant="stepper" value={fewer} min={1} max={view.partySize - 1} onChange={setFewer} t={t} />
          <p className="text-sm text-[var(--color-on-surface-variant)]">{ticket.fewer.late ? s.fewerLate : s.fewerBack(ticket.fewer.perPerson)}</p>
          <div className="flex gap-3">
            <Button size="lg" variant="secondary" className="flex-1 px-4" disabled={answering} onClick={() => setFewer(null)}>{s.keep}</Button>
            <Button size="lg" className="flex-1 px-4" disabled={answering} onClick={() => saveFewer(fewer)}>{s.fewerSave}</Button>
          </div>
        </section>
      )}

      {(canChange || (canCancel && fewer === null) || tooLate) && (
        <section className="space-y-3">
          {canChange && !showCancelConfirm && (
            <Button
              size="lg"
              variant={asksComing ? "secondary" : "primary"}
              className="w-full"
              onClick={() => { setNotice(null); setChanging(true); }}
            >
              {g.change}
            </Button>
          )}
          {/* Too late to change, but not to cancel: say so. */}
          {stillOpen && !tooLate && reservation && data.change?.refusal && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              {translateBookingError(
                { code: data.change.refusal, params: { hours: data.restaurant?.guestChangeHours ?? 0 } },
                lang,
              )}
            </p>
          )}
          {tooLate && (
            <p className="text-sm text-[var(--color-on-surface-variant)]" role="status">
              {s.tooLate(view.cancellationHours)}
            </p>
          )}
          {canCancel && !showCancelConfirm && money?.free && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">{money.free}</p>
          )}
          {canCancel && !showCancelConfirm && (
            <Button size="lg" variant="secondary" className="w-full" onClick={() => setShowCancelConfirm(true)}>
              {s.cancel[kind]}
            </Button>
          )}
          {canCancel && showCancelConfirm && (
            <div className="space-y-4">
              <div>
                <h3 ref={focus} tabIndex={-1} className="font-semibold text-[var(--color-on-surface)] mb-1 outline-none">{s.cancelConfirmTitle[kind]}</h3>
                {money?.beforeCancel && (
                  <p className="text-sm text-[var(--color-on-surface)] mb-1">{money.beforeCancel}</p>
                )}
                <p className="text-sm text-[var(--color-on-surface-variant)]">{s.cancelConfirmBody}</p>
              </div>
              {cancelError && (
                <p className="text-sm text-[var(--color-error)]" role="alert">{cancelError}</p>
              )}
              <div className="flex gap-3">
                <Button size="lg" variant="secondary" className="flex-1 px-4" disabled={cancelling} onClick={() => setShowCancelConfirm(false)}>
                  {s.keep}
                </Button>
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={cancelling}
                  className="flex-1 h-12 px-4 rounded-md text-base font-medium text-[var(--color-on-error)] bg-[var(--color-error)] hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {cancelling ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {s.cancelling}
                    </>
                  ) : (
                    s.cancelYes
                  )}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {visit && (
        <CalendarLinks
          links={calendarLinks(visit)}
          file={`${window.location.pathname}/calendar?token=${encodeURIComponent(token!)}`}
          lang={lang}
        />
      )}

      {(restaurant.name || restaurantAddress || restaurant.phone) && (
        <section className="space-y-1 text-sm text-[var(--color-on-surface-variant)]">
          <h3 className="sr-only">{s.restaurant}</h3>
          {/* By its name: the headline above may be the restaurant's own
              greeting, and a guest with several bookings must know whose
              page this is. */}
          {restaurant.name && (
            <p className="font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{restaurant.name}</p>
          )}
          {restaurantAddress && <p>{restaurantAddress}</p>}
          {restaurant.phone && (
            <a
              href={`tel:${restaurant.phone.replace(/[^0-9+]/g, "")}`}
              className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary-text)] hover:underline"
            >
              {restaurant.phone}
            </a>
          )}
        </section>
      )}

      <a href={bookingHref} className="inline-flex items-center pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline">
        {t.anotherBooking}
      </a>
    </div>
  );
}
