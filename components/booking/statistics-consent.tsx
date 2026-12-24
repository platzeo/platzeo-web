"use client";

import { useEffect, useRef, useState } from "react";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";
import { SERVICE_LABELS, TRACKING_KINDS, type TrackingConfig } from "@/lib/integrations/services";
import { startStatistics, type StatisticsEvent } from "@/lib/integrations/tracking-client";

const ASK_AGAIN = "platzeo:statistics-ask";
/** An answer is asked for again after a year, and when another service was added. */
const ANSWER_DAYS = 365;

type Answer = { yes: boolean; services: string[]; at: number };

const keyFor = (slug: string) => `platzeo:statistics:${slug}`;

function readAnswer(slug: string, services: string[]): Answer | null {
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(slug)) ?? "null") as Answer | null;
    if (!saved || Date.now() - saved.at > ANSWER_DAYS * 86_400_000) return null;
    return services.every((s) => saved.services.includes(s)) ? saved : null;
  } catch {
    return null;
  }
}

const BUTTON =
  "min-h-9 rounded-md bg-[var(--color-surface-container-high)] px-5 text-sm font-medium text-[var(--color-on-surface)] cursor-pointer hover:bg-[var(--color-surface-container-highest)] pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]";

/**
 * Asks once whether the restaurant's statistics services may be used, and
 * loads them only after a yes. The form does not wait for the answer.
 */
export function StatisticsConsent({ slug, tracking, lang }: { slug: string; tracking: TrackingConfig; lang: BookingLang }) {
  const t = getBookingStrings(lang);
  const services = TRACKING_KINDS.filter((kind) => tracking[kind]);
  const [asking, setAsking] = useState(false);
  const running = useRef<ReturnType<typeof startStatistics> | null>(null);
  // What happened so far, for a yes that comes later. Stays in this tab.
  const seen = useRef<StatisticsEvent[]>([{ name: "view" }]);

  function start() {
    if (running.current) return;
    running.current = startStatistics(tracking, slug);
    seen.current.forEach((event) => running.current?.send(event));
  }

  useEffect(() => {
    const add = (event: StatisticsEvent) => {
      if (event.name === "time" && seen.current.some((e) => e.name === "time")) return;
      seen.current.push(event);
      running.current?.send(event);
    };
    const onStep = (e: Event) => {
      const { step, partySize } = (e as CustomEvent<{ step?: string; partySize?: number }>).detail ?? {};
      if (step === "guest") add({ name: "time", partySize: partySize ?? null });
    };
    const onBooked = (e: Event) => {
      const { status, partySize } = (e as CustomEvent<{ status?: string; partySize?: number }>).detail ?? {};
      add({ name: "booked", partySize: partySize ?? null, status });
    };
    const onAsk = () => setAsking(true);
    window.addEventListener("platzeo:step-changed", onStep);
    window.addEventListener("platzeo:booking-confirmed", onBooked);
    window.addEventListener(ASK_AGAIN, onAsk);
    const answer = readAnswer(slug, services);
    if (answer?.yes) start();
    if (!answer) setAsking(true);
    return () => {
      window.removeEventListener("platzeo:step-changed", onStep);
      window.removeEventListener("platzeo:booking-confirmed", onBooked);
      window.removeEventListener(ASK_AGAIN, onAsk);
      running.current?.stop();
      running.current = null;
    };
    // The page is rendered once per restaurant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function answer(yes: boolean) {
    try {
      localStorage.setItem(keyFor(slug), JSON.stringify({ yes, services, at: Date.now() } satisfies Answer));
    } catch {
      // Private mode: the answer counts until the page is left.
    }
    setAsking(false);
    if (yes) start();
    else {
      running.current?.stop();
      running.current = null;
    }
  }

  if (!asking) return null;
  const names = services.map((s) => (s === "meta" ? "Meta" : SERVICE_LABELS[s]));
  return (
    <div
      role="region"
      aria-label={t.statistics}
      data-testid="statistics-consent"
      className="sticky bottom-0 z-20 border-t border-[var(--color-outline-variant)] bg-[var(--color-surface-container-lowest)]"
    >
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-5 gap-y-2 px-4 py-3">
        <p className="text-sm text-[var(--color-on-surface)]">{t.statisticsAsk(new Intl.ListFormat(lang).format(names))}</p>
        <div className="flex gap-2">
          <button type="button" className={BUTTON} onClick={() => answer(false)}>
            {t.statisticsNo}
          </button>
          <button type="button" className={BUTTON} onClick={() => answer(true)}>
            {t.statisticsYes}
          </button>
        </div>
      </div>
    </div>
  );
}

/** In the footer: the guest can change the answer at any time. */
export function StatisticsLink({ label, className }: { label: string; className: string }) {
  return (
    <button type="button" className={`${className} cursor-pointer`} onClick={() => window.dispatchEvent(new Event(ASK_AGAIN))}>
      {label}
    </button>
  );
}
