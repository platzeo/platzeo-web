"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { bookingApi } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import type { BookingLang } from "@/lib/booking-errors";
import { formatBookingDate, getBookingStrings, translateBookingError } from "@/lib/booking-i18n";
import { formatCents } from "@/lib/payments/guarantee";
import type { PaymentView } from "@/lib/payments/booking";
import { PaymentFields, type PaymentFieldsHandle } from "./payment-fields";
import { paymentTexts } from "./payment-texts";

/** How often the page asks again while Stripe is still working on the payment. */
const ASK_AGAIN_MS = 3000;

function PickAgain({ lang }: { lang: BookingLang }) {
  return (
    <Link
      href={`/?lang=${lang}`}
      className="gradient-primary primary-edge flex h-12 items-center justify-center rounded-[6px] text-base font-medium text-[var(--color-on-primary)]"
    >
      {paymentTexts(lang).pickAgain}
    </Link>
  );
}

export function PayClient({ slug, token, lang }: { slug: string; token: string | null; lang: BookingLang }) {
  const t = paymentTexts(lang);
  const b = getBookingStrings(lang);
  const fields = useRef<PaymentFieldsHandle>(null);
  const [view, setView] = useState<PaymentView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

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
    if (next?.state === "open") setProblem(refused ?? (next.purpose === "fee" ? t.awayNoTable : t.away));
    setBusy(false);
  }

  if (failed) {
    return (
      <div className="space-y-6">
        <p role="alert" className="text-sm">{failed}</p>
        <PickAgain lang={lang} />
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
  const terms = <p className="text-sm" data-testid="payment-terms">{view.text}</p>;
  const visit = `${formatBookingDate(r.date, lang)}, ${r.time}${b.timesUhr ? ` ${b.timesUhr}` : ""}, ${r.partySize} ${r.partySize === 1 ? b.person : b.persons}`;

  if (view.purpose === "fee" && view.state !== "open") {
    return (
      <div role="status" className="space-y-2">
        <h2 className="font-display text-xl font-semibold">{view.state === "done" ? t.feePaid : t.feeOver}</h2>
        {view.state === "done" && <p className="text-sm">{t.feePaidBody(formatCents(view.amount, lang))}</p>}
      </div>
    );
  }
  if (view.state === "done") {
    return (
      <div role="status" className="space-y-2">
        <h2 className="font-display text-xl font-semibold">{r.status === "pending" ? t.doneRequest : t.doneConfirmed}</h2>
        <p className="text-sm font-medium">{visit}</p>
        <p className="text-sm text-[var(--color-on-surface-variant)]">{t.mailComes}</p>
      </div>
    );
  }
  if (view.state !== "open") {
    return (
      <div className="space-y-6">
        <p role="alert" className="text-sm">
          {view.state === "expired" ? t.timeUp : t.cancelled} {view.refund && t.refund(view.refund)}
        </p>
        <PickAgain lang={lang} />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {/* What a fee is for comes first, a booking is known. */}
      {view.purpose === "fee" ? terms : <p className="text-sm font-medium">{visit}</p>}
      {view.stripe ? (
        <PaymentFields ref={fields} kind={view.kind} amount={view.amount} stripe={view.stripe} lang={lang} onReady={setReady} />
      ) : (
        <p role="status" className="text-sm text-[var(--color-on-surface-variant)]">{view.purpose === "fee" ? t.awayNoTable : t.away}</p>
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
