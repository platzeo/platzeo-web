"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { bookingApi } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import type { BookingLang } from "@/lib/booking-errors";
import { formatBookingDate, getBookingStrings, translateBookingError } from "@/lib/booking-i18n";
import { formatCents, formatMoment } from "@/lib/payments/guarantee";
import type { PaymentView } from "@/lib/payments/booking";
import { checkoutTexts } from "@/lib/tickets/terms";
import { noticeLinkText } from "@/lib/vouchers/legal";
import { useStepFocus } from "../use-step-focus";
import { PaymentFields, type PaymentFieldsHandle } from "./payment-fields";
import { paymentTexts } from "./payment-texts";
import { TicketCode } from "./ticket-code";

/** How often the page asks again while Stripe is still working on the payment. */
const ASK_AGAIN_MS = 3000;

const AGAIN_CLASS = buttonClass("primary", "lg", "w-full");

/**
 * How a payment stands, and the card fields while it is open. The payment
 * page, the waitlist page and the last step of an event or an activity.
 * `onOver`: paid or ended. `onAgain`: start over in place, else a link to
 * the booking page does.
 */
export function PayClient({
  slug,
  token,
  lang,
  named = false,
  onOver,
  onAgain,
}: {
  slug: string;
  token: string | null;
  lang: BookingLang;
  /** What is booked stands above this already. */
  named?: boolean;
  onOver?: () => void;
  onAgain?: () => void;
}) {
  const t = paymentTexts(lang);
  const c = checkoutTexts(lang);
  const b = getBookingStrings(lang);
  const fields = useRef<PaymentFieldsHandle>(null);
  const [view, setView] = useState<PaymentView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const tellOver = useRef(onOver);
  useEffect(() => {
    tellOver.current = onOver;
  });
  const ended = view !== null && view.state !== "open";
  // The button that was pressed is gone then.
  const over = useStepFocus<HTMLHeadingElement>(view ? view.state : null);
  useEffect(() => {
    if (ended) tellOver.current?.();
  }, [ended]);

  const look = useCallback(async () => {
    if (!token) {
      setFailed(t.linkOver);
      return null;
    }
    try {
      const next = await bookingApi.getPayment(slug, token);
      setView(next);
      setFailed(null);
      return next;
    } catch (err) {
      setFailed(err instanceof ApiError ? translateBookingError(err, lang) : t.awayNoTable);
      return null;
    }
  }, [slug, token, lang, t]);

  useEffect(() => {
    // `look` sets state after the server has answered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void look();
  }, [look]);

  // Back from the bank, or no answer from Stripe: nothing to type, so ask again.
  const waiting = view?.state === "open" && !view.stripe && !busy;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void look(), ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [waiting, look]);

  async function pay() {
    if (!view?.stripe || !fields.current || busy) return;
    setProblem(null);
    const wrong = await fields.current.check();
    if (wrong) return setProblem(wrong);
    setBusy(true);
    const refused = await fields.current.confirm(view.stripe.clientSecret, view.url);
    const next = await look();
    if (next?.state === "open") setProblem(refused ?? (next.purpose === "fee" ? t.awayNoTable : next.voucher ? t.voucher.away : next.ticket ? t.ticket.away : t.away));
    setBusy(false);
  }

  const ticket = view?.ticket ?? null;
  const voucher = view?.voucher ?? null;
  /** The words for what is paid for here; null for a table. */
  const own = voucher ? t.voucher : ticket ? t.ticket : null;
  const again = onAgain ? (
    <button type="button" onClick={onAgain} className={AGAIN_CLASS}>{own?.again ?? t.pickAgain}</button>
  ) : (
    <Link href={`/${voucher ? "gutschein" : ""}?lang=${lang}`} className={AGAIN_CLASS}>{own?.again ?? t.pickAgain}</Link>
  );
  if (failed) {
    return (
      <div className="space-y-6">
        <p role="alert" className="text-sm">{failed}</p>
        {again}
      </div>
    );
  }
  if (!view) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
        <Loader2 className="w-4 h-4 animate-spin" /> {t.working}
      </p>
    );
  }

  const { reservation: r } = view;
  const terms = (
    <p className="text-sm" data-testid="payment-terms">
      {view.text}
      {voucher && (
        <>
          {" "}
          <a href={`/widerruf?lang=${lang}`} target="_blank" rel="noopener" className="underline underline-offset-2">{noticeLinkText(lang)}</a>
        </>
      )}
    </p>
  );
  const visit = `${formatBookingDate(r.date, lang)}, ${r.time}${b.timesUhr ? ` ${b.timesUhr}` : ""}, ${r.partySize} ${r.partySize === 1 ? b.person : b.persons}`;

  if (view.purpose === "fee" && view.state !== "open") {
    return (
      <div role="status" className="space-y-2">
        <h2 ref={over} tabIndex={-1} className="font-display text-xl font-semibold outline-none">{view.state === "done" ? t.feePaid : t.feeOver}</h2>
        {view.state === "done" && <p className="text-sm">{t.feePaidBody(formatCents(view.amount, lang))}</p>}
      </div>
    );
  }
  if (view.state === "done" && voucher) {
    return (
      <div role="status" className="space-y-4">
        <h2 ref={over} tabIndex={-1} className="font-display text-xl font-semibold outline-none">{t.voucher.done}</h2>
        <p className="font-display text-2xl font-semibold tracking-wide" data-testid="voucher-code">{voucher.code}</p>
        <a
          href={`/api/booking/${slug}/voucher?token=${encodeURIComponent(view.token)}`}
          target="_blank"
          rel="noopener"
          className={AGAIN_CLASS}
        >
          {t.voucher.open}
        </a>
        <p className="text-sm text-[var(--color-on-surface-variant)]">{t.voucher.mail}</p>
      </div>
    );
  }
  if (view.state === "done") {
    return (
      <div role="status" className="space-y-2">
        <h2 ref={over} tabIndex={-1} className="font-display text-xl font-semibold outline-none">{ticket ? t.ticket.done : r.status === "pending" ? t.doneRequest : t.doneConfirmed}</h2>
        {ticket && !named && <p className="text-sm font-medium">{ticket.title}</p>}
        <p className="text-sm font-medium">{visit}</p>
        {ticket?.code ? (
          <TicketCode key={ticket.code} slug={slug} code={ticket.code} lang={lang} />
        ) : (
          <p className="text-sm text-[var(--color-on-surface-variant)]">{t.mailComes}</p>
        )}
      </div>
    );
  }
  if (view.state === "refused") {
    return (
      <div className="space-y-2 text-sm">
        <p role="alert">{t.ticket.refused}</p>
        {ticket && <p className="text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">{ticket.seller}</p>}
      </div>
    );
  }
  if (view.state !== "open") {
    return (
      <div className="space-y-6">
        <p role="alert" className="text-sm">
          {view.state === "expired" ? (own ?? t).timeUp : (own ?? t).cancelled} {view.refund && t.refund(view.refund)}
        </p>
        {again}
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {/* What a fee is for comes first, a booking is known. */}
      {view.purpose === "fee" ? (
        terms
      ) : (
        <div className="space-y-1 text-sm">
          {ticket && (!named || voucher) && <p className="font-display text-base font-semibold [overflow-wrap:anywhere]">{ticket.title}</p>}
          {!voucher && <p className="font-medium">{visit}</p>}
          {view.keptUntil && <p className="text-[var(--color-on-surface-variant)]">{t.keptUntil(formatMoment(new Date(view.keptUntil), lang))}</p>}
          {ticket && (
            <dl className="space-y-1 pt-3">
              <div className="flex justify-between gap-4 font-semibold">
                <dt>{c.total}</dt>
                <dd>
                  <span data-testid="payment-total">{formatCents(view.amount, lang)}</span>
                  {ticket.vat && <span className="font-normal"> {ticket.vat}</span>}
                </dd>
              </div>
              <div className="flex justify-between gap-4 text-[var(--color-on-surface-variant)]">
                <dt className="flex-shrink-0">{c.seller}</dt>
                <dd className="text-right [overflow-wrap:anywhere]">{ticket.seller}</dd>
              </div>
            </dl>
          )}
        </div>
      )}
      {view.stripe ? (
        <PaymentFields ref={fields} kind={view.kind} amount={view.amount} stripe={view.stripe} lang={lang} onReady={setReady} />
      ) : (
        <p role="status" className="text-sm text-[var(--color-on-surface-variant)]">{view.purpose === "fee" ? t.awayNoTable : (own ?? t).away}</p>
      )}
      {view.purpose === "booking" && terms}
      {problem && <p role="alert" className="text-sm text-[var(--color-error)]">{problem}</p>}
      <Button onClick={pay} disabled={busy || !ready || !view.stripe} className="w-full h-auto min-h-12 py-2" size="lg">
        {busy ? (
          <span className="flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {t.working}</span>
        ) : (
          view.button
        )}
      </Button>
    </div>
  );
}
