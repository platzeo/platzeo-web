import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Results } from "@/components/directory/results";
import { SearchForm } from "@/components/directory/search-form";
import { DirectoryShell, languages } from "@/components/directory/shell";
import { headingClass, pageTitleClass, textLinkClass } from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { allListed, searchEntries, townPages } from "@/lib/directory/entries";
import { directoryPath, readSearch, type SearchParams } from "@/lib/directory/search";
import { directoryTexts, townTitle } from "@/lib/directory/texts";
import { townSlug } from "@/lib/directory/towns";

interface Props {
  searchParams: Promise<SearchParams>;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const search = readSearch(await searchParams);
  const t = directoryTexts(search.lang);
  const meta = marketingMetadata({
    title: `${t.findTable} | platzeo.de`,
    description: t.metaDescription,
    path: directoryPath("/restaurants", { lang: search.lang }),
    lang: search.lang,
  });
  return {
    ...meta,
    alternates: { ...meta.alternates, ...languages("/restaurants") },
    // What somebody searched for is no page of its own, and neither is an empty list.
    ...(search.query || search.page > 1 || (await allListed()).length === 0
      ? { robots: { index: false, follow: true } }
      : {}),
  };
}

export default async function DirectoryPage({ searchParams }: Props) {
  const search = readSearch(await searchParams);
  const t = directoryTexts(search.lang);
  const all = await allListed();
  const towns = townPages(all);

  // A town with a page of its own answers there.
  const town = search.query ? towns.find((candidate) => candidate.slug === townSlug(search.query)) : undefined;
  if (town) redirect(directoryPath(`/restaurants/${town.slug}`, { ...search, query: "" }));

  const found = search.query ? searchEntries(all, search.query) : all;
  const { lang, date, time, partySize } = search;

  return (
    <DirectoryShell lang={lang} otherLanguage={directoryPath("/restaurants", { ...search, lang: lang === "en" ? "de" : "en" })}>
      <section className="marketing-gutter pb-12 pt-12 lg:pb-20 lg:pt-20">
        <h1 className={`${pageTitleClass} mb-8 lg:mb-12`}>{t.findTable}</h1>
        <SearchForm search={search} />
      </section>
      <section className="marketing-gutter pb-20 lg:pb-32">
        {found.length > 0 ? (
          <Results entries={found} search={search} path="/restaurants" />
        ) : (
          <div className="flex flex-col items-start gap-3 text-lg">
            <p>{all.length > 0 ? t.nothingFound : t.nobodyYet}</p>
            {all.length > 0 && (
              <Link
                href={directoryPath("/restaurants", { lang, date, time, partySize })}
                className={`flex min-h-12 items-center ${textLinkClass}`}
              >
                {t.allRestaurants}
              </Link>
            )}
          </div>
        )}
      </section>
      {towns.length > 0 && (
        <section className="marketing-gutter grid grid-cols-1 gap-x-8 gap-y-6 pb-20 lg:grid-cols-3 lg:pb-32">
          <h2 className={headingClass}>{t.towns}</h2>
          <ul className="grid grid-cols-2 gap-x-8 lg:col-span-2">
            {towns.map((place) => (
              <li key={place.slug}>
                <Link
                  href={directoryPath(`/restaurants/${place.slug}`, { lang })}
                  className={`inline-flex min-h-12 items-center text-lg ${textLinkClass}`}
                >
                  {townTitle(place, lang)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </DirectoryShell>
  );
}
