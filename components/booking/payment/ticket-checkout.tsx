"use client";

/**
 * The last step of an event sign-up or an activity booking that is paid
 * online. On the booking page the card is entered right here. Inside another
 * website a window of our own opens for it, and this waits until it is done.
 */
import { useEffect, useRef, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { bookingApi } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import type { BookingLang } from "@/lib/booking-errors";
import type { PaymentView } from "@/lib/payments/booking";
import { formatCents } from "@/lib/payments/guarantee";
import { checkoutTexts } from "@/lib/tickets/terms";
import { PayClient } from "./pay-client";
import { paymentTexts } from "./payment-texts";

const WAIT_FOR_WINDOW_MS = 3000;

export function TicketCheckout({
  slug,
  payment,
  lang,
  place,
  onOver,
  onAgain,
}: {
  slug: string;
  payment: PaymentView;
  lang: BookingLang;
  place: "page" | "window";
  /** Paid, or not possible any more: nothing is held for the guest. */
  onOver: () => void;
  /** Start over after the time was up. */
  onAgain: () => void;
}) {
  const t = paymentTexts(lang);
  const [over, setOver] = useState(payment.state !== "open");
  const tell = useRef(onOver);
  useEffect(() => {
    tell.current = onOver;
  });

  const waits = place === "window" && !over;
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(async () => {
      const view = await bookingApi.getPayment(slug, payment.token, { stored: true }).catch((err: unknown) =>
        err instanceof ApiError && err.status === 410 ? null : undefined,
      );
      if (view === undefined || view?.state === "open") return;
      setOver(true);
      tell.current();
    }, WAIT_FOR_WINDOW_MS);
    return () => clearInterval(timer);
  }, [waits, slug, payment.token]);

  if (waits) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{t.ownWindow}</p>
        <a
          href={payment.url}
          target="_blank"
          rel="noopener"
          className={buttonClass("primary", "lg", "w-full")}
        >
          {checkoutTexts(lang).toPayment(formatCents(payment.amount, lang))}
        </a>
      </div>
    );
  }
  return <PayClient slug={slug} token={payment.token} lang={lang} named onOver={onOver} onAgain={onAgain} />;
}
