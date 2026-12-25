"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useCallback } from "react";
import { CalendarClock, Users, Loader2, Check } from "lucide-react";
import { browserKey, forgetBrowserKey } from "@/components/booking/payment/browser-key";
import { paymentTexts } from "@/components/booking/payment/payment-texts";
import { TicketCheckout } from "@/components/booking/payment/ticket-checkout";
import { api } from "@/lib/api";
import { translateBookingError } from "@/lib/booking-i18n";
import type { PaymentView } from "@/lib/payments/booking";
import { formatCents } from "@/lib/payments/guarantee";
import { ownImagePath } from "@/lib/own-image";
import {
  EVENT_CLOCK,
  eventPriceLine,
  formatEventInstant,
  formatEventRange,
} from "@/components/booking/event-format";
import { DIALOG_INPUT_CLASS, DIALOG_LABEL_CLASS, GuestDialog } from "@/components/booking/guest-dialog";
import { useHistoryDepth } from "@/components/booking/history-depth";
import { PrivacyNote } from "@/components/booking/privacy-note";

type SignupClosedReason = "paused" | "started" | "deadline" | "full";

interface PublicEvent {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  startsAt: string;
  endsAt: string;
  signupEnabled: boolean;
  signupCapacity: number | null;
  signupClosesAt: string | null;
  signupPriceCents: number | null;
  /** Paid with the sign-up, not at the restaurant. */
  paidOnline?: boolean;
  signupCount: number;
  signupOpen: boolean;
  /** Why signing up is closed; absent in answers of an older server. */
  signupClosedReason?: SignupClosedReason | null;
  seatsRemaining: number | null;
}

export type EventsListLang = "de" | "en";

const STRINGS = {
  de: {
    heading: "Veranstaltungen",
    seatsFree: (n: number) => (n === 1 ? "1 Platz frei" : `${n} Plätze frei`),
    soldOut: "Ausgebucht",
    signUp: "Anmelden",
    signupUntil: (when: string, time: string) => `Anmeldung bis ${when}, ${time} Uhr`,
    closed: {
      deadline: (day: string) => `Anmeldeschluss war am ${day}`,
      started: "Anmeldung nicht mehr möglich",
      paused: "Anmeldung zurzeit nicht möglich",
      full: "Ausgebucht",
    },
    more: "Mehr lesen",
    less: "Weniger",
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail",
    phone: "Telefon (optional)",
    guests: "Personen",
    notes: "Notiz (optional)",
    submit: "Anmeldung absenden",
    toPayment: (total: string) => `Weiter zur Zahlung, ${total}`,
    signupFailed: "Die Anmeldung hat nicht geklappt. Bitte versuchen Sie es erneut.",
    // True for a second sign-up of the same address too: the form cannot
    // know of the first one, the mail says what is entered (S2GU-02).
    doneTitle: "Anmeldung bestätigt",
    doneText:
      "Sie erhalten gleich eine E-Mail mit dem, was für Sie eingetragen ist. Über den Link darin können Sie Ihre Anmeldung ansehen und stornieren.",
    close: "Schließen",
  },
  en: {
    heading: "Events",
    seatsFree: (n: number) => (n === 1 ? "1 seat left" : `${n} seats left`),
    soldOut: "Sold out",
    signUp: "Sign up",
    signupUntil: (when: string, time: string) => `Sign up by ${when}, ${time}`,
    closed: {
      deadline: (day: string) => `Sign-up closed on ${day}`,
      started: "Sign-up is no longer possible",
      paused: "Sign-up is not possible at the moment",
      full: "Sold out",
    },
    more: "Read more",
    less: "Show less",
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phone: "Phone (optional)",
    guests: "Guests",
    notes: "Note (optional)",
    submit: "Submit sign-up",
    toPayment: (total: string) => `Continue to payment, ${total}`,
    signupFailed: "The sign-up did not go through. Please try again.",
    doneTitle: "Sign-up confirmed",
    doneText:
      "You will receive an email shortly with what is entered for you. The link in it lets you view and cancel your sign-up.",
    close: "Close",
  },
} as const;

type Strings = (typeof STRINGS)[EventsListLang];

// Dates, times and prices: components/booking/event-format.ts.
const fmt = formatEventInstant;
const CLOCK = EVENT_CLOCK;

/** What stands in place of the sign-up button when nobody can sign up. */
function closedText(ev: PublicEvent, lang: EventsListLang): string | null {
  if (!ev.signupEnabled || ev.signupOpen) return null;
  const t = STRINGS[lang];
  const reason: SignupClosedReason =
    ev.signupClosedReason ?? (ev.seatsRemaining === 0 ? "full" : ev.signupClosesAt ? "deadline" : "started");
  if (reason === "deadline") {
    return t.closed.deadline(
      fmt(ev.signupClosesAt ?? ev.startsAt, lang, { day: "numeric", month: "long" }),
    );
  }
  return t.closed[reason];
}

