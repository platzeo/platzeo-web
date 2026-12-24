import Link from "next/link";
import { cuisineNames } from "@/lib/directory/cuisines";
import type { DirectoryEntry } from "@/lib/directory/entry";
import { townTitle } from "@/lib/directory/texts";
import type { GuestLang } from "@/lib/guest-language";

/** One restaurant in a list of the directory, and in the preview of its settings. */
export function EntryRow({
  entry,
  href,
  lang,
  inTown = false,
  eager = false,
  children,
}: {
  entry: DirectoryEntry;
  href: string;
  lang: GuestLang;
  /** All in the same town: the row leaves its name out. */
  inTown?: boolean;
  /** The picture is on the screen from the start. */
  eager?: boolean;
  /** The free times. */
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 items-center gap-x-8 gap-y-4 lg:grid-cols-3">
      {/* The name below is the same link. */}
      <Link href={href} prefetch={false} tabIndex={-1} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- an upload, brought to size when it was stored */}
        <img
          src={entry.pictures[0]}
          alt=""
          loading={eager ? "eager" : "lazy"}
          className="aspect-[16/9] w-full rounded-md bg-[var(--color-surface-container)] object-cover lg:aspect-[3/2]"
        />
      </Link>
      <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
        <div>
          <h2 className="text-2xl font-extrabold leading-tight tracking-[-0.02em] text-[var(--color-on-surface)] [overflow-wrap:anywhere] lg:text-[1.75rem]">
            <Link href={href} prefetch={false} className="hover:underline">
              {entry.name}
            </Link>
          </h2>
          <p className="mt-1 text-[var(--color-on-surface)]">{cuisineNames(entry.cuisines, lang).join(", ")}</p>
          <p>{inTown ? entry.street : [entry.street, townTitle(entry.town, lang)].filter(Boolean).join(", ")}</p>
        </div>
        {entry.text && <p className="line-clamp-2 max-w-[640px]">{entry.text}</p>}
        {children}
      </div>
    </div>
  );
}
