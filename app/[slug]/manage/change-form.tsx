"use client";

/**
 * Another day, time or number of guests. The calendar and the times are
 * those of the booking page, asked with the link of the reservation, so its
 * own table counts as free. What is fully booked, or needs a yes, goes to
 * the restaurant as a request; the reservation stays until then.
 */
import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { guestTexts } from "@/components/booking/guest-texts";
import { paymentTexts } from "@/components/booking/payment/payment-texts";
import { MonthCalendar, PartySizePicker, TimeSlotPicker } from "@/components/booking/pickers";
import { useBookingDays } from "@/components/booking/use-booking-days";
import { Button } from "@/components/ui/button";
import { getBookingStrings, translateBookingError, type BookingLang } from "@/lib/booking-i18n";
import type { AskReason, ChangeTerms } from "@/lib/guest-change";
import { cn } from "@/lib/utils";

export interface CurrentVisit {
  date: string;
  time: string;
  partySize: number;
  status: string;
  revision: number;
}

export function ChangeForm({
  slug,
  heading,
  token,
  lang,
  current,
  limits,
  onDone,
  onStale,
  onBack,
}: {
  slug: string;
  /** Gets the focus when the form opens. */
  heading: React.RefObject<HTMLHeadingElement | null>;
  token: string;
  lang: BookingLang;
  current: CurrentVisit;
  limits: {
    minPartySize: number;
    maxPartySize: number;
    /** Up to so many the restaurant answers a request; null: it wants none. */
    groupMax: number | null;
    maxAdvanceDays: number;
  };
  onDone: (status: "changed" | "requested") => void;
  /** Staff changed the reservation while the guest was choosing. */
  onStale: (message: string) => void;
  onBack: () => void;
}) {
  const t = getBookingStrings(lang);
  const g = guestTexts(lang);
  const uid = useId();
  const [partySize, setPartySize] = useState(current.partySize);
  const [date, setDate] = useState(current.date);
  const [time, setTime] = useState(current.time);
  const [error, setError] = useState<string | null>(null);
  /** The server said that the restaurant has to agree. */
  const [needsYes, setNeedsYes] = useState<AskReason | null>(null);
  /** A card or a deposit is due with the yes. Sent back once the guest has read them. */
  const [terms, setTerms] = useState<ChangeTerms | null>(null);
  const [sending, setSending] = useState(false);

  const days = useBookingDays({
    slug,
    lang,
    partySize,
    date,
    maxAdvanceDays: limits.maxAdvanceDays,
    token,
    group: partySize > limits.maxPartySize,
  });
  const loaded = days.times !== null;
  const list = days.times ?? [];
  // The time the guest has can stay, also when nobody could book it any more.
  const sameDay = date === current.date;
  const times =
    sameDay && loaded && !list.some((s) => s.time === current.time)
      ? [...list, { time: current.time, available: true, requestMode: false }].sort((a, b) => a.time.localeCompare(b.time))
      : list;
  const chosen = times.find((s) => s.time === time);
  const moves = !sameDay || time !== current.time;
  const changed = moves || partySize !== current.partySize;
  const fewerOnly = !moves && partySize < current.partySize;
  const ask: AskReason | null = !changed || fewerOnly || !chosen
    ? null
    : !chosen.available
      ? "full"
      : chosen.requestMode && current.status === "confirmed"
        ? "by_hand"
        : needsYes;

  function pick(next: { date?: string; time?: string; partySize?: number }) {
    setError(null);
    setNeedsYes(null);
    setTerms(null);
    if (next.date !== undefined) setDate(next.date);
    if (next.time !== undefined) setTime(next.time);
    if (next.partySize !== undefined) setPartySize(next.partySize);
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token, kind: "reservation", action: "change", date, time, partySize, asRequest: ask !== null, terms: terms?.id, revision: current.revision,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        onDone(body.status === "requested" ? "requested" : "changed");
      } else if (body.code === "CHANGE_STALE") {
        onStale(translateBookingError(body, lang));
      } else if (body.canRequest) {
        // Somebody was faster, or the rule is one only the server knows.
        setNeedsYes(body.reason);
        setTerms(body.terms ?? null);
        // What stood there before has changed meanwhile.
        if (terms) setError(paymentTexts(lang).termsChanged);
      } else {
        setError(translateBookingError(body, lang));
      }
    } catch {
      setError(g.tryAgain);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-6">
      <h2 ref={heading} tabIndex={-1} className="font-display text-xl font-semibold text-[var(--color-on-surface)] outline-none">
        {g.change}
      </h2>
      <p className="text-sm text-[var(--color-on-surface-variant)]">
        {g.soFar(`${g.day(current.date)}, ${g.uhr(current.time)}, ${g.persons(current.partySize)}`)}
      </p>
      <div>
        <p id={`${uid}-party`} className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">{t.summaryPersons}</p>
        <PartySizePicker
          labelledBy={`${uid}-party`}
          variant="stepper"
          value={partySize}
          min={Math.min(limits.minPartySize, current.partySize)}
          max={Math.max(limits.maxPartySize, limits.groupMax ?? 0, current.partySize)}
          onChange={(n) => pick({ partySize: n })}
          t={t}
        />
      </div>

      <div>
        <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">{t.date}</p>
        <div aria-busy={days.busy} className={cn("transition-opacity", days.busy && "opacity-60")}>
          <MonthCalendar {...days.calendar} fullSelectable value={date} onSelect={(day) => pick({ date: day })} lang={lang} />
        </div>
        {days.error && <p role="alert" className="mt-3 text-sm text-[var(--color-error)]">{days.error}</p>}
      </div>

      <div>
        <p id={`${uid}-time`} className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">
          {t.time}, {g.day(date)}
        </p>
        {!loaded ? (
          <p className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
            <Loader2 className="w-4 h-4 animate-spin" />
            {t.checkingAvailability}
          </p>
        ) : times.length === 0 ? (
          <p className="text-sm text-[var(--color-on-surface-variant)]">{t.noTimes}</p>
        ) : (
          <TimeSlotPicker
            labelledBy={`${uid}-time`}
            variant="buttons"
            slots={times}
            marked={sameDay ? current.time : undefined}
            value={time}
            onChange={(next) => pick({ time: next })}
            t={t}
            lang={lang}
          />
        )}
      </div>

      {ask && (
        <p role="status" className="text-sm text-[var(--color-on-surface)]">
          {ask === "full" ? g.askFull : g.askByHand} {g.askKeeps}
        </p>
      )}
      {ask && terms && (
        <div role="status" className="space-y-2 text-sm text-[var(--color-on-surface)]">
          <p>{g.askThenPay(terms.kind === "card", terms.hours)}</p>
          <p data-testid="payment-terms">{terms.text}</p>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-[var(--color-error)]">{error}</p>}

      <div className="flex gap-3">
        <Button variant="secondary" size="lg" className="px-4" onClick={onBack} disabled={sending}>
          {g.changeBack}
        </Button>
        <Button size="lg" className="flex-1 px-4 whitespace-nowrap" onClick={send} disabled={sending || !changed || !chosen}>
          {sending ? g.changing : ask ? g.askSend : g.changeSave}
        </Button>
      </div>
    </div>
  );
}
