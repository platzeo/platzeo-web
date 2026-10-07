"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import {
  Gamepad2,
  Loader2,
  X,
  Check,
  Clock,
  ArrowLeft,
} from "lucide-react";
import {
  computeResourcePriceCents,
  formatPriceCents,
  priceLabelFor,
  type ResourcePriceMode,
} from "@/lib/resource-pricing";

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
}

interface SlotsResponse {
  slots: { time: string; available: boolean }[];
  durationMinutes: number;
}

type Step = "select" | "configure" | "form" | "done";

export type ActivitiesLang = "de" | "en";

const STRINGS = {
  de: {
    heading: "Aktivität reservieren",
    cardMeta: (maxPersons: number, minDur: number, maxDur: number) =>
      `bis ${maxPersons} Pers · ${minDur}–${maxDur} min`,
    requestNote: "Anfrage – wird vom Restaurant bestätigt",
    back: "Zurück",
    close: "Schließen",
    date: "Datum",
    guests: "Personen",
    duration: "Dauer",
    minutes: (n: number) => `${n} min`,
    hours: (h: number) => `${h} h`,
    hoursMinutes: (h: number, m: number) => `${h} h ${m} min`,
    estimatedPrice: "Voraussichtlicher Preis:",
    time: "Uhrzeit",
    loadingSlots: "Slots werden geladen…",
    noSlotsAvailable: "Keine Slots verfügbar",
    connectionError: "Verbindungsfehler",
    noFreeTimes:
      "Keine freien Zeiten – bitte anderes Datum oder kürzere Dauer wählen.",
    next: "Weiter",
    summary: (
      name: string,
      date: string,
      time: string,
      persons: number,
      minutes: number,
    ) =>
      `${name} am ${date} um ${time} Uhr · ${persons} ${
        persons === 1 ? "Person" : "Personen"
      } · ${minutes} min`,
    firstName: "Vorname",
    lastName: "Nachname",
    email: "E-Mail",
    phone: "Telefon",
    notes: "Notiz (optional)",
    bookingFailed: "Buchung fehlgeschlagen",
    submit: "Reservierung absenden",
    requestSent: "Anfrage gesendet",
    bookingConfirmed: "Buchung bestätigt",
    confirmationEmail: "Eine Bestätigung kommt gleich per E-Mail.",
  },
  en: {
    heading: "Book an activity",
    cardMeta: (maxPersons: number, minDur: number, maxDur: number) =>
      `up to ${maxPersons} guests · ${minDur}–${maxDur} min`,
    requestNote: "Request – to be confirmed by the restaurant",
    back: "Back",
    close: "Close",
    date: "Date",
    guests: "Guests",
    duration: "Duration",
    minutes: (n: number) => `${n} min`,
    hours: (h: number) => `${h} h`,
    hoursMinutes: (h: number, m: number) => `${h} h ${m} min`,
    estimatedPrice: "Estimated price:",
    time: "Time",
    loadingSlots: "Loading time slots…",
    noSlotsAvailable: "No time slots available",
    connectionError: "Connection error",
    noFreeTimes:
      "No free times – please choose another date or a shorter duration.",
    next: "Next",
    summary: (
      name: string,
      date: string,
      time: string,
      persons: number,
      minutes: number,
    ) =>
      `${name} on ${date} at ${time} · ${persons} ${
        persons === 1 ? "guest" : "guests"
      } · ${minutes} min`,
    firstName: "First name",
    lastName: "Last name",
    email: "Email",
    phone: "Phone",
    notes: "Note (optional)",
    bookingFailed: "Booking failed",
    submit: "Submit reservation",
    requestSent: "Request sent",
    bookingConfirmed: "Booking confirmed",
    confirmationEmail: "A confirmation will arrive by email shortly.",
  },
} as const;

function localeFor(lang: ActivitiesLang): string {
  return lang === "en" ? "en-GB" : "de-DE";
}

