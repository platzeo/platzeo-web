"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { translateBookingError, type BookingLang } from "@/lib/booking-i18n";

const TEXTS = {
  de: {
    on: "Keine E-Mails zu Bewertungen mehr?",
    onText: (r: string) => `${r} fragt Sie dann nach einem Besuch nicht mehr. E-Mails zu Ihren Reservierungen erhalten Sie weiter.`,
    end: "Nicht mehr fragen",
    ended: "Sie werden nicht mehr gefragt",
    endedText: "E-Mails zu Ihren Reservierungen erhalten Sie weiter.",
    unknown: "Dieser Link gilt nicht mehr",
    unknownText: "Bitte nehmen Sie den Link aus der neuesten E-Mail.",
    failed: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  },
  en: {
    on: "No more emails about reviews?",
    onText: (r: string) => `${r} will not ask you after a visit any more. You will still get the emails about your reservations.`,
    end: "Do not ask again",
    ended: "You will not be asked again",
    endedText: "You will still get the emails about your reservations.",
    unknown: "This link is no longer valid",
    unknownText: "Please use the link in the latest email.",
    failed: "That did not work. Please try again.",
  },
} as const;

export function EndReviewMails({
  slug,
  token,
  lang,
  restaurantName,
  state: before,
}: {
  slug: string;
  token: string;
  lang: BookingLang;
  restaurantName: string;
  state: "on" | "ended" | "unknown";
}) {
  const t = TEXTS[lang];
  const [state, setState] = useState(before);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function end() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/booking/${slug}/reviews/end?token=${encodeURIComponent(token)}`, { method: "POST" });
      if (res.ok) setState("ended");
      else setError(translateBookingError(await res.json().catch(() => ({})), lang));
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto px-6 py-8 space-y-6">
      <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">{t[state]}</h2>
      <p className="text-sm text-[var(--color-on-surface-variant)]">
        {state === "on" ? t.onText(restaurantName) : state === "ended" ? t.endedText : t.unknownText}
      </p>
      {error && <p role="alert" className="text-sm text-[var(--color-error)]">{error}</p>}
      {state === "on" && (
        <Button size="lg" className="w-full" disabled={busy} onClick={() => void end()}>{t.end}</Button>
      )}
    </div>
  );
}
