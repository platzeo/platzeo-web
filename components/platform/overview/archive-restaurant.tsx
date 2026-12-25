"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ArchiveImpact } from "@/lib/organisation/archive";
import type { CancelAheadReport, UnreachedBooking } from "@/lib/organisation/archive-cancel";
import type { ArchivedLocation } from "@/lib/organisation/overview";
import { formatCents } from "@/lib/payments/guarantee";

/*
 * Archiving a restaurant and bringing it back, on the organisation's
 * overview. Nothing is deleted: an archived restaurant frees its place in
 * the plan, takes no online booking, and its admin can only be looked at,
 * except for the bookings it still has (lib/organisation/archive.ts).
 *
 * When bookings lie ahead the question has two answers: keep them (the team
 * looks after them) or cancel all of them with a mail to each guest
 * (lib/organisation/archive-cancel.ts). Neither is preselected.
 */

const nf = new Intl.NumberFormat("de-DE");
const count = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "include", cache: "no-store", ...init });
  } catch {
    throw new Error("Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(body?.error ?? "Das hat nicht geklappt. Bitte versuchen Sie es erneut.");
    (error as Error & { code?: string }).code = typeof body?.code === "string" ? body.code : undefined;
    throw error;
  }
  return body as T;
}

type Impact = { impact: ArchiveImpact };

