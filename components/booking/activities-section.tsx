"use client";

import { useEffect, useId, useRef, useState, useCallback, useMemo } from "react";
import {
  Check,
  CircleDot,
  Clock,
  Dices,
  DoorOpen,
  Gamepad2,
  Loader2,
  Music,
  Target,
  Trophy,
  Volleyball,
  type LucideIcon,
} from "lucide-react";
import {
  computeResourcePriceCents,
  formatPriceCents,
  priceLabelFor,
  type ResourcePriceMode,
} from "@/lib/resource-pricing";
import { DEFAULT_TIMEZONE, addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { offeredDurations } from "@/lib/resource-slots";
import { browserKey, forgetBrowserKey } from "@/components/booking/payment/browser-key";
import { TicketCheckout } from "@/components/booking/payment/ticket-checkout";
import { api } from "@/lib/api";
import { translateBookingError } from "@/lib/booking-i18n";
import type { PaymentView } from "@/lib/payments/booking";
import { ownImagePath } from "@/lib/own-image";
import { DIALOG_INPUT_CLASS, DIALOG_LABEL_CLASS, GuestDialog } from "@/components/booking/guest-dialog";
import { useHistoryDepth } from "@/components/booking/history-depth";
import { PrivacyNote } from "@/components/booking/privacy-note";

interface PublicCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sortOrder: number;
}

interface PublicResource {
  id: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  maxPartySize: number;
  minDurationMinutes: number;
  maxDurationMinutes: number;
  slotIntervalMinutes: number;
  minAdvanceHours: number;
  maxAdvanceDays: number;
  priceMode: ResourcePriceMode;
  priceCents: number;
  cancellationHours: number;
  confirmationMode: "instant" | "request";
  /** Paid with the booking, or after the restaurant's yes to a request. */
  paidOnline?: boolean;
}

interface Slot {
  time: string;
  available: boolean;
  /** The instant the slot starts at; absent in answers of an older server. */
  startsAt?: string;
  /** A start after midnight that belongs to the evening of the chosen day. */
  nextDay?: boolean;
}

// The symbols a category can have (the admin's list, by the same names).
// An activity without a picture shows the symbol of its category; it used
// to be the gamepad for every one of them (LG-07).
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  Gamepad2,
  CircleDot,
  Target,
  Dices,
  Trophy,
  Volleyball,
  Music,
  DoorOpen,
};

type Step = "configure" | "form" | "pay" | "done";

export type ActivitiesLang = "de" | "en";

