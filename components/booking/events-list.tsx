"use client";

import { useEffect, useState, useCallback } from "react";
import { CalendarClock, Users, Loader2, X, Check } from "lucide-react";
import { DEFAULT_TIMEZONE } from "@/lib/dates";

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
  seatsRemaining: number | null;
}

export type EventsListLang = "de" | "en";

const STRINGS = {
  de: {
    heading: "Veranstaltungen",
    seatsFree: (n: number) => (n === 1 ? "1 Platz frei" : `${n} Plätze frei`),
    soldOut: "Ausgebucht",
    signUp: "Anmelden",
    closed: "Geschlossen",
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail",
    phone: "Telefon",
    guests: "Personen",
    notes: "Notiz (optional)",
    submit: "Anmeldung absenden",
    signupFailed: "Anmeldung fehlgeschlagen",
    doneTitle: "Anmeldung bestätigt",
    doneText: "Du erhältst gleich eine Bestätigung per E-Mail.",
    close: "Schließen",
  },
  en: {
    heading: "Events",
    seatsFree: (n: number) => (n === 1 ? "1 seat left" : `${n} seats left`),
    soldOut: "Sold out",
    signUp: "Sign up",
    closed: "Closed",
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phone: "Phone",
    guests: "Guests",
    notes: "Note (optional)",
    submit: "Submit sign-up",
    signupFailed: "Sign-up failed",
    doneTitle: "Sign-up confirmed",
    doneText: "You will receive a confirmation by email shortly.",
    close: "Close",
  },
} as const;

function localeFor(lang: EventsListLang): string {
  return lang === "en" ? "en-GB" : "de-DE";
}

// An event starts on the restaurant's clock; a guest in another time zone
// must not see it shifted to their own.
function formatDateTime(iso: string, lang: EventsListLang): string {
  const d = new Date(iso);
  return d.toLocaleString(localeFor(lang), {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatPrice(cents: number | null, lang: EventsListLang): string | null {
  if (cents == null || cents === 0) return null;
  return new Intl.NumberFormat(localeFor(lang), {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);
}

interface Props {
  slug: string;
  heading?: string;
  /** UI language; defaults to German. Falls back to "de" for unknown values. */
  lang?: EventsListLang;
}

export function EventsList({ slug, heading, lang = "de" }: Props) {
  const t = STRINGS[lang === "en" ? "en" : "de"];
  const resolvedHeading = heading ?? t.heading;
  const [events, setEvents] = useState<PublicEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<PublicEvent | null>(null);
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    partySize: 1,
    notes: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/booking/${slug}/events`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setEvents(data.events ?? []);
    } catch {
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    reload();
  }, [reload]);

  function openEvent(ev: PublicEvent) {
    setActive(ev);
    setDone(false);
    setErrorMsg(null);
    setForm({
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      partySize: 1,
      notes: "",
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!active) return;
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
        throw new Error(data.error || t.signupFailed);
      }
      setDone(true);
      reload();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t.signupFailed);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return null;
  if (events.length === 0) return null;

  return (
    <section className="max-w-xl mx-auto px-6 pb-10">
      <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-4">
        {resolvedHeading}
      </h2>
      <div className="space-y-3">
        {events.map((ev) => {
          const price = formatPrice(ev.signupPriceCents, lang);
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
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                  {ev.title}
                </h3>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-1 flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 flex-shrink-0" />
                  {formatDateTime(ev.startsAt, lang)}
                </p>
                {ev.description && (
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-2 line-clamp-3">
                    {ev.description}
                  </p>
                )}
                <div className="flex items-center justify-between gap-3 mt-3">
                  <div className="text-xs text-[var(--color-on-surface-variant)] flex items-center gap-3 flex-wrap">
                    {ev.signupEnabled && ev.seatsRemaining != null && (
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        {ev.seatsRemaining > 0
                          ? t.seatsFree(ev.seatsRemaining)
                          : t.soldOut}
                      </span>
                    )}
                    {price && (
                      <span className="font-medium text-[var(--color-on-surface)]">
                        {price}
                      </span>
                    )}
                  </div>
                  {ev.signupEnabled && (
                    <button
                      type="button"
                      disabled={!ev.signupOpen}
                      onClick={() => openEvent(ev)}
                      className="text-xs font-bold uppercase tracking-[0.05em] px-3 py-1.5 rounded-md bg-[var(--color-primary)] text-[var(--color-on-primary)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      {ev.signupOpen ? t.signUp : t.closed}
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {active && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setActive(null)}
          />
          <div className="relative bg-[var(--color-surface-container-lowest)] w-full sm:max-w-md sm:rounded-xl rounded-t-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between p-5 border-b border-[var(--color-surface-container)]">
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                  {active.title}
                </h3>
                <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                  {formatDateTime(active.startsAt, lang)}
                </p>
              </div>
              <button
                onClick={() => setActive(null)}
                aria-label={t.close}
                className="w-8 h-8 -mt-1 -mr-1 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              {done ? (
                <div className="text-center py-6">
                  <div className="w-12 h-12 rounded-full bg-[var(--color-primary-text)]/15 flex items-center justify-center mx-auto mb-3">
                    <Check className="w-6 h-6 text-[var(--color-primary-text)]" />
                  </div>
                  <p className="text-base font-semibold text-[var(--color-on-surface)] mb-1">
                    {t.doneTitle}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {t.doneText}
                  </p>
                </div>
              ) : (
                <form onSubmit={submit} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.firstName}
                      </label>
                      <input
                        required
                        value={form.firstName}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, firstName: e.target.value }))
                        }
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.lastName}
                      </label>
                      <input
                        required
                        value={form.lastName}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, lastName: e.target.value }))
                        }
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                      {t.email}
                    </label>
                    <input
                      type="email"
                      required
                      value={form.email}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, email: e.target.value }))
                      }
                      className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.phone}
                      </label>
                      <input
                        type="tel"
                        value={form.phone}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, phone: e.target.value }))
                        }
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.guests}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={active.seatsRemaining ?? undefined}
                        required
                        value={form.partySize}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            partySize: Math.max(
                              1,
                              parseInt(e.target.value, 10) || 1,
                            ),
                          }))
                        }
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                      {t.notes}
                    </label>
                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={form.notes}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, notes: e.target.value }))
                      }
                      className="w-full text-sm bg-transparent border border-[var(--color-outline-variant)] rounded-md p-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
                    />
                  </div>
                  {errorMsg && (
                    <div className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm">
                      {errorMsg}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-md bg-[var(--color-primary)] text-[var(--color-on-primary)] text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    {t.submit}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
