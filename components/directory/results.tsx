import Link from "next/link";
import { EntryRow } from "@/components/directory/entry-row";
import { FreeTimes, FreeTimesProvider } from "@/components/directory/free-times";
import { textLinkClass } from "@/components/marketing/page-shell";
import { guestOrigin } from "@/lib/custom-domain/active";
import type { DirectoryEntry } from "@/lib/directory/entries";
import { directoryPath, restaurantPath, type TableSearch } from "@/lib/directory/search";
import { directoryTexts } from "@/lib/directory/texts";
import { onRequest } from "@/lib/directory/times";

const PER_PAGE = 24;

/** The restaurants of a search or a town, one page of them. */
export async function Results({
  entries,
  search,
  path,
  inTown = false,
}: {
  entries: readonly DirectoryEntry[];
  search: TableSearch;
  /** The page itself, for the links to its other pages. */
  path: string;
  inTown?: boolean;
}) {
  const t = directoryTexts(search.lang);
  const pages = Math.max(1, Math.ceil(entries.length / PER_PAGE));
  const page = Math.min(search.page, pages);
  const shown = entries.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const rows = await Promise.all(shown.map(async (entry) => ({ entry, origin: await guestOrigin(entry.slug) })));
  const { date, time, partySize, lang } = search;

  return (
    <FreeTimesProvider
      // Another search starts with nothing known.
      key={`${date} ${time} ${partySize}`}
      wanted={{ date, time, partySize, lang }}
    >
      <ul className="flex flex-col gap-y-12 lg:gap-y-14">
        {rows.map(({ entry, origin }, i) => {
          const href = directoryPath(restaurantPath(entry), { date, time, partySize, lang });
          return (
            <li key={entry.id}>
              <EntryRow entry={entry} href={href} lang={lang} inTown={inTown} eager={i < 3}>
                <FreeTimes slug={entry.slug} name={entry.name} origin={origin} onRequest={onRequest(entry, partySize)} />
              </EntryRow>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <nav aria-label={t.pages} className="mt-14 flex gap-8 text-lg font-bold">
          {page > 1 && (
            <Link href={directoryPath(path, { ...search, page: page - 1 })} rel="prev" className={`flex min-h-12 items-center ${textLinkClass}`}>
              {t.previous}
            </Link>
          )}
          {page < pages && (
            <Link href={directoryPath(path, { ...search, page: page + 1 })} rel="next" className={`flex min-h-12 items-center ${textLinkClass}`}>
              {t.next}
            </Link>
          )}
        </nav>
      )}
    </FreeTimesProvider>
  );
}
