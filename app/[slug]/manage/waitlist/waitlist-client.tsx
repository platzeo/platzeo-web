"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { guestTexts } from "@/components/booking/guest-texts";
import { useStepFocus } from "@/components/booking/use-step-focus";
import { PayClient } from "@/components/booking/payment/pay-client";
import { translateBookingError, type BookingLang } from "@/lib/booking-i18n";

export type WaitlistView =
  | { state: "over" }
  | { state: "waiting"; date: string; partySize: number; from: string; to: string }
  | { state: "offered"; date: string; partySize: number; time: string; until: { date: string; time: string; today: boolean }; terms: string | null }
  | { state: "paying"; date: string; partySize: number; time: string; payToken: string }
  /** `asked`: the restaurant took its yes back and has not answered again. */
  | { state: "booked" | "asked" | "cancelled"; date: string; partySize: number; time: string };

const TEXTS = {
  de: {
    uhr: (time: string) => `${time} Uhr`,
    persons: (n: number) => (n === 1 ? "1 Person" : `${n} Personen`),
    window: (from: string, to: string) => (from === to ? `${from} Uhr` : `zwischen ${from} und ${to} Uhr`),
    overTitle: "Dieser Eintrag besteht nicht mehr",
    overText: "Er wurde gelöscht, oder der Tag ist vorbei.",
    waitingTitle: "Sie stehen auf der Warteliste",
    waitingText: "Sobald ein Tisch frei wird, erhalten Sie eine E-Mail. Reserviert ist noch nichts.",
    leave: "Von der Warteliste streichen",
    left: "Sie stehen nicht mehr auf der Warteliste",
    leftText: "Ihre Angaben sind gelöscht.",
    offeredTitle: "Ein Tisch ist für Sie frei",
    until: (until: string) => `Er wird bis ${until} für Sie gehalten.`,
    payingTitle: "Noch ein Schritt",
    accept: "Tisch nehmen",
    decline: "Passt nicht",
    bookedTitle: "Ihr Tisch ist reserviert",
    bookedText: "Die Bestätigung kommt per E-Mail. Darin finden Sie auch den Link zum Ändern oder Absagen.",
    askedTitle: "Ihre Reservierung ist noch nicht bestätigt",
    askedText: "Sobald das Restaurant antwortet, erhalten Sie eine E-Mail.",
    cancelledTitle: "Ihre Reservierung ist storniert",
    failed: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
    call: "Telefon",
  },
  en: {
    uhr: (time: string) => time,
    persons: (n: number) => (n === 1 ? "1 guest" : `${n} guests`),
    window: (from: string, to: string) => (from === to ? from : `between ${from} and ${to}`),
    overTitle: "This entry no longer exists",
    overText: "It was deleted, or the day is over.",
    waitingTitle: "You are on the waitlist",
    waitingText: "You will get an email as soon as a table becomes available. Nothing is reserved yet.",
    leave: "Leave the waitlist",
    left: "You are no longer on the waitlist",
    leftText: "Your details have been deleted.",
    offeredTitle: "A table is available for you",
    until: (until: string) => `It is held for you until ${until}.`,
    payingTitle: "One step left",
    accept: "Take the table",
    decline: "No, thank you",
    bookedTitle: "Your table is reserved",
    bookedText: "The confirmation is on its way by email. It also has the link to change or cancel.",
    askedTitle: "Your reservation is not confirmed yet",
    askedText: "You will get an email as soon as the restaurant answers.",
    cancelledTitle: "Your reservation is cancelled",
    failed: "That did not work. Please try again.",
    call: "Phone",
  },
} as const;

export function WaitlistClient({
  slug,
  token,
  lang,
  view,
  phone,
}: {
  slug: string;
  token: string;
  lang: BookingLang;
  view: WaitlistView;
  phone: string | null;
}) {
  const t = TEXTS[lang];
  const { day } = guestTexts(lang);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(false);

  const heading = useStepFocus<HTMLHeadingElement>(left ? "left" : view.state);

  async function send(action: "accept" | "decline" | "leave") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/booking/${slug}/waitlist/entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action }),
      });
      if (!res.ok) {
        setError(translateBookingError(await res.json().catch(() => ({})), lang));
        // The offer may have run out while the page was open.
        router.refresh();
        return;
      }
      if (action === "leave") setLeft(true);
      else router.refresh();
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }

  const over = left || view.state === "over";
  const title = left
    ? t.left
    : {
        over: t.overTitle,
        waiting: t.waitingTitle,
        offered: t.offeredTitle,
        paying: t.payingTitle,
        booked: t.bookedTitle,
        asked: t.askedTitle,
        cancelled: t.cancelledTitle,
      }[view.state];

  // The table is theirs once the card or the deposit is there.
  if (!left && view.state === "paying") {
    return (
      <div className="max-w-xl mx-auto px-6 py-8 space-y-6">
        <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">{title}</h2>
        <PayClient slug={slug} token={view.payToken} lang={lang} />
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h2 ref={heading} tabIndex={-1} className="font-display text-xl font-semibold text-[var(--color-on-surface)] outline-none">
        {title}
      </h2>
      {over ? (
        <p className="text-sm text-[var(--color-on-surface-variant)]">{left ? t.leftText : t.overText}</p>
      ) : (
        <>
          <div className="text-base text-[var(--color-on-surface)]">
            <p className="font-medium">
              {day(view.date)},{" "}
              {view.state === "waiting" ? t.window(view.from, view.to) : t.uhr(view.time)}
            </p>
            <p>{t.persons(view.partySize)}</p>
          </div>
          {view.state !== "cancelled" && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              {view.state === "waiting"
                ? t.waitingText
                : view.state === "offered"
                  ? t.until(`${view.until.today ? "" : `${day(view.until.date)}, `}${t.uhr(view.until.time)}`)
                  : view.state === "asked"
                    ? t.askedText
                    : t.bookedText}
            </p>
          )}
          {view.state === "offered" && view.terms && <p className="text-sm text-[var(--color-on-surface)]">{view.terms}</p>}
        </>
      )}

      {error && <p role="alert" className="text-sm text-[var(--color-error)]">{error}</p>}

      {!left && view.state === "offered" && (
        <div className="space-y-3">
          <Button size="lg" className="w-full" disabled={busy} onClick={() => send("accept")}>{t.accept}</Button>
          <Button size="lg" variant="secondary" className="w-full" disabled={busy} onClick={() => send("decline")}>{t.decline}</Button>
        </div>
      )}
      {!left && (view.state === "waiting" || view.state === "offered") && (
        <button
          type="button"
          disabled={busy}
          onClick={() => send("leave")}
          className="inline-flex items-center pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline disabled:opacity-50"
        >
          {t.leave}
        </button>
      )}
      {phone && (
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          {t.call}{" "}
          <a href={`tel:${phone.replace(/[^0-9+]/g, "")}`} className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary-text)] hover:underline">
            {phone}
          </a>
        </p>
      )}
    </div>
  );
}