const STRINGS = {
  de: {
    heading: "Aktivität reservieren",
    otherActivities: "Weitere Aktivitäten",
    upTo: (maxPersons: number) => (maxPersons === 1 ? "1 Person" : `bis ${maxPersons} Personen`),
    durationRange: (min: string, max: string) => `${min} bis ${max}`,
    requestNote: "Anfrage – wird vom Restaurant bestätigt",
    back: "Zurück",
    close: "Schließen",
    date: "Datum",
    guests: "Personen",
    duration: "Dauer",
    minutes: (n: number) => `${n} Min.`,
    hours: (h: number) => `${h} Std.`,
    hoursMinutes: (h: number, m: number) => `${h} Std. ${m} Min.`,
    estimatedPrice: "Voraussichtlicher Preis:",
    time: "Uhrzeit",
    afterMidnight: (day: string) => `Nach Mitternacht (${day})`,
    eventBlocked: "An diesem Tag findet eine Veranstaltung statt. Währenddessen sind keine Buchungen möglich.",
    loadingSlots: "Freie Zeiten werden geladen…",
    noSlotsAvailable: "Für diesen Tag konnten keine Zeiten geladen werden.",
    connectionError: "Keine Verbindung. Bitte versuchen Sie es erneut.",
    noFreeTimes:
      "Keine freien Zeiten – bitte anderes Datum oder kürzere Dauer wählen.",
    next: "Weiter",
    summary: (date: string, time: string, persons: number, duration: string) =>
      `${date}, ${time} Uhr, ${persons} ${persons === 1 ? "Person" : "Personen"}, ${duration}`,
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail",
    phone: "Telefon (optional)",
    notes: "Notiz (optional)",
    bookingFailed: "Die Buchung hat nicht geklappt. Bitte versuchen Sie es erneut.",
    submit: "Buchung absenden",
    toPayment: (total: string) => `Weiter zur Zahlung, ${total}`,
    payAfterYes: "Bezahlt wird erst, wenn das Restaurant zugesagt hat. Den Link dafür erhalten Sie per E-Mail.",
    submitRequest: "Anfrage absenden",
    requestSent: "Anfrage gesendet",
    bookingConfirmed: "Buchung bestätigt",
    confirmationEmail:
      "Sie erhalten gleich eine Bestätigung per E-Mail. Über den Link darin können Sie Ihre Buchung ansehen und stornieren.",
    requestEmail:
      "Sie erhalten gleich eine E-Mail. Das Restaurant meldet sich, sobald es Ihre Anfrage bestätigt hat.",
  },
  en: {
    heading: "Book an activity",
    otherActivities: "More activities",
    upTo: (maxPersons: number) => (maxPersons === 1 ? "1 guest" : `up to ${maxPersons} guests`),
    durationRange: (min: string, max: string) => `${min} to ${max}`,
    requestNote: "Request – to be confirmed by the restaurant",
    back: "Back",
    close: "Close",
    date: "Date",
    guests: "Guests",
    duration: "Duration",
    minutes: (n: number) => `${n} min`,
    hours: (h: number) => (h === 1 ? "1 hour" : `${h} hours`),
    hoursMinutes: (h: number, m: number) => `${h} h ${m} min`,
    estimatedPrice: "Estimated price:",
    time: "Time",
    afterMidnight: (day: string) => `After midnight (${day})`,
    eventBlocked: "An event takes place on this day. No bookings are possible while it lasts.",
    loadingSlots: "Loading free times…",
    noSlotsAvailable: "The times for this day could not be loaded.",
    connectionError: "No connection. Please try again.",
    noFreeTimes:
      "No free times – please choose another date or a shorter duration.",
    next: "Next",
    summary: (date: string, time: string, persons: number, duration: string) =>
      `${date}, ${time}, ${persons} ${persons === 1 ? "guest" : "guests"}, ${duration}`,
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phone: "Phone (optional)",
    notes: "Note (optional)",
    bookingFailed: "The booking did not go through. Please try again.",
    submit: "Submit booking",
    toPayment: (total: string) => `Continue to payment, ${total}`,
    payAfterYes: "You only pay once the restaurant has said yes. The link for it comes by email.",
    submitRequest: "Send request",
    requestSent: "Request sent",
    bookingConfirmed: "Booking confirmed",
    confirmationEmail:
      "You will receive a confirmation by email shortly. The link in it lets you view and cancel your booking.",
    requestEmail:
      "You will receive an email shortly. The restaurant will get back to you once it has confirmed your request.",
  },
} as const;

/** The first letter of an activity's name, for its placeholder picture. */
function initialOf(name: string): string {
  const letter = Array.from(name.trim()).find((c) => /\p{L}|\p{N}/u.test(c));
  return (letter ?? "").toLocaleUpperCase("de");
}

function localeFor(lang: ActivitiesLang): string {
  return lang === "en" ? "en-GB" : "de-DE";
}

interface Props {
  slug: string;
  heading?: string;
  /** UI language; defaults to German. Falls back to "de" for unknown values. */
  lang?: ActivitiesLang;
  /** The restaurant's privacy policy, linked under the booking form. */
  privacyUrl?: string | null;
  /** Named in that sentence as the one who gets the details. */
  restaurantName?: string | null;
  /** Inside the embed: the booking form opens in the page, not on top of it. */
  embedded?: boolean;
  /** Seamless embed: no side padding, like the form above. */
  seamless?: boolean;
}