function deadlineText(ev: PublicEvent, lang: EventsListLang): string | null {
  if (!ev.signupOpen || !ev.signupClosesAt) return null;
  return STRINGS[lang].signupUntil(
    fmt(ev.signupClosesAt, lang, { weekday: "short", day: "numeric", month: "short" }),
    fmt(ev.signupClosesAt, lang, CLOCK),
  );
}

/** Three lines of the description, and a way to read the rest. */
function Description({ text, t }: { text: string; t: Strings }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded]);
  return (
    <div className="mt-2">
      <p
        ref={ref}
        className={`text-sm text-[var(--color-on-surface-variant)] whitespace-pre-line [overflow-wrap:anywhere] ${expanded ? "" : "line-clamp-3"}`}
      >
        {text}
      </p>
      {(clamped || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 py-1 pointer-coarse:min-h-11 text-sm text-[var(--color-primary-text)] hover:underline"
        >
          {expanded ? t.less : t.more}
        </button>
      )}
    </div>
  );
}

interface Props {
  slug: string;
  heading?: string;
  /** UI language; defaults to German. Falls back to "de" for unknown values. */
  lang?: EventsListLang;
  /** The restaurant's privacy policy, linked under the sign-up form. */
  privacyUrl?: string | null;
  /** Named in that sentence as the one who gets the details. */
  restaurantName?: string | null;
  /** Inside the embed: the sign-up form opens in the page, not on top of it. */
  embedded?: boolean;
  /** Seamless embed: no side padding, like the form above. */
  seamless?: boolean;
}

const EMPTY_FORM = { firstName: "", lastName: "", email: "", phone: "", partySize: 1, notes: "" };

