"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, useCallback } from "react";
import { CalendarClock, Users, Loader2, Check } from "lucide-react";
import { DEFAULT_TIMEZONE, dateStrInTz } from "@/lib/dates";
import { translateBookingError } from "@/lib/booking-i18n";
import { DIALOG_INPUT_CLASS, DIALOG_LABEL_CLASS, GuestDialog } from "@/components/booking/guest-dialog";
import { useHistoryDepth } from "@/components/booking/history-depth";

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
    perPerson: (price: string) => `${price} pro Person`,
    payOnSite: (price: string) => `${price} pro Person, zahlbar vor Ort`,
    range: (date: string, from: string, to: string) => `${date}, ${from} bis ${to} Uhr`,
    rangeDays: (date: string, from: string, endDate: string, to: string) =>
      `${date}, ${from} Uhr bis ${endDate}, ${to} Uhr`,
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
    signupFailed: "Die Anmeldung hat nicht geklappt. Bitte versuchen Sie es erneut.",
    privacyNote: "Ihre Angaben erhält das Restaurant, um Ihre Anmeldung zu bearbeiten.",
    privacy: "Datenschutz",
    doneTitle: "Anmeldung bestätigt",
    doneText:
      "Sie erhalten gleich eine Bestätigung per E-Mail. Über den Link darin können Sie Ihre Anmeldung ansehen und stornieren.",
    close: "Schließen",
  },
  en: {
    heading: "Events",
    seatsFree: (n: number) => (n === 1 ? "1 seat left" : `${n} seats left`),
    soldOut: "Sold out",
    signUp: "Sign up",
    perPerson: (price: string) => `${price} per person`,
    payOnSite: (price: string) => `${price} per person, payable on site`,
    range: (date: string, from: string, to: string) => `${date}, ${from} to ${to}`,
    rangeDays: (date: string, from: string, endDate: string, to: string) =>
      `${date}, ${from} to ${endDate}, ${to}`,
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
    signupFailed: "The sign-up did not go through. Please try again.",
    privacyNote: "Your details go to the restaurant to handle your sign-up.",
    privacy: "Privacy policy",
    doneTitle: "Sign-up confirmed",
    doneText:
      "You will receive a confirmation by email shortly. The link in it lets you view and cancel your sign-up.",
    close: "Close",
  },
} as const;

type Strings = (typeof STRINGS)[EventsListLang];

function localeFor(lang: EventsListLang): string {
  return lang === "en" ? "en-GB" : "de-DE";
}

// An event takes place on the restaurant's clock; a guest in another time
// zone must not see it shifted to their own.
function fmt(iso: string, lang: EventsListLang, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(localeFor(lang), { timeZone: DEFAULT_TIMEZONE, ...options }).format(new Date(iso));
}

const LONG_DATE: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" };
const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/** "Samstag, 17. Oktober 2026, 19:00 bis 23:00 Uhr" */
export function formatEventRange(startsAt: string, endsAt: string, lang: EventsListLang): string {
  const t = STRINGS[lang];
  const date = fmt(startsAt, lang, LONG_DATE);
  const from = fmt(startsAt, lang, CLOCK);
  const to = fmt(endsAt, lang, CLOCK);
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const sameDay = dateStrInTz(start) === dateStrInTz(end);
  // An evening that ends after midnight is still that evening.
  const sameNight = !sameDay && end.getTime() - start.getTime() <= 18 * 3_600_000 && to <= "06:00";
  if (sameDay || sameNight) return t.range(date, from, to);
  return t.rangeDays(date, from, fmt(endsAt, lang, { weekday: "long", day: "numeric", month: "long" }), to);
}

function formatPrice(cents: number | null, lang: EventsListLang): string | null {
  if (cents == null || cents === 0) return null;
  return new Intl.NumberFormat(localeFor(lang), {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);
}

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
          className="mt-1 py-1 text-sm text-[var(--color-primary-text)] hover:underline"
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
  /** Inside the embed: the sign-up form opens in the page, not on top of it. */
  embedded?: boolean;
  /** Seamless embed: no side padding, like the form above. */
  seamless?: boolean;
}

