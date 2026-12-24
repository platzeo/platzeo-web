"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { TimeLinks } from "@/components/directory/time-links";
import { dayName, directoryTexts } from "@/lib/directory/texts";
import type { NearestTimes } from "@/lib/directory/times";
import type { GuestLang } from "@/lib/guest-language";

/*
 * The free times of the restaurants on the screen. A row asks when it comes
 * into view; rows that come together are asked for together.
 */

interface Wanted {
  date: string;
  time: string;
  partySize: number;
  lang: GuestLang;
}
type Answers = Record<string, NearestTimes | "failed">;

/** As in lib/directory/times.ts, which a client component cannot import. */
const AT_ONCE = 12;

const Times = createContext<{ wanted: Wanted; answers: Answers; ask: (slug: string) => void } | null>(null);

export function FreeTimesProvider({ wanted, children }: { wanted: Wanted; children: React.ReactNode }) {
  const { date, time, partySize } = wanted;
  const [answers, setAnswers] = useState<Answers>({});
  const waiting = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    timer.current = null;
    const all = [...waiting.current];
    waiting.current.clear();
    for (let i = 0; i < all.length; i += AT_ONCE) {
      const slugs = all.slice(i, i + AT_ONCE);
      const query = new URLSearchParams({ restaurants: slugs.join(","), date, time, partySize: String(partySize) });
      const times = await fetch(`/api/directory/times?${query}`)
        .then((res) => (res.ok ? (res.json() as Promise<{ times: Record<string, NearestTimes> }>) : null))
        .catch(() => null);
      setAnswers((known) => ({
        ...known,
        ...Object.fromEntries(slugs.map((slug) => [slug, times ? (times.times[slug] ?? { date, times: [] }) : ("failed" as const)])),
      }));
    }
  }, [date, time, partySize]);

  const ask = useCallback(
    (slug: string) => {
      waiting.current.add(slug);
      timer.current ??= setTimeout(() => void flush(), 30);
    },
    [flush],
  );

  const value = useMemo(() => ({ wanted, answers, ask }), [wanted, answers, ask]);
  return <Times.Provider value={value}>{children}</Times.Provider>;
}

export function FreeTimes({
  slug,
  name,
  origin,
  onRequest,
}: {
  slug: string;
  name: string;
  origin: string;
  onRequest: boolean;
}) {
  const times = useContext(Times);
  const place = useRef<HTMLDivElement>(null);
  const ask = times?.ask;

  useEffect(() => {
    const element = place.current;
    if (!element || !ask) return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (!seen.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        ask(slug);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ask, slug]);

  if (!times) return null;
  const answer = times.answers[slug];
  const { date, partySize, lang } = times.wanted;
  const t = directoryTexts(lang);
  return (
    // The height of the buttons from the start: nothing moves when they come.
    <div ref={place} className={onRequest ? "min-h-[4.75rem]" : "min-h-11"} aria-busy={answer === undefined}>
      {answer === "failed" ? (
        <p className="flex min-h-11 items-center">{t.timesFailed}</p>
      ) : answer ? (
        <>
          {answer.date !== date && <p className="mb-1">{t.nextTimes(dayName(answer.date, lang))}</p>}
          <TimeLinks
            times={answer.times}
            onRequest={onRequest}
            name={name}
            origin={origin}
            date={answer.date}
            partySize={partySize}
            lang={lang}
          />
        </>
      ) : null}
    </div>
  );
}
