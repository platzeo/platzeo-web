import { bookingLink } from "@/lib/directory/search";
import { directoryTexts } from "@/lib/directory/texts";
import type { GuestLang } from "@/lib/guest-language";

/** Free times, each a link into the booking form with day, time and party filled in. */
export function TimeLinks({
  times,
  onRequest,
  name,
  origin,
  date,
  partySize,
  lang,
}: {
  times: readonly string[];
  /** The restaurant answers by hand: said above the times. */
  onRequest: boolean;
  name: string;
  /** The restaurant's booking page. */
  origin: string;
  date: string;
  partySize: number;
  lang: GuestLang;
}) {
  const t = directoryTexts(lang);
  if (times.length === 0) return <p className="flex min-h-11 items-center">{t.noTimes}</p>;
  return (
    <>
      {onRequest && <p className="mb-1">{t.onRequest}</p>}
      <ul aria-label={t.timesFor(name)} className="grid max-w-3xl grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
        {times.map((time) => (
          <li key={time}>
            <a
              href={bookingLink(origin, { date, time, partySize, lang })}
              className="flex min-h-11 items-center justify-center rounded-md bg-[var(--color-primary)] px-3 font-bold tabular-nums text-white transition-colors hover:bg-[var(--color-primary-hover)]"
            >
              {time}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
