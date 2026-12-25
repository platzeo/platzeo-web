import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { JsonLd } from "@/components/directory/json-ld";
import { SearchForm } from "@/components/directory/search-form";
import { DirectoryShell } from "@/components/directory/shell";
import { TimeLinks } from "@/components/directory/time-links";
import { headingClass, pageTitleClass, primaryButtonClass, textLinkClass } from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { loadOpening } from "@/lib/closures";
import { guestOrigin } from "@/lib/custom-domain/active";
import { addDaysStr, todayStr } from "@/lib/dates";
import { cuisineNames } from "@/lib/directory/cuisines";
import { listedRestaurant, restaurantExists } from "@/lib/directory/entries";
import { bookingLink, directoryPath, readSearch, restaurantPath, type SearchParams } from "@/lib/directory/search";
import { SPECIAL_DAYS_AHEAD, clockTime, restaurantJsonLd } from "@/lib/directory/structured-data";
import { dayName, directoryTexts, weekday } from "@/lib/directory/texts";
import { freeTimes, loadRestaurantRow, onRequest, timesAllowed } from "@/lib/directory/times";
import { holidayName } from "@/lib/holidays";
import { hoursOfDay } from "@/lib/opening-hours";
import { currentSlugFor } from "@/lib/slug-redirects";

interface Props {
  params: Promise<{ stadt: string; slug: string }>;
  searchParams: Promise<SearchParams>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { lang } = readSearch(await searchParams);
  const t = directoryTexts(lang);
  const entry = await listedRestaurant(slug);
  if (!entry) return { title: t.findTable, robots: { index: false } };
  const meta = marketingMetadata({
    title: `${entry.name}, ${entry.town.name} | platzeo.de`,
    description: entry.text?.slice(0, 300) ?? t.metaRestaurant(entry.name, entry.town.name),
    path: directoryPath(restaurantPath(entry), { lang }),
    lang,
  });
  return {
    ...meta,
    // The restaurant's own booking page is the original.
    alternates: { canonical: `${await guestOrigin(slug)}/` },
    openGraph: { ...meta.openGraph, images: [entry.pictures[0]] },
    twitter: { ...meta.twitter, images: [entry.pictures[0]] },
  };
}

