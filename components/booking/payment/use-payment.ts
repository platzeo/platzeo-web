"use client";

/**
 * The payment part of the booking form: what the restaurant asks for this
 * booking, and paying it. On the booking page the card is entered in the
 * form. In a frame on another website a window of our own opens for it, and
 * the form waits until it is done.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { bookingApi, type OfferedGuarantee } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import type { BookingLang } from "@/lib/booking-errors";
import type { PaymentView } from "@/lib/payments/booking";
import type { PaymentFieldsHandle } from "./payment-fields";
import { paymentTexts } from "./payment-texts";

const WAIT_FOR_WINDOW_MS = 3000;

/** What became of a payment, for the form. */
export type PaymentOutcome =
  | { kind: "done"; status: string }
  /** The table is free again: pick a time once more. */
  | { kind: "over"; message: string }
  /** Something to put right, the table is still held. */
  | { kind: "again"; message: string }
  /** The guest goes on in the other window. */
  | { kind: "elsewhere" };

export function usePayment({
  slug,
  lang,
  place,
  booking,
}: {
  slug: string;
  lang: BookingLang;
  place: "page" | "window";
  /** Null while nothing has to be asked: another step, a small party. */
  booking: { date: string; time: string; partySize: number } | null;
}) {
  const t = paymentTexts(lang);
  const [guarantee, setGuarantee] = useState<OfferedGuarantee | null>(null);
  /** The booking `guarantee` is the answer for. */
  const [answered, setAnswered] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [round, setRound] = useState(0);
  const [ready, setReady] = useState(false);
  const [payment, setPayment] = useState<PaymentView | null>(null);
  const fields = useRef<PaymentFieldsHandle>(null);

  const { date, time, partySize } = booking ?? { date: "", time: "", partySize: 0 };
  const question = booking ? `${date} ${time} ${partySize} ${round}` : null;

  useEffect(() => {
    if (!question) return;
    let gone = false;
    api.booking
      .getGuarantee(slug, { date, time, partySize, lang })
      .then((answer) => {
        if (gone) return;
        setGuarantee(answer.guarantee);
        setAnswered(question);
        setLoadError(false);
      })
      .catch(() => {
        if (!gone) setLoadError(true);
      });
    return () => {
      gone = true;
    };
  }, [slug, lang, question, date, time, partySize]);

  /** Ask once more, after a lost connection or when the terms have changed. */
  const reload = useCallback(() => setRound((n) => n + 1), []);

  // The guest goes back to change something: the table is let go, or their
  // own hold would be in the way of the next try.
  const holds = payment?.state === "open" ? payment.token : null;
  useEffect(() => {
    if (booking || !holds) return;
    void bookingApi.leavePayment(slug, holds).catch(() => {});
    // The hold ends with the step it belongs to.
    setPayment(null);
  }, [booking, holds, slug]);

  function outcomeOf(view: PaymentView, problem: string | null): PaymentOutcome {
    if (view.state === "done") return { kind: "done", status: view.reservation.status };
    if (view.state === "open") return { kind: "again", message: problem ?? t.away };
    const text = view.state === "expired" ? t.timeUp : t.cancelled;
    return { kind: "over", message: view.refund ? `${text} ${t.refund(view.refund)}` : text };
  }

  /** Pay for the table that is held. What counts is what our server hears from Stripe afterwards. */
  async function pay(held: PaymentView): Promise<PaymentOutcome> {
    setPayment(held);
    if (place === "window") return { kind: "elsewhere" };
    let current = held;
    if (!current.stripe) current = await bookingApi.getPayment(slug, held.token);
    if (!current.stripe) return outcomeOf(current, null);
    const problem = await (fields.current?.confirm(current.stripe.clientSecret, current.url) ?? t.loadFailed);
    const outcome = outcomeOf(await bookingApi.getPayment(slug, held.token), problem);
    if (outcome.kind !== "again") setPayment(null);
    return outcome;
  }

  /** In a frame: hear when the other window is done. */
  const waitingFor = place === "window" ? holds : null;
  const onOutcome = useRef<(outcome: PaymentOutcome) => void>(() => {});
  useEffect(() => {
    if (!waitingFor) return;
    const timer = setInterval(async () => {
      const view = await bookingApi.getPayment(slug, waitingFor, { stored: true }).catch((err: unknown) =>
        err instanceof ApiError && err.status === 410 ? null : undefined,
      );
      if (view === undefined || view?.state === "open") return;
      setPayment(null);
      onOutcome.current(view ? outcomeOf(view, null) : { kind: "over", message: t.timeUp });
    }, WAIT_FOR_WINDOW_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, waitingFor]);

  return {
    /** Null: nothing is asked for. */
    guarantee: question && answered === question ? guarantee : null,
    /** The answer is not there yet: the button waits for it. */
    asking: question !== null && answered !== question && !loadError,
    loadError: loadError && question !== null && answered !== question,
    ready: place === "window" || ready,
    setReady,
    fields,
    payment,
    pay,
    reload,
    onOutcome,
  };
}