export function EventsList({ slug, heading, lang = "de", privacyUrl, restaurantName, embedded = false, seamless = false }: Props) {
  const resolvedLang: EventsListLang = lang === "en" ? "en" : "de";
  const t = STRINGS[resolvedLang];
  const resolvedHeading = heading ?? t.heading;
  const uid = useId();
  const [events, setEvents] = useState<PublicEvent[]>([]);
  const [maxPartySize, setMaxPartySize] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<PublicEvent | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  /** The places are held and the guest pays. */
  const [payment, setPayment] = useState<PaymentView | null>(null);
  /** There is a sign-up with this address already: the mailbox says how it stands. */
  const [repeated, setRepeated] = useState(false);
  // The button that opened the form, to give the focus back to it: in the
  // embed the list is drawn again when the form closes.
  const sectionRef = useRef<HTMLElement>(null);
  const openedId = useRef<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/booking/${slug}/events`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setEvents(data.events ?? []);
      setMaxPartySize(typeof data.maxPartySize === "number" ? data.maxPartySize : null);
    } catch {
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    reload();
  }, [reload]);

  /** Closed before it was paid: the places are free again at once. */
  function letGo() {
    if (payment && !paymentOver.current && !embedded) void api.booking.leavePayment(slug, payment.token).catch(() => {});
    setPayment(null);
  }
  const paymentOver = useRef(false);

  // Back closes the sign-up form instead of leaving the page.
  useHistoryDepth(
    active ? 1 : 0,
    (depth) => {
      if (depth > 0) return false;
      letGo();
      setActive(null);
    },
    "platzeoEvent",
  );
  const close = () => {
    letGo();
    setActive(null);
  };

  function openEvent(ev: PublicEvent) {
    openedId.current = ev.id;
    setActive(ev);
    setDone(false);
    setRepeated(false);
    setPayment(null);
    paymentOver.current = false;
    setErrorMsg(null);
    setForm(EMPTY_FORM);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!active || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/booking/${slug}/events/${encodeURIComponent(active.slug)}/signup`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // With the language of this form: the mails follow it.
          body: JSON.stringify({ ...form, lang: resolvedLang, browserKey: active.paidOnline ? browserKey(slug) : undefined }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // By its code, so the message is in the language of this page.
        setErrorMsg(data && (data.code || data.error) ? translateBookingError(data, resolvedLang) : t.signupFailed);
        return;
      }
      if (data.payment) {
        paymentOver.current = false;
        setPayment(data.payment as PaymentView);
        return;
      }
      setRepeated(data.repeated === true);
      setDone(true);
      reload();
    } catch {
      setErrorMsg(t.signupFailed);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return null;
  if (events.length === 0) return null;

  const activePrice = active ? eventPriceLine(active.signupPriceCents, resolvedLang, active.paidOnline ? "card" : "commitment") : null;
  const activeDeadline = active ? deadlineText(active, resolvedLang) : null;
  // One sign-up is one party: as many as are left, and no more than the
  // restaurant takes online (the sign-up route refuses more).
  const partyMax = active
    ? Math.max(1, Math.min(active.seatsRemaining ?? Infinity, maxPartySize ?? Infinity))
    : 1;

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
      {!(embedded && active) && (
      <div className="space-y-8">
        {events.map((ev) => {
          const price = eventPriceLine(ev.signupPriceCents, resolvedLang, "card");
          // Only a picture this app serves itself (V2G-604).
          const image = ownImagePath(ev.imageUrl);
          const closed = closedText(ev, resolvedLang);
          const deadline = deadlineText(ev, resolvedLang);
          // Free seats only while somebody can still take one.
          const seats =
            ev.signupOpen && ev.seatsRemaining != null && ev.seatsRemaining > 0
              ? t.seatsFree(ev.seatsRemaining)
              : null;
          return (
            <article
              key={ev.id}
              className="flex flex-col sm:flex-row gap-4"
            >
              {image && (
                <div
                  className="sm:w-40 h-32 sm:h-auto rounded-md bg-cover bg-center flex-shrink-0"
                  style={{ backgroundImage: `url(${image})` }}
                />
              )}
              <div className="flex-1 min-w-0">
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                  {ev.title}
                </h3>
                <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 flex items-start gap-1.5">
                  <CalendarClock className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
                  <span>{formatEventRange(ev.startsAt, ev.endsAt, resolvedLang)}</span>
                </p>
                {ev.description && <Description text={ev.description} t={t} />}
                {ev.signupEnabled && (
                  <div className="flex items-end justify-between gap-3 mt-3">
                    <div className="text-sm text-[var(--color-on-surface-variant)] min-w-0">
                      {price && (
                        <p className="font-medium text-[var(--color-on-surface)]">{price}</p>
                      )}
                      {seats && (
                        <p className="flex items-center gap-1.5">
                          <Users className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          {seats}
                        </p>
                      )}
                      {deadline && <p>{deadline}</p>}
                      {closed && <p>{closed}</p>}
                    </div>
                    {ev.signupOpen && (
                      <button
                        type="button"
                        data-event-id={ev.id}
                        onClick={() => openEvent(ev)}
                        className="text-sm font-medium px-4 min-h-11 flex-shrink-0 rounded-md bg-[var(--color-primary)] primary-edge text-[var(--color-on-primary)] cursor-pointer"
                      >
                        {t.signUp}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      )}
      </div>
      </div>

      <div className={embedded && !seamless ? "px-2 min-[24rem]:px-4 min-[28rem]:px-6" : undefined}>
      {active && (
        <GuestDialog
          title={active.title}
          subtitle={
            <>
              <p>{formatEventRange(active.startsAt, active.endsAt, resolvedLang)}</p>
              {activePrice && <p>{activePrice}</p>}
              {!done && !payment && active.seatsRemaining != null && active.seatsRemaining > 0 && (
                <p>{t.seatsFree(active.seatsRemaining)}</p>
              )}
              {!done && activeDeadline && <p>{activeDeadline}</p>}
            </>
          }
          closeLabel={t.close}
          onClose={close}
          inline={embedded}
          step={done ? "done" : payment ? "pay" : "form"}
          restoreFocus={() =>
            openedId.current
              ? (sectionRef.current?.querySelector<HTMLElement>(`[data-event-id="${openedId.current}"]`) ?? null)
              : null
          }
        >
          {payment ? (
            <TicketCheckout
              key={payment.token}
              slug={slug}
              payment={payment}
              lang={resolvedLang}
              place={embedded ? "window" : "page"}
              onOver={() => {
                paymentOver.current = true;
                forgetBrowserKey(slug);
                reload();
              }}
              onAgain={() => setPayment(null)}
            />
          ) : done ? (
            <div className="text-center py-6" role="status">
              <div className="w-12 h-12 rounded-full bg-[var(--color-primary-text)]/15 flex items-center justify-center mx-auto mb-3">
                <Check className="w-6 h-6 text-[var(--color-primary-text)]" aria-hidden="true" />
              </div>
              <p className="text-base font-semibold text-[var(--color-on-surface)] mb-1">
                {repeated ? paymentTexts(resolvedLang).repeatedTitle : t.doneTitle}
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                {repeated ? paymentTexts(resolvedLang).repeatedBody(form.email) : t.doneText}
              </p>
              <button
                type="button"
                onClick={close}
                className="mt-4 min-h-11 px-4 text-sm font-medium text-[var(--color-primary-text)] hover:underline"
              >
                {t.close}
              </button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3">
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
              <div className="grid grid-cols-2 gap-3">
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
                  <label htmlFor={`${uid}-party`} className={DIALOG_LABEL_CLASS}>
                    {t.guests}
                  </label>
                  <input
                    id={`${uid}-party`}
                    name="partySize"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={Number.isFinite(partyMax) ? partyMax : undefined}
                    required
                    value={form.partySize}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        partySize: Math.max(1, parseInt(e.target.value, 10) || 1),
                      }))
                    }
                    className={DIALOG_INPUT_CLASS}
                  />
                </div>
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
              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm"
                >
                  {errorMsg}
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-md bg-[var(--color-primary)] primary-edge text-[var(--color-on-primary)] text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {active.paidOnline && active.signupPriceCents
                  ? t.toPayment(formatCents(active.signupPriceCents * form.partySize, resolvedLang))
                  : t.submit}
              </button>
              <PrivacyNote lang={lang} purpose="signup" restaurantName={restaurantName} privacyUrl={privacyUrl} />
            </form>
          )}
        </GuestDialog>
      )}
      </div>
    </section>
  );
}
