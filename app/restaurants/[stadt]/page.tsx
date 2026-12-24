import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Results } from "@/components/directory/results";
import { SearchForm } from "@/components/directory/search-form";
import { DirectoryShell, languages } from "@/components/directory/shell";
import { pageTitleClass } from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { allListed, townsOf } from "@/lib/directory/entries";
import { directoryPath, readSearch, type SearchParams } from "@/lib/directory/search";
import { directoryTexts } from "@/lib/directory/texts";
import { TOWN_PAGE_FROM } from "@/lib/directory/towns";

interface Props {
  params: Promise<{ stadt: string }>;
  searchParams: Promise<SearchParams>;
}

const loadTown = async (slug: string) => townsOf(await allListed()).find((town) => town.slug === slug);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const town = await loadTown((await params).stadt);
  if (!town) return {};
  const search = readSearch(await searchParams);
  const t = directoryTexts(search.lang);
  const path = `/restaurants/${town.slug}`;
  const title = t.restaurantsIn(town.name);
  const meta = marketingMetadata({
    title: `${title} | platzeo.de`,
    description: t.metaTown(town.name),
    path: directoryPath(path, { lang: search.lang }),
  });
  const picture = town.entries[0].pictures[0];
  return {
    ...meta,
    alternates: { ...meta.alternates, ...languages(path) },
    openGraph: { ...meta.openGraph, images: [picture] },
    twitter: { ...meta.twitter, images: [picture] },
  };
}

export default async function TownPage({ params, searchParams }: Props) {
  const town = await loadTown((await params).stadt);
  if (!town) notFound();
  const search = readSearch(await searchParams);
  // Too few for a page: the search has them.
  if (town.entries.length < TOWN_PAGE_FROM) redirect(directoryPath("/restaurants", { ...search, query: town.name }));

  const path = `/restaurants/${town.slug}`;
  const { lang } = search;
  return (
    <DirectoryShell lang={lang} otherLanguage={directoryPath(path, { ...search, query: "", lang: lang === "en" ? "de" : "en" })}>
      <section className="marketing-gutter pb-12 pt-12 lg:pb-20 lg:pt-20">
        <h1 className={`${pageTitleClass} mb-8 lg:mb-12`}>{directoryTexts(lang).restaurantsIn(town.name)}</h1>
        <SearchForm search={search} query={town.name} />
      </section>
      <section className="marketing-gutter pb-20 lg:pb-32">
        <Results entries={town.entries} search={{ ...search, query: "" }} path={path} inTown />
      </section>
    </DirectoryShell>
  );
}