export default async function RestaurantPage({ params, searchParams }: Props) {
  const { stadt, slug } = await params;
  const query = await searchParams;
  const search = readSearch(query);
  const { lang, partySize } = search;
  const t = directoryTexts(lang);
  const entry = await listedRestaurant(slug);

  if (!entry) {
    if (await restaurantExists(slug)) return <Gone lang={lang} />; // with 410, see proxy.ts
    const now = await currentSlugFor(slug);
    const moved = now ? await listedRestaurant(now) : null;
    if (moved) redirect(directoryPath(restaurantPath(moved), search));
    notFound();
  }
  const path = restaurantPath(entry);
  if (stadt !== entry.town.slug) redirect(directoryPath(path, search));

  const today = todayStr();
  const tomorrow = addDaysStr(today, 1);
  // Today and tomorrow, and the day somebody asked for.
  const dates = [...new Set([today, tomorrow, search.date])].sort();
  const [origin, opening, row, allowed] = await Promise.all([
    guestOrigin(slug),
    loadOpening({ id: entry.id, ...entry.place }, today, addDaysStr(today, SPECIAL_DAYS_AHEAD)),
    loadRestaurantRow(entry.id),
    headers().then((h) => timesAllowed({ headers: h }, 1)),
  ]);
  const times = row && allowed ? await freeTimes(row, dates, partySize) : null;
  const week = Array.from({ length: 7 }, (_, i) => hoursOfDay(opening, addDaysStr(today, i)));
  const dayLabel = (date: string) => (date === today ? t.today : date === tomorrow ? t.tomorrow : dayName(date, lang));
  const place = [entry.street, [entry.postcode, entry.town.name].filter(Boolean).join(" ")];
  const [picture, ...morePictures] = entry.pictures;

  return (
    <DirectoryShell lang={lang} otherLanguage={directoryPath(path, { ...search, query: "", lang: lang === "en" ? "de" : "en" })}>
      <JsonLd data={restaurantJsonLd({ entry, origin, opening, today, lang })} />

      <section className="marketing-gutter pt-10 lg:pt-16">
        <h1 className={pageTitleClass}>{entry.name}</h1>
        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-6 lg:mt-8 lg:grid-cols-3 lg:items-end">
          <div className="max-w-[640px] text-lg leading-normal lg:col-span-2 lg:text-xl lg:leading-[1.55]">
            <p className="font-bold text-[var(--color-on-surface)]">{cuisineNames(entry.cuisines, lang).join(", ")}</p>
            {entry.text && <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{entry.text}</p>}
          </div>
          <div className="flex flex-col lg:items-start">
            <a href={bookingLink(origin, { lang })} className={primaryButtonClass}>
              {t.book}
            </a>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- an upload, brought to size when it was stored */}
        <img
          src={picture}
          alt={t.pictureOf(entry.name, 1)}
          fetchPriority="high"
          className="mt-10 aspect-[16/10] w-full rounded-md bg-[var(--color-surface-container)] object-cover lg:mt-14 lg:aspect-[21/9]"
        />
        {morePictures.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-3 lg:mt-8 lg:grid-cols-4 lg:gap-8">
            {morePictures.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element -- see above
              <img
                key={src}
                src={src}
                alt={t.pictureOf(entry.name, i + 2)}
                loading="lazy"
                className="aspect-[4/3] w-full rounded-md bg-[var(--color-surface-container)] object-cover"
              />
            ))}
          </div>
        )}
      </section>

      <section id="tische" className="marketing-gutter grid scroll-mt-24 grid-cols-1 items-start gap-x-8 gap-y-7 pt-16 lg:grid-cols-3 lg:pt-28">
        <h2 className={headingClass}>{t.freeTables}</h2>
        <div className="flex min-w-0 flex-col gap-8 lg:col-span-2">
          <SearchForm search={search} within={`${path}#tische`} />
          {dates.map((date) => (
            <div key={date} className="flex flex-col gap-3">
              <h3 className="text-xl font-bold text-[var(--color-on-surface)]">{dayLabel(date)}</h3>
              {times ? (
                <TimeLinks
                  times={times[date]}
                  onRequest={onRequest(entry, partySize)}
                  name={entry.name}
                  origin={origin}
                  date={date}
                  partySize={partySize}
                  lang={lang}
                />
              ) : (
                <p>{t.timesFailed}</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="marketing-gutter grid grid-cols-1 items-start gap-x-8 gap-y-7 pt-16 lg:grid-cols-3 lg:pt-28">
        <h2 className={headingClass}>{t.hours}</h2>
        <dl className="flex max-w-[640px] flex-col gap-2 text-lg lg:col-span-2">
          {week.map(({ date, shifts, exception }) => (
            <div key={date} className="grid grid-cols-2 gap-x-5">
              <dt className={date === today ? "font-bold text-[var(--color-on-surface)]" : ""}>
                {date === today || date === tomorrow ? dayLabel(date) : weekday(date, lang)}
                {exception?.holiday && <span className="block text-base font-normal">{holidayName(exception.holiday, lang)}</span>}
              </dt>
              <dd className={`tabular-nums ${date === today ? "font-bold text-[var(--color-on-surface)]" : ""}`}>
                {shifts.length === 0
                  ? t.closed
                  : shifts.map((s) => (
                      <span key={s.startTime} className="block">
                        {t.oclock(`${clockTime(s.startTime)} – ${clockTime(s.endTime)}`)}
                      </span>
                    ))}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="marketing-gutter grid grid-cols-1 items-start gap-x-8 gap-y-7 pb-20 pt-16 lg:grid-cols-3 lg:pb-32 lg:pt-28">
        <h2 className={headingClass}>{t.addressHeading}</h2>
        <address className="text-lg not-italic">
          {place.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
          {entry.phone && (
            <a href={`tel:${entry.phone.replace(/[^+\d]/g, "")}`} className={`inline-flex min-h-12 items-center ${textLinkClass}`}>
              {entry.phone}
            </a>
          )}
        </address>
        <div className="flex flex-col items-start text-lg">
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([entry.name, ...place].join(", "))}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex min-h-12 items-center ${textLinkClass}`}
          >
            {t.map}
          </a>
          {entry.menuUrl && (
            <a
              href={entry.menuUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className={`inline-flex min-h-12 items-center ${textLinkClass}`}
            >
              {t.menu}
            </a>
          )}
        </div>
      </section>
    </DirectoryShell>
  );
}

function Gone({ lang }: { lang: "de" | "en" }) {
  const t = directoryTexts(lang);
  return (
    <DirectoryShell lang={lang} otherLanguage={directoryPath("/restaurants", { lang: lang === "en" ? "de" : "en" })}>
      <section className="marketing-gutter flex flex-col items-start gap-8 py-16 lg:py-28">
        <h1 className={headingClass}>{t.goneTitle}</h1>
        <Link href={directoryPath("/restaurants", { lang })} className={primaryButtonClass}>
          {t.findTable}
        </Link>
      </section>
    </DirectoryShell>
  );
}