/** What lies ahead for the restaurant, as one sentence, or null. */
function aheadSentence(impact: ArchiveImpact): string | null {
  const parts = [
    impact.upcomingReservations > 0
      ? count(impact.upcomingReservations, "Reservierung", "Reservierungen")
      : null,
    impact.upcomingEventSignups > 0
      ? count(impact.upcomingEventSignups, "Anmeldung zu Veranstaltungen", "Anmeldungen zu Veranstaltungen")
      : null,
    impact.upcomingActivityBookings > 0
      ? count(impact.upcomingActivityBookings, "Buchung einer Aktivität", "Buchungen von Aktivitäten")
      : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} und ${parts[parts.length - 1]}`;
  const total = impact.upcomingReservations + impact.upcomingEventSignups + impact.upcomingActivityBookings;
  return `${list} ${total === 1 ? "liegt" : "liegen"} noch vor. Was soll damit geschehen?`;
}

/** What happens to those on the waitlist, or null. */
function waitlistSentence({ waiting }: ArchiveImpact): string | null {
  if (!waiting) return null;
  return `Die Warteliste wird geschlossen. ${count(waiting, "Gast erhält", "Gäste erhalten")} dazu eine E-Mail, offene Angebote enden.`;
}

/** What guests still have on vouchers of the restaurant, or null. */
function vouchersSentence({ openVouchers, vouchersCountElsewhere }: ArchiveImpact): string | null {
  if (openVouchers === 0) return null;
  const left = `Auf verkauften Gutscheinen sind noch ${formatCents(openVouchers, "de")}.`;
  return vouchersCountElsewhere
    ? `${left} Sie gelten weiter in Ihren anderen Restaurants.`
    : `${left} Einlösen kann sie dann niemand mehr, auszahlen und erstatten können Sie weiterhin.`;
}

type Cancelled = Pick<
  CancelAheadReport,
  "reservations" | "eventSignups" | "activityBookings" | "guestsMailed" | "withoutAddress"
> &
  Partial<Pick<CancelAheadReport, "unreached" | "unreachedTotal">>;

/** What archiving did, for the notice the page shows until it is closed. */
export type ArchiveOutcome = {
  text: string;
  /** Cancelled bookings whose guest heard nothing; somebody has to call. */
  unreached: UnreachedBooking[];
  unreachedTotal: number;
};

/** What the cancel option did, as a sentence for the notice after archiving. */
function cancelledSentence(done: Cancelled): string {
  const total = done.reservations + done.eventSignups + done.activityBookings;
  if (total === 0) return "Es lag keine Buchung mehr vor, die abzusagen war.";
  const bookings = `${count(total, "Buchung wurde", "Buchungen wurden")} abgesagt`;
  const mails =
    done.guestsMailed === 0
      ? "es ging keine E-Mail hinaus"
      : `${count(done.guestsMailed, "E-Mail ging", "E-Mails gingen")} an die Gäste`;
  return `${bookings}, ${mails}.`;
}

const WHEN = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Berlin",
});

/** "Tisch für 4 Personen", "Weinabend, 2 Personen". */
function bookingLabel(booking: UnreachedBooking): string {
  const people = booking.partySize ? count(booking.partySize, "Person", "Personen") : null;
  if (booking.kind === "reservation") return people ? `Tisch für ${people}` : "Tisch";
  const what = booking.what || (booking.kind === "event_signup" ? "Veranstaltung" : "Aktivität");
  return people ? `${what}, ${people}` : what;
}

/**
 * Shows the notice. When it begins on the first screen of the page, the page
 * goes to its top: scrolling the notice to its margin left the page 15 to
 * 58 px down, with the title and the header cut at the upper edge (S2CE-2).
 * Further down the notice is scrolled to, below the margin it reserves.
 */
function bringIntoView(el: HTMLElement) {
  let scroller: HTMLElement | null = null;
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && p.scrollHeight > p.clientHeight) {
      scroller = p;
      break;
    }
  }
  const rect = el.getBoundingClientRect();
  const top = scroller ? rect.top - scroller.getBoundingClientRect().top + scroller.scrollTop : rect.top + window.scrollY;
  const screen = scroller ? scroller.clientHeight : window.innerHeight;
  // Enough of it to see what it is; the rest is one scroll away.
  if (top + Math.min(rect.height, 160) <= screen) {
    if (scroller) scroller.scrollTo({ top: 0 });
    else window.scrollTo({ top: 0 });
    return;
  }
  el.scrollIntoView({ block: "start" });
}

/**
 * The result of archiving. It stays until the person closes it, and it comes
 * into view by itself: the button that caused it sits further down the page.
 * Guests who got no mail are named with their phone number, because calling
 * them is the one thing left to do.
 */
export function ArchiveNotice({ outcome, onDismiss }: { outcome: ArchiveOutcome; onDismiss: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    bringIntoView(el);
    el.focus({ preventScroll: true });
  }, [outcome]);

  const { unreached, unreachedTotal } = outcome;
  const more = unreachedTotal - unreached.length;
  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      data-testid="archive-notice"
      className="mb-8 max-w-prose scroll-mt-24 text-sm leading-relaxed text-[var(--color-on-surface)] outline-none"
    >
      <p>{outcome.text}</p>
      {unreachedTotal > 0 && (
        <>
          <p className="mt-3 font-semibold">
            {unreachedTotal === 1
              ? "Ein Gast hat keine Nachricht bekommen. Bitte sagen Sie telefonisch ab:"
              : `${nf.format(unreachedTotal)} Gäste haben keine Nachricht bekommen. Bitte sagen Sie telefonisch ab:`}
          </p>
          <ul className="mt-2 space-y-2" data-testid="archive-unreached">
            {unreached.map((booking) => (
              <li key={`${booking.kind}-${booking.id}`} className="break-words">
                <span className="font-medium">{booking.name || "Ohne Namen"}</span>
                {`, ${bookingLabel(booking)}, ${WHEN.format(new Date(booking.startsAt))} Uhr`}
                <span className="block text-[var(--color-on-surface-variant)]">
                  {booking.phone ? (
                    <>
                      Telefon{" "}
                      <a
                        href={`tel:${booking.phone.replace(/[^\d+]/g, "")}`}
                        className="font-medium text-[var(--color-primary)] underline underline-offset-2"
                      >
                        {booking.phone}
                      </a>
                    </>
                  ) : (
                    "Keine Telefonnummer hinterlegt"
                  )}
                  {" · keine E-Mail-Adresse"}
                </span>
              </li>
            ))}
          </ul>
          {more > 0 && (
            <p className="mt-2 text-[var(--color-on-surface-variant)]">
              {`Und ${count(more, "weitere Buchung", "weitere Buchungen")}: Sie finden sie im Restaurant unter den stornierten Buchungen.`}
            </p>
          )}
        </>
      )}
      <div className="mt-3">
        <Button variant="secondary" size="sm" onClick={onDismiss}>
          {unreachedTotal > 0 ? "Erledigt, Hinweis schließen" : "Hinweis schließen"}
        </Button>
      </div>
    </div>
  );
}

/** Who can still do what in the archived restaurant. */
function teamSentence(impact: ArchiveImpact): string {
  const who =
    impact.devices > 0
      ? "Sie, Ihr Team und die gekoppelten Geräte der Staff App können"
      : impact.staffClosedOut > 0
        ? "Sie und Ihr Team können"
        : "Sie können";
  return `${who} weiterhin ansehen, was die jeweilige Rolle zeigt, und bestehende Buchungen bestätigen, ändern und absagen. Alles andere lässt sich erst wieder ändern, wenn das Restaurant wiederhergestellt ist.`;
}

/**
 * The quiet "Archivieren" action below a location, and the question it opens.
 * `onDone` is called after the restaurant was archived.
 */
export function ArchiveAction({
  restaurant,
  disabled,
  onDone,
}: {
  restaurant: { id: string; name: string };
  disabled?: boolean;
  onDone: (outcome: ArchiveOutcome) => void;
}) {
  const [open, setOpen] = useState(false);
  const [impact, setImpact] = useState<ArchiveImpact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What happens to the bookings that lie ahead; the person has to choose.
  const [ahead, setAhead] = useState<"keep" | "cancel" | null>(null);
  const choiceName = useId();

  async function ask() {
    setOpen(true);
    setError(null);
    setImpact(null);
    setAhead(null);
    try {
      const data = await request<Impact>(`/api/platform/restaurants/${restaurant.id}/archive`);
      setImpact(data.impact);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Angaben konnten nicht geladen werden.");
    }
  }

  async function archive() {
    setBusy(true);
    setError(null);
    try {
      const done = await request<{ backOnline: string[]; cancelled: Cancelled | null }>(
        `/api/platform/restaurants/${restaurant.id}/archive`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true, cancelAhead: ahead === "cancel" }),
        },
      );
      setOpen(false);
      const archived =
        done.backOnline.length > 0
          ? `${restaurant.name} ist archiviert. Der Platz im Tarif ist frei; ${done.backOnline.length === 1 ? "ein Restaurant, das" : `${nf.format(done.backOnline.length)} Restaurants, die`} wegen des Tariflimits offline ${done.backOnline.length === 1 ? "war, ist" : "waren, sind"} wieder online.`
          : `${restaurant.name} ist archiviert. Der Platz im Tarif ist frei.`;
      const cancelled = done.cancelled;
      const unreached = cancelled?.unreached ?? [];
      // An answer without the list (a server one version behind) still says
      // that somebody has to be called.
      const unnamed =
        cancelled && unreached.length === 0 && cancelled.withoutAddress > 0
          ? ` ${count(cancelled.withoutAddress, "Buchung hat", "Buchungen haben")} keine E-Mail-Adresse: Bitte sagen Sie dort telefonisch ab.`
          : "";
      onDone({
        text: cancelled ? `${archived} ${cancelledSentence(cancelled)}${unnamed}` : archived,
        unreached,
        unreachedTotal: cancelled?.unreachedTotal ?? unreached.length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Das Restaurant konnte nicht archiviert werden.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={ask}
        disabled={disabled}
        aria-label={`Restaurant archivieren: ${restaurant.name}`}
        className="-mx-1.5 inline-flex items-center pointer-coarse:min-h-11 cursor-pointer rounded-[4px] px-1.5 py-1 text-sm text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)] disabled:cursor-default disabled:opacity-50"
      >
        Archivieren
      </button>
    );
  }

  const aheadText = impact ? aheadSentence(impact) : null;
  // With bookings ahead the question is only answered once one of the two is chosen.
  const undecided = aheadText !== null && ahead === null;
  const choices = [
    {
      key: "keep" as const,
      label: "Buchungen behalten",
      text: "Sie bleiben gültig. Ihr Team kann sie weiterhin bestätigen, ändern und einzeln absagen; die Gäste werden wie gewohnt am Vortag erinnert und können über ihren Link stornieren.",
    },
    {
      key: "cancel" as const,
      label: "Alle absagen und die Gäste benachrichtigen",
      text: "Für ein Restaurant, das nicht mehr öffnet. Jede dieser Buchungen wird storniert, und jeder Gast mit E-Mail-Adresse erhält sofort die Absage. Das lässt sich nicht in einem Schritt zurücknehmen.",
    },
  ];
  return (
    <div
      role="group"
      aria-label={`${restaurant.name} archivieren`}
      className="mt-4 w-full max-w-xl"
    >
      <p className="text-sm font-semibold text-[var(--color-on-surface)]">{restaurant.name} archivieren?</p>
      <div className="mt-1.5 space-y-1.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        <p>
          Nichts wird gelöscht. Das Restaurant nimmt online keine Buchungen mehr an: Buchungsseite,
          eingebettetes Formular, Veranstaltungen und Aktivitäten zeigen den Hinweis, dass online nicht
          gebucht werden kann. Sein Platz in Ihrem Tarif wird frei.
        </p>
        {impact ? (
          <>
            <p>{teamSentence(impact)}</p>
            {vouchersSentence(impact) && <p className="text-[var(--color-on-surface)]">{vouchersSentence(impact)}</p>}
            {waitlistSentence(impact) && <p className="text-[var(--color-on-surface)]">{waitlistSentence(impact)}</p>}
            {aheadText && (
              <fieldset className="min-w-0 pt-1">
                <legend className="text-[var(--color-on-surface)]">{aheadText}</legend>
                {choices.map((choice) => {
                  const id = `${choiceName}-${choice.key}`;
                  return (
                    <div key={choice.key} className="flex items-start gap-3 py-1.5">
                      <input
                        id={id}
                        type="radio"
                        name={choiceName}
                        checked={ahead === choice.key}
                        disabled={busy}
                        onChange={() => setAhead(choice.key)}
                        aria-describedby={`${id}-text`}
                        className="mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer accent-[var(--color-primary)] disabled:cursor-default"
                      />
                      <div className="min-w-0">
                        <label htmlFor={id} className="block cursor-pointer font-medium text-[var(--color-on-surface)]">
                          {choice.label}
                        </label>
                        <p id={`${id}-text`}>{choice.text}</p>
                      </div>
                    </div>
                  );
                })}
              </fieldset>
            )}
          </>
        ) : (
          !error && <p>Einen Moment …</p>
        )}
        <p>Sie können es jederzeit wiederherstellen, solange Ihr Tarif einen freien Platz hat.</p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm leading-relaxed text-[var(--color-error)]">
          {error}
        </p>
      )}
      {undecided && (
        <p className="mt-2 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          Bitte wählen Sie zuerst, was mit den Buchungen geschehen soll.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="destructive" size="sm" disabled={busy || !impact || undecided} onClick={archive}>
          {busy
            ? "Wird archiviert …"
            : ahead === "cancel"
              ? "Archivieren und alle absagen"
              : "Restaurant archivieren"}
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>
          Abbrechen
        </Button>
      </div>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Europe/Berlin",
});

/** The archived restaurants of the organisation, with the way back. */
export function ArchivedRestaurants({
  archived,
  mayRestore,
  busy,
  onView,
  onRestored,
  onBilling,
}: {
  archived: ArchivedLocation[];
  mayRestore: boolean;
  /** Key of the restaurant that is being opened right now, if any. */
  busy: string | null;
  onView: (id: string) => void;
  onRestored: (message: string) => void;
  /** Opens the billing page; null when there is no restaurant to open it in. */
  onBilling: (() => void) | null;
}) {
  const [restoring, setRestoring] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string; limit: boolean } | null>(null);

  if (archived.length === 0) return null;

  async function restore(location: ArchivedLocation) {
    setRestoring(location.id);
    setError(null);
    try {
      const done = await request<{ status: string; bookingPageActive: boolean }>(
        `/api/platform/restaurants/${location.id}/restore`,
        { method: "POST" },
      );
      onRestored(
        done.status === "setup"
          ? `${location.name} ist wiederhergestellt und wieder in Einrichtung.`
          : done.bookingPageActive
            ? `${location.name} ist wiederhergestellt. Die Buchungsseite ist wieder eingeschaltet.`
            : `${location.name} ist wiederhergestellt. Die Buchungsseite ist ausgeschaltet, wie vor dem Archivieren.`,
      );
    } catch (err) {
      setError({
        id: location.id,
        text: err instanceof Error ? err.message : "Das Restaurant konnte nicht wiederhergestellt werden.",
        limit: (err as { code?: string } | null)?.code === "RESTAURANT_LIMIT_REACHED",
      });
    } finally {
      setRestoring(null);
    }
  }

  return (
    <section aria-labelledby="org-archived-heading" data-testid="org-archived">
      <h2
        id="org-archived-heading"
        className="font-display text-base font-semibold text-[var(--color-on-surface)]"
      >
        Archiviert
      </h2>
      <p className="mt-1 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        Archivierte Restaurants belegen keinen Platz im Tarif und nehmen online keine Buchungen an. Ihre Daten
        sind vollständig vorhanden.
      </p>
      <ul className="mt-4 max-w-3xl">
        {archived.map((location) => (
          <li
            key={location.id}
            data-slug={location.slug}
            className="border-t border-[var(--color-surface-container)] py-4 first:border-t-0"
          >
            <p className="break-words text-sm font-semibold text-[var(--color-on-surface)]">{location.name}</p>
            <p className="break-words text-sm text-[var(--color-on-surface-variant)]">
              {location.city ? `${location.city}, ` : ""}
              {location.archivedAt ? `archiviert am ${DAY.format(new Date(location.archivedAt))}` : "archiviert"}
            </p>
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
              {mayRestore && (
                <button
                  type="button"
                  onClick={() => restore(location)}
                  disabled={restoring !== null || busy !== null}
                  aria-label={`Restaurant wiederherstellen: ${location.name}`}
                  className="-mx-1.5 inline-flex items-center pointer-coarse:min-h-11 cursor-pointer rounded-[4px] px-1.5 py-1 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
                >
                  {restoring === location.id ? "Wird wiederhergestellt …" : "Wiederherstellen"}
                </button>
              )}
              <button
                type="button"
                onClick={() => onView(location.id)}
                disabled={restoring !== null || busy !== null}
                aria-label={`Archiviertes Restaurant ansehen: ${location.name}`}
                className="-mx-1.5 inline-flex items-center pointer-coarse:min-h-11 cursor-pointer rounded-[4px] px-1.5 py-1 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] disabled:cursor-default disabled:opacity-50"
              >
                {busy === location.id ? "Wird geöffnet …" : "Ansehen"}
              </button>
            </div>
            {error?.id === location.id && (
              <p role="alert" className="mt-2 max-w-prose text-sm leading-relaxed text-[var(--color-error)]">
                {error.text}
                {error.limit && onBilling && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={onBilling}
                      className="cursor-pointer font-medium underline underline-offset-2"
                    >
                      Abrechnung öffnen
                    </button>
                  </>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