interface Props {
  slug: string;
  heading?: string;
  /** UI language; defaults to German. Falls back to "de" for unknown values. */
  lang?: ActivitiesLang;
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function todayDateStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDateStr(date: string, days: number): string {
  const d = new Date(date + "T00:00:00");
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function combineDateTime(date: string, time: string, plusMinutes = 0): string {
  const [h, m] = time.split(":").map(Number);
  const d = new Date(date + "T00:00:00");
  d.setHours(h, m + plusMinutes, 0, 0);
  return d.toISOString();
}

/** "2026-09-09" → "09.09.2026" (de) / "09/09/2026" (en-GB). */
function formatDateStr(date: string, lang: ActivitiesLang): string {
  const d = new Date(date + "T00:00:00");
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString(localeFor(lang), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function ActivitiesSection({ slug, heading, lang = "de" }: Props) {
  const resolvedLang: ActivitiesLang = lang === "en" ? "en" : "de";
  const t = STRINGS[resolvedLang];
  const locale = localeFor(resolvedLang);
  const resolvedHeading = heading ?? t.heading;

  const [resources, setResources] = useState<PublicResource[]>([]);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("select");
  const [selected, setSelected] = useState<PublicResource | null>(null);

  const [date, setDate] = useState(todayDateStr());
  const [duration, setDuration] = useState(60);
  const [partySize, setPartySize] = useState(2);
  const [time, setTime] = useState<string | null>(null);

  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slots, setSlots] = useState<SlotsResponse["slots"]>([]);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    notes: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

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
    for (const r of resources) {
      const key = r.categoryId;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(r);
    }
    return buckets;
  }, [resources]);

  const fetchSlots = useCallback(async () => {
    if (!selected) return;
    setSlotsLoading(true);
    setSlotsError(null);
    try {
      const url = `/api/booking/${slug}/resources/${selected.id}/slots?date=${date}&partySize=${partySize}&durationMinutes=${duration}`;
      const res = await fetch(url, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setSlots([]);
        setSlotsError(data.error || t.noSlotsAvailable);
      } else {
        setSlots(data.slots ?? []);
      }
    } catch {
      setSlots([]);
      setSlotsError(t.connectionError);
    } finally {
      setSlotsLoading(false);
    }
  }, [selected, slug, date, partySize, duration, t]);

  useEffect(() => {
    if (step === "configure" && selected) {
      fetchSlots();
    }
  }, [step, selected, fetchSlots]);

  function chooseResource(r: PublicResource) {
    setSelected(r);
    setDuration(r.minDurationMinutes);
    setPartySize(Math.min(2, r.maxPartySize));
    setTime(null);
    setStep("configure");
  }

  function backToSelect() {
    setSelected(null);
    setTime(null);
    setStep("select");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !time) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const startsAt = combineDateTime(date, time);
      const endsAt = combineDateTime(date, time, duration);
      const res = await fetch(`/api/booking/${slug}/resources/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resourceId: selected.id,
          startsAt,
          endsAt,
          partySize,
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          phone: form.phone,
          notes: form.notes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t.bookingFailed);
      setStep("done");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t.bookingFailed);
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

  // Build duration options between min/max in slot-interval steps
  const durationOptions = selected
    ? Array.from(
        {
          length:
            Math.floor(
              (selected.maxDurationMinutes - selected.minDurationMinutes) /
                selected.slotIntervalMinutes,
            ) + 1,
        },
        (_, i) =>
          selected.minDurationMinutes + i * selected.slotIntervalMinutes,
      )
    : [];

  const maxDate = addDateStr(todayDateStr(), selected?.maxAdvanceDays ?? 60);

  function formatDuration(d: number): string {
    if (d < 60) return t.minutes(d);
    if (d % 60 === 0) return t.hours(d / 60);
    return t.hoursMinutes(Math.floor(d / 60), d % 60);
  }

  return (
    <section className="max-w-xl mx-auto px-6 pb-10">
      <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-4">
        {resolvedHeading}
      </h2>
      <div className="space-y-6">
        {Array.from(grouped.entries()).map(([catId, list]) => {
          const cat = catId ? categories.find((c) => c.id === catId) : null;
          return (
            <div key={catId ?? "_none"}>
              {cat && (
                <h3 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
                  {cat.name}
                </h3>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {list.map((r) => {
                  const priceLbl = priceLabelFor(
                    r.priceMode,
                    r.priceCents,
                    resolvedLang,
                  );
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setOpen(true);
                        chooseResource(r);
                      }}
                      className="text-left bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden flex flex-col hover:shadow-lg transition-shadow"
                      style={{ boxShadow: "var(--shadow-ambient)" }}
                    >
                      {r.imageUrl ? (
                        <div
                          className="h-24 bg-cover bg-center"
                          style={{ backgroundImage: `url(${r.imageUrl})` }}
                        />
                      ) : (
                        <div className="h-24 gradient-primary flex items-center justify-center">
                          <Gamepad2 className="w-8 h-8 text-white/60" />
                        </div>
                      )}
                      <div className="p-4 flex-1 flex flex-col">
                        <p className="font-semibold text-[var(--color-on-surface)]">
                          {r.name}
                        </p>
                        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                          {t.cardMeta(
                            r.maxPartySize,
                            r.minDurationMinutes,
                            r.maxDurationMinutes,
                          )}
                        </p>
                        {priceLbl && (
                          <p className="text-xs font-medium text-[var(--color-on-surface)] mt-1">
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

      {open && selected && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
          />
          <div className="relative bg-[var(--color-surface-container-lowest)] w-full sm:max-w-md sm:rounded-xl rounded-t-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between p-5 border-b border-[var(--color-surface-container)]">
              <div className="flex items-center gap-2 min-w-0">
                {step !== "select" && step !== "done" && (
                  <button
                    onClick={() => {
                      if (step === "form") setStep("configure");
                      else backToSelect();
                    }}
                    aria-label={t.back}
                    className="w-8 h-8 -ml-2 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <div className="min-w-0">
                  <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] truncate">
                    {selected.name}
                  </h3>
                  {selected.confirmationMode === "request" && (
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      {t.requestNote}
                    </p>
                  )}
                </div>
              </div>
              <button
                onClick={() => setOpen(false)}
                aria-label={t.close}
                className="w-8 h-8 -mt-1 -mr-1 flex items-center justify-center rounded-md text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5">
              {step === "configure" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.date}
                      </label>
                      <input
                        type="date"
                        value={date}
                        min={todayDateStr()}
                        max={maxDate}
                        onChange={(e) => {
                          setDate(e.target.value);
                          setTime(null);
                        }}
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.guests}
                      </label>
                      <input
                        type="number"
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
                          setTime(null);
                        }}
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                      {t.duration}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {durationOptions.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => {
                            setDuration(d);
                            setTime(null);
                          }}
                          className={
                            "px-3 py-1.5 rounded-md text-xs font-medium border " +
                            (d === duration
                              ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                              : "border-[var(--color-outline-variant)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)]")
                          }
                        >
                          {formatDuration(d)}
                        </button>
                      ))}
                    </div>
                  </div>
                  {previewPrice > 0 && (
                    <p className="text-sm text-[var(--color-on-surface-variant)] flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {t.estimatedPrice}{" "}
                      <strong className="text-[var(--color-on-surface)] ml-1">
                        {formatPriceCents(previewPrice, locale)}
                      </strong>
                    </p>
                  )}
                  <div>
                    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-2">
                      {t.time}
                    </label>
                    {slotsLoading ? (
                      <div className="text-sm text-[var(--color-on-surface-variant)] flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t.loadingSlots}
                      </div>
                    ) : slotsError ? (
                      <div className="text-sm text-[var(--color-on-surface-variant)]">
                        {slotsError}
                      </div>
                    ) : slots.length === 0 ? (
                      <p className="text-sm text-[var(--color-on-surface-variant)]">
                        {t.noFreeTimes}
                      </p>
                    ) : (
                      <div className="grid grid-cols-4 gap-2">
                        {slots.map((s) => (
                          <button
                            key={s.time}
                            type="button"
                            disabled={!s.available}
                            onClick={() => setTime(s.time)}
                            className={
                              "px-2 py-2 rounded-md text-sm font-medium border transition-colors " +
                              (s.time === time
                                ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]"
                                : s.available
                                  ? "border-[var(--color-outline-variant)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-low)]"
                                  : "border-[var(--color-outline-variant)] text-[var(--color-on-surface-variant)] opacity-30 cursor-not-allowed")
                            }
                          >
                            {s.time}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!time}
                    onClick={() => setStep("form")}
                    className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-md bg-[var(--color-primary)] text-[var(--color-on-primary)] text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {t.next}
                  </button>
                </div>
              )}

              {step === "form" && time && (
                <form onSubmit={submit} className="space-y-3">
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {t.summary(
                      selected.name,
                      formatDateStr(date, resolvedLang),
                      time,
                      partySize,
                      duration,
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
                      <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] block mb-1">
                        {t.firstName}
                      </label>
                      <input
                        required
                        value={form.firstName}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, firstName: e.target.value }))
                        }
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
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
                        className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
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
                      className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
                    />
                  </div>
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
                      className="w-full text-sm bg-transparent border-b border-[var(--color-outline-variant)] py-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
                    />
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
                      className="w-full text-sm bg-transparent border border-[var(--color-outline-variant)] rounded-md p-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)]"
                    />
                  </div>
                  {submitError && (
                    <div className="rounded-md bg-[var(--color-error-container)] text-[var(--color-on-error-container)] p-3 text-sm">
                      {submitError}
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

              {step === "done" && (
                <div className="text-center py-6">
                  <div className="w-12 h-12 rounded-full bg-[var(--color-primary)]/15 flex items-center justify-center mx-auto mb-3">
                    <Check className="w-6 h-6 text-[var(--color-primary)]" />
                  </div>
                  <p className="text-base font-semibold text-[var(--color-on-surface)] mb-1">
                    {selected.confirmationMode === "request"
                      ? t.requestSent
                      : t.bookingConfirmed}
                  </p>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {t.confirmationEmail}
                  </p>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="mt-4 text-sm font-medium text-[var(--color-primary)]"
                  >
                    {t.close}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
