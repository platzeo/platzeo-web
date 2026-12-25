"use client";

import { useState } from "react";
import type { BookingLang } from "@/lib/booking-errors";
import { paymentTexts } from "./payment-texts";

/** The square a guest shows at the door. The picture comes from us and says nothing about the guest. */
export function TicketCode({ slug, code, lang }: { slug: string; code: string; lang: BookingLang }) {
  const t = paymentTexts(lang);
  const [failed, setFailed] = useState(false);
  return (
    <div className="space-y-2" data-testid="ticket-code">
      <p className="text-sm">{t.showCode}</p>
      {failed ? (
        <p className="text-sm text-[var(--color-on-surface-variant)]">{t.codeFailed}</p>
      ) : (
        // White behind it in the dark theme too, or no camera reads it.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/booking/${slug}/ticket?code=${encodeURIComponent(code)}`}
          alt={t.codeAlt}
          width={220}
          height={220}
          onError={() => setFailed(true)}
          className="h-[220px] w-[220px] bg-white"
        />
      )}
    </div>
  );
}