const EMPTY_FORM = { firstName: "", lastName: "", email: "", phone: "", partySize: 1, notes: "" };

export function EventsList({ slug, heading, lang = "de", privacyUrl, embedded = false, seamless = false }: Props) {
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

  // Back closes the sign-up form instead of leaving the page.
  useHistoryDepth(
    active ? 1 : 0,
    (depth) => {
      if (depth > 0) return false;
      setActive(null);
    },
    "platzeoEvent",
  );
  const close = () => setActive(null);

  function openEvent(ev: PublicEvent) {
    setActive(ev);
    setDone(false);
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
          body: JSON.stringify(form),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // By its code, so the message is in the language of this page.
        setErrorMsg(data && (data.code || data.error) ? translateBookingError(data, resolvedLang) : t.signupFailed);
        return;
      }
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

  const activePrice = active ? formatPrice(active.signupPriceCents, resolvedLang) : null;
  const activeDeadline = active ? deadlineText(active, resolvedLang) : null;
  // One sign-up is one party: as many as are left, and no more than the
  // restaurant takes online (the sign-up route refuses more).
  const partyMax = active
    ? Math.max(1, Math.min(active.seatsRemaining ?? Infinity, maxPartySize ?? Infinity))
    : 1;
  const privacyHref = typeof privacyUrl === "string" && /^https?:\/\/\S+$/i.test(privacyUrl.trim()) ? privacyUrl.trim() : null;

  return (
    <section className="max-w-xl mx-auto pt-10">
      {/* A container of its own, so the side padding follows the width of
          the page like the form card does (also in the admin preview). The
          dialog stays outside: containment would pin its fixed layer here. */}
      <div className="@container">
      <div className={seamless ? "" : "px-2 @xs:px-4 @md:px-6"}>
      <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-4">
        {resolvedHeading}
      </h2>
      {!(embedded && active) && (
      <div className="space-y-3">
        {events.map((ev) => {
          const price = formatPrice(ev.signupPriceCents, resolvedLang);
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
              className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden flex flex-col sm:flex-row"
              style={{ boxShadow: "var(--shadow-ambient)" }}
            >
              {ev.imageUrl && (
                <div
                  className="sm:w-40 h-32 sm:h-auto bg-cover bg-center flex-shrink-0"
                  style={{ backgroundImage: `url(${ev.imageUrl})` }}
                />
              )}
              <div className="p-5 flex-1 min-w-0">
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
                        <p className="font-medium text-[var(--color-on-surface)]">{t.perPerson(price)}</p>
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

      <div className={embedded && !seamless ? "px-2 min-[20rem]:px-4 min-[28rem]:px-6" : undefined}>
      {active && (
        <GuestDialog
          title={active.title}
          subtitle={
            <>
              <p>{formatEventRange(active.startsAt, active.endsAt, resolvedLang)}</p>
              {activePrice && <p>{t.payOnSite(activePrice)}</p>}
              {!done && active.seatsRemaining != null && active.seatsRemaining > 0 && (
                <p>{t.seatsFree(active.seatsRemaining)}</p>
              )}
              {!done && activeDeadline && <p>{activeDeadline}</p>}
            </>
          }
          closeLabel={t.close}
          onClose={close}
          inline={embedded}
        >
          {done ? (
            <div className="text-center py-6" role="status">
              <div className="w-12 h-12 rounded-full bg-[var(--color-primary-text)]/15 flex items-center justify-center mx-auto mb-3">
                <Check className="w-6 h-6 text-[var(--color-primary-text)]" aria-hidden="true" />
              </div>
              <p className="text-base font-semibold text-[var(--color-on-surface)] mb-1">
                {t.doneTitle}
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                {t.doneText}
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
                {t.submit}
              </button>
              <p className="text-xs text-[var(--color-on-surface-variant)]">
                {t.privacyNote}
                {privacyHref && (
                  <>
                    {" "}
                    <a
                      href={privacyHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-[var(--color-on-surface)]"
                    >
                      {t.privacy}
                    </a>
                  </>
                )}
              </p>
            </form>
          )}
        </GuestDialog>
      )}
      </div>
    </section>
  );
}