// The day and the slot times are the restaurant's, not those of the guest's
// browser: a guest who books from another time zone still means 18:00 at the
// restaurant.
function todayDateStr(): string {
  return todayStr();
}

function addDateStr(date: string, days: number): string {
  return addDaysStr(date, days);
}

/** The instant a slot starts at. Older answers carry only "HH:MM". */
function slotStart(date: string, slot: Slot): Date {
  if (slot.startsAt) {
    const parsed = new Date(slot.startsAt);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return zonedDateTime(date, slot.time.slice(0, 5));
}

/** "Samstag, 17. Oktober 2026" for an instant, on the restaurant's clock. */
function longDate(instant: Date, lang: ActivitiesLang): string {
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(instant);
}

/** "Sa., 17.10." */
function shortDay(instant: Date, lang: ActivitiesLang): string {
  return new Intl.DateTimeFormat(localeFor(lang), {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "numeric",
  }).format(instant);
}

const EMPTY_FORM = { firstName: "", lastName: "", email: "", phone: "", notes: "" };

export function ActivitiesSection({ slug, heading, lang = "de", privacyUrl, restaurantName, embedded = false, seamless = false }: Props) {
  const resolvedLang: ActivitiesLang = lang === "en" ? "en" : "de";
  const t = STRINGS[resolvedLang];
  const locale = localeFor(resolvedLang);
  const resolvedHeading = heading ?? t.heading;
  const uid = useId();

  const [resources, setResources] = useState<PublicResource[]>([]);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("configure");
  const [selected, setSelected] = useState<PublicResource | null>(null);

  const [date, setDate] = useState(todayDateStr());
  const [duration, setDuration] = useState(60);
  const [partySize, setPartySize] = useState(2);
  const [slot, setSlot] = useState<Slot | null>(null);

  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  // Times of the day are closed by an event that takes the whole house.
  const [eventBlocked, setEventBlocked] = useState(false);

  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The card that opened the form, to give the focus back to it: in the
  // embed the list is drawn again when the form closes.
  const sectionRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/booking/${slug}/resources`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setResources(data.resources ?? []);
      setCategories(data.categories ?? []);
    } catch {
      setResources([]);
      setCategories([]);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const grouped = useMemo(() => {
    const buckets = new Map<string | null, PublicResource[]>();
    // Categories in the restaurant's order; activities without one come
    // last, under a heading of their own when there are categories at all.
    // Without it they read as part of the category above them (LG-06).
    for (const c of categories) buckets.set(c.id, []);
    for (const r of resources) {
      const key = r.categoryId && buckets.has(r.categoryId) ? r.categoryId : null;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(r);
    }
    const loose = buckets.get(null);
    if (loose) {
      buckets.delete(null);
      buckets.set(null, loose);
    }
    for (const [key, list] of buckets) if (list.length === 0) buckets.delete(key);
    return buckets;
  }, [resources, categories]);

  // Only the answer to the newest question counts: the times of the day the
  // dialog opened with used to arrive after those of the day just chosen,
  // and were shown under it.
  const slotsRequest = useRef(0);
  const fetchSlots = useCallback(async () => {
    if (!selected) return;
    const request = ++slotsRequest.current;
    const newest = () => slotsRequest.current === request;
    setSlotsLoading(true);
    setSlotsError(null);
    try {
      // pastMidnight: also the starts after midnight of an evening that
      // runs into the next day; each slot then says when it really starts.
      const url = `/api/booking/${slug}/resources/${selected.id}/slots?date=${date}&partySize=${partySize}&durationMinutes=${duration}&pastMidnight=1`;
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      if (!newest()) return;
      if (!res.ok) {
        setSlots([]);
        setSlotsError(data && (data.code || data.error) ? translateBookingError(data, resolvedLang) : t.noSlotsAvailable);
      } else {
        setSlots(data.slots ?? []);
        setEventBlocked(data.eventBlocked === true);
      }
    } catch {
      if (!newest()) return;
      setSlots([]);
      setEventBlocked(false);
      setSlotsError(t.connectionError);
    } finally {
      if (newest()) setSlotsLoading(false);
    }
  }, [selected, slug, date, partySize, duration, t, resolvedLang]);

  useEffect(() => {
    if (open && step === "configure" && selected) {
      fetchSlots();
    }
  }, [open, step, selected, fetchSlots]);

  /** The time is held and the guest pays. */
  const [payment, setPayment] = useState<PaymentView | null>(null);
  const paymentOver = useRef(false);
  /** Closed before it was paid: the time is free again at once. */
  function letGo() {
    if (payment && !paymentOver.current && !embedded) void api.booking.leavePayment(slug, payment.token).catch(() => {});
    setPayment(null);
  }
  const paysNow = !!selected?.paidOnline && selected.confirmationMode === "instant";

  // Back walks the dialog: from the contact form to the time, from there to
  // the page. After a booking there is nothing to go back to.
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  useHistoryDepth(
    !open ? 0 : step === "configure" ? 1 : 2,
    (depth) => {
      if (depth === 0 || stepRef.current === "done") {
        letGo();
        setOpen(false);
        return;
      }
      if (depth === 1) {
        letGo();
        setStep("configure");
        return;
      }
      return false;
    },
    "platzeoActivity",
  );

  function chooseResource(r: PublicResource) {
    setSelected(r);
    setDuration(r.minDurationMinutes);
    setPartySize(Math.min(2, r.maxPartySize));
    setSlot(null);
    setSubmitError(null);
    setStep("configure");
    setOpen(true);
  }

  const close = () => {
    letGo();
    setOpen(false);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !slot || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const start = slotStart(date, slot);
      const res = await fetch(`/api/booking/${slug}/resources/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resourceId: selected.id,
          startsAt: start.toISOString(),
          endsAt: new Date(start.getTime() + duration * 60_000).toISOString(),
          partySize,
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          phone: form.phone,
          notes: form.notes,
          // The language of this form: the mails follow it.
          lang: resolvedLang,
          browserKey: paysNow ? browserKey(slug) : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data && (data.code || data.error) ? translateBookingError(data, resolvedLang) : t.bookingFailed);
        return;
      }
      if (data.payment) {
        paymentOver.current = false;
        setPayment(data.payment as PaymentView);
        setStep("pay");
        return;
      }
      setStep("done");
    } catch {
      setSubmitError(t.bookingFailed);
    } finally {
      setSubmitting(false);
    }
  }

  const previewPrice = useMemo(() => {
    if (!selected) return 0;
    return computeResourcePriceCents({
      priceMode: selected.priceMode,
      priceCents: selected.priceCents,
      durationMinutes: duration,
      partySize,
    });
  }, [selected, duration, partySize]);

  if (loading) return null;
  if (resources.length === 0) return null;

  // The durations the server accepts: from the minimum in steps of the grid.
  const durationOptions = selected ? offeredDurations(selected) : [];

  const maxDate = addDateStr(todayDateStr(), selected?.maxAdvanceDays ?? 60);

  function formatDuration(d: number): string {
    if (d < 60) return t.minutes(d);
    if (d % 60 === 0) return t.hours(d / 60);
    return t.hoursMinutes(Math.floor(d / 60), d % 60);
  }

  const sameNight = slots.filter((s) => !s.nextDay);
  const afterMidnight = slots.filter((s) => s.nextDay);

  const slotButton = (s: Slot) => {
    const isSelected = slot !== null && s.time === slot.time && !!s.nextDay === !!slot.nextDay;
    return (
      <button
        key={`${s.nextDay ? "n" : "d"}-${s.time}`}
        type="button"
        disabled={!s.available}
        aria-pressed={isSelected}
        onClick={() => setSlot(s)}
        className={
          "px-2 min-h-10 pointer-coarse:min-h-11 rounded-md text-sm font-medium border transition-colors " +
          (isSelected
            ? "[--selected-ring:1px] border-[var(--color-primary-text)] bg-[var(--color-primary)] text-[var(--color-on-primary)]"
            : s.available
              ? "border-[var(--color-outline-variant)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)]"
              : "border-[var(--color-outline-variant)] text-[var(--color-on-surface-variant)] opacity-30 cursor-not-allowed")
        }
      >
        {s.time}
      </button>
    );
  };

  return (
    <section ref={sectionRef} className="max-w-xl mx-auto pt-10">
      {/* A container of its own, so the side padding follows the width of
          the page like the form card does (also in the admin preview). The
          dialog stays outside: containment would pin its fixed layer here. */}
      <div className="@container">
      <div className={seamless ? "" : "px-2 @sm:px-4 @md:px-6"}>
      <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-4">
        {resolvedHeading}
      </h2>
      {!(embedded && open && selected) && (
      <div className="space-y-6">
        {Array.from(grouped.entries()).map(([catId, list]) => {
          const cat = catId ? categories.find((c) => c.id === catId) : null;
          const groupName = cat ? cat.name : grouped.size > 1 ? t.otherActivities : null;
          const Placeholder = (cat?.icon && CATEGORY_ICONS[cat.icon]) || Gamepad2;
          return (
            <div key={catId ?? "_none"}>
              {groupName && (
                <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-2 [overflow-wrap:anywhere]">
                  {groupName}
                </h3>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-6">
                {list.map((r) => {
                  const priceLbl = priceLabelFor(
                    r.priceMode,
                    r.priceCents,
                    resolvedLang,
                  );
                  const length =
                    r.minDurationMinutes === r.maxDurationMinutes
                      ? formatDuration(r.minDurationMinutes)
                      : t.durationRange(formatDuration(r.minDurationMinutes), formatDuration(r.maxDurationMinutes));
                  // Only a picture this app serves itself (V2G-604).
                  const image = ownImagePath(r.imageUrl);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      data-activity-id={r.id}
                      onClick={() => chooseResource(r)}
                      className="group text-left flex flex-col cursor-pointer"
                    >
                      {image ? (
                        <div
                          className="h-24 rounded-md bg-cover bg-center"
                          style={{ backgroundImage: `url(${image})` }}
                        />
                      ) : (
                        // No picture (G-33): a panel in the restaurant's
                        // colour with the activity's initial set large and
                        // cut by the edge, and its category's icon small.
                        <div
                          aria-hidden="true"
                          className="h-24 rounded-md relative overflow-hidden"
                          style={{
                            backgroundColor: "var(--color-primary)",
                            color: "var(--color-on-primary)",
                          }}
                        >
                          <span className="absolute -right-2 -bottom-10 font-display text-[9rem] font-extrabold leading-none tracking-tight select-none" style={{ color: "var(--color-primary-container)" }}>
                            {initialOf(r.name)}
                          </span>
                          <Placeholder className="absolute left-4 bottom-3.5 w-6 h-6 opacity-90" />
                        </div>
                      )}
                      <div className="pt-3 flex-1 flex flex-col min-w-0">
                        <p className="font-semibold text-[var(--color-on-surface)] group-hover:underline [overflow-wrap:anywhere]">
                          {r.name}
                        </p>
                        <p className="text-sm text-[var(--color-on-surface-variant)] mt-0.5">
                          {t.upTo(r.maxPartySize)}, {length}
                        </p>
                        {priceLbl && (
                          <p className="text-sm font-medium text-[var(--color-on-surface)] mt-1">
                            {priceLbl}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      )}
      </div>
      </div>

      <div className={embedded && !seamless ? "px-2 min-[24rem]:px-4 min-[28rem]:px-6" : undefined}>
      {open && selected && (
        <GuestDialog
          title={selected.name}
          subtitle={selected.confirmationMode === "request" && step !== "done" ? <p>{t.requestNote}</p> : undefined}
          closeLabel={t.close}
          onClose={close}
          onBack={step === "form" ? () => setStep("configure") : null}
          backLabel={t.back}
          inline={embedded}
          step={step}
          restoreFocus={() =>
            sectionRef.current?.querySelector<HTMLElement>(`[data-activity-id="${selected.id}"]`) ?? null
          }
        >
          {step === "configure" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${uid}-date`} className={DIALOG_LABEL_CLASS}>
                    {t.date}
                  </label>
                  <input
                    id={`${uid}-date`}
                    type="date"
                    value={date}
                    min={todayDateStr()}
                    max={maxDate}
                    onChange={(e) => {
                      // An emptied field keeps the day: there is no "no date".
                      if (!e.target.value) return;
                      setDate(e.target.value);
                      setSlot(null);
                    }}
                    className={DIALOG_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-party`} className={DIALOG_LABEL_CLASS}>
                    {t.guests}
                  </label>
                  <input
                    id={`${uid}-party`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={selected.maxPartySize}
                    value={partySize}
                    onChange={(e) => {
                      const v = Math.max(
                        1,
                        Math.min(
                          selected.maxPartySize,
                          parseInt(e.target.value, 10) || 1,
                        ),
                      );
                      setPartySize(v);
                      setSlot(null);
                    }}
                    className={DIALOG_INPUT_CLASS}
                  />
                </div>
              </div>
              {durationOptions.length > 1 && (
                <div role="group" aria-labelledby={`${uid}-duration`}>
                  <p id={`${uid}-duration`} className={DIALOG_LABEL_CLASS}>
                    {t.duration}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {durationOptions.map((d) => (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={d === duration}
                        onClick={() => {
                          setDuration(d);
                          setSlot(null);
                        }}
                        className={
                          "px-3 min-h-10 pointer-coarse:min-h-11 rounded-md text-sm font-medium border " +
                          (d === duration
                            ? "[--selected-ring:1px] border-[var(--color-primary-text)] bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                            : "border-[var(--color-outline-variant)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)]")
                        }
                      >
                        {formatDuration(d)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {previewPrice > 0 && (
                <p className="text-sm text-[var(--color-on-surface-variant)] flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {t.estimatedPrice}{" "}
                  <strong className="text-[var(--color-on-surface)] ml-1">
                    {formatPriceCents(previewPrice, locale)}
                  </strong>
                </p>
              )}
              <div role="group" aria-labelledby={`${uid}-time`}>
                <p id={`${uid}-time`} className={`${DIALOG_LABEL_CLASS} mb-2`}>
                  {t.time}
                </p>
                {eventBlocked && !slotsLoading && (
                  <p className="text-sm text-[var(--color-on-surface-variant)] mb-3" role="status">
                    {t.eventBlocked}
                  </p>
                )}
                {slotsLoading ? (
                  <div className="text-sm text-[var(--color-on-surface-variant)] flex items-center gap-2" role="status">
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    {t.loadingSlots}
                  </div>
                ) : slotsError ? (
                  <div className="text-sm text-[var(--color-on-surface-variant)]" role="alert">
                    {slotsError}
                  </div>
                ) : slots.length === 0 ? (
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {t.noFreeTimes}
                  </p>
                ) : (
                  <>
                    {sameNight.length > 0 && (
                      <div className="grid grid-cols-3 min-[22rem]:grid-cols-4 gap-2">{sameNight.map(slotButton)}</div>
                    )}
                    {afterMidnight.length > 0 && (
                      <>
                        {/* "00:30" on Friday's list is Saturday 00:30: say so. */}
                        <p className="text-xs text-[var(--color-on-surface-variant)] mt-3 mb-2">
                          {t.afterMidnight(shortDay(slotStart(date, afterMidnight[0]), resolvedLang))}
                        </p>
                        <div className="grid grid-cols-3 min-[22rem]:grid-cols-4 gap-2">
                          {afterMidnight.map(slotButton)}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
              <button
                type="button"
                disabled={!slot}
                onClick={() => setStep("form")}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-md bg-[var(--color-primary)] primary-edge text-[var(--color-on-primary)] text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {t.next}
              </button>
            </div>
          )}

          {step === "form" && slot && (
            <form onSubmit={submit} className="space-y-3">
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                {t.summary(
                  longDate(slotStart(date, slot), resolvedLang),
                  slot.time,
                  partySize,
                  formatDuration(duration),
                )}
                {previewPrice > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <strong className="text-[var(--color-on-surface)]">
                      {formatPriceCents(previewPrice, locale)}
                    </strong>
                  </>
                )}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${uid}-first`} className={DIALOG_LABEL_CLASS}>
                    {t.firstName}
                  </label>
                  <input
                    id={`${uid}-first`}
                    name="firstName"
                    autoComplete="given-name"
                    required
                    maxLength={100}
                    value={form.firstName}
                    onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
                    className={DIALOG_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-last`} className={DIALOG_LABEL_CLASS}>
                    {t.lastName}
                  </label>
                  <input
                    id={`${uid}-last`}
                    name="lastName"
                    autoComplete="family-name"
                    required
                    maxLength={100}
                    value={form.lastName}
                    onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
                    className={DIALOG_INPUT_CLASS}
                  />
                </div>
              </div>
              <div>
                <label htmlFor={`${uid}-email`} className={DIALOG_LABEL_CLASS}>
                  {t.email}
                </label>
                <input
                  id={`${uid}-email`}
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  className={DIALOG_INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor={`${uid}-phone`} className={DIALOG_LABEL_CLASS}>
                  {t.phone}
                </label>
                <input
                  id={`${uid}-phone`}
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  className={DIALOG_INPUT_CLASS}
                />
              </div>
              <div>
                <label htmlFor={`${uid}-notes`} className={DIALOG_LABEL_CLASS}>
                  {t.notes}
                </label>
                <textarea
                  id={`${uid}-notes`}
                  name="notes"
                  rows={2}
                  maxLength={1000}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full text-sm bg-transparent border border-[var(--color-outline-variant)] rounded-md p-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                />
              </div>
              {submitError && (
                <div
                  role="alert"
                  className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm"
                >
                  {submitError}
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-md bg-[var(--color-primary)] primary-edge text-[var(--color-on-primary)] text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                {selected.confirmationMode === "request"
                  ? t.submitRequest
                  : paysNow && previewPrice > 0
                    ? t.toPayment(formatPriceCents(previewPrice, locale))
                    : t.submit}
              </button>
              {selected.paidOnline && !paysNow && (
                <p className="text-sm text-[var(--color-on-surface-variant)]">{t.payAfterYes}</p>
              )}
              <PrivacyNote lang={lang} purpose="booking" restaurantName={restaurantName} privacyUrl={privacyUrl} />
            </form>
          )}

          {step === "pay" && payment && (
            <TicketCheckout
              key={payment.token}
              slug={slug}
              payment={payment}
              lang={resolvedLang}
              place={embedded ? "window" : "page"}
              onOver={() => {
                paymentOver.current = true;
                forgetBrowserKey(slug);
              }}
              onAgain={() => {
                setPayment(null);
                setSlot(null);
                setStep("configure");
              }}
            />
          )}

          {step === "done" && (
            <div className="text-center py-6" role="status">
              <div className="w-12 h-12 rounded-full bg-[var(--color-primary-text)]/15 flex items-center justify-center mx-auto mb-3">
                <Check className="w-6 h-6 text-[var(--color-primary-text)]" aria-hidden="true" />
              </div>
              <p className="text-base font-semibold text-[var(--color-on-surface)] mb-1">
                {selected.confirmationMode === "request"
                  ? t.requestSent
                  : t.bookingConfirmed}
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                {selected.confirmationMode === "request" ? t.requestEmail : t.confirmationEmail}
              </p>
              <button
                type="button"
                onClick={close}
                className="mt-4 min-h-11 px-4 text-sm font-medium text-[var(--color-primary-text)] hover:underline"
              >
                {t.close}
              </button>
            </div>
          )}
        </GuestDialog>
      )}
      </div>
    </section>
  );
}
