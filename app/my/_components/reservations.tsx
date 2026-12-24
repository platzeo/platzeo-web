/** The reservations of a guest account, at every restaurant that uses platzeo. */
import { and, desc, eq, isNull } from "drizzle-orm";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { guests, reservations, restaurants } from "@/lib/db/schema";
import { formatBookingDate } from "@/lib/booking-i18n";
import { todayStr } from "@/lib/dates";

type Lang = "de" | "en";

const TEXTS = {
  de: {
    upcoming: "Ihre Reservierungen",
    past: "Frühere Reservierungen",
    none: "Hier stehen Ihre Reservierungen, sobald Sie mit Ihrer E-Mail-Adresse einen Tisch reservieren.",
    uhr: (time: string) => `${time} Uhr`,
    persons: (n: number) => (n === 1 ? "1 Person" : `${n} Personen`),
    open: "Ändern oder absagen",
    again: "Noch einmal reservieren",
    status: { pending: "Noch nicht bestätigt", cancelled: "Storniert", no_show: "Nicht erschienen" } as Record<string, string>,
  },
  en: {
    upcoming: "Your reservations",
    past: "Past reservations",
    none: "Your reservations will appear here once you book a table with your email address.",
    uhr: (time: string) => time,
    persons: (n: number) => (n === 1 ? "1 guest" : `${n} guests`),
    open: "Change or cancel",
    again: "Book again",
    status: { pending: "Not confirmed yet", cancelled: "Cancelled", no_show: "No-show" } as Record<string, string>,
  },
};

/** Older visits are at the restaurant, not on this page. */
const PAST_SHOWN = 15;

export async function MyReservations({ accountId, lang }: { accountId: string; lang: Lang }) {
  const t = TEXTS[lang];
  const rows = await db
    .select({
      id: reservations.id,
      date: reservations.date,
      time: reservations.time,
      partySize: reservations.partySize,
      status: reservations.status,
      name: restaurants.name,
      slug: restaurants.slug,
      restaurantStatus: restaurants.status,
    })
    .from(reservations)
    .innerJoin(guests, eq(guests.id, reservations.guestId))
    .innerJoin(restaurants, eq(restaurants.id, reservations.restaurantId))
    // An offer from a waitlist has its own page until the guest takes it.
    .where(and(eq(guests.accountId, accountId), isNull(reservations.offeredUntil)))
    .orderBy(desc(reservations.date), desc(reservations.time))
    .limit(200);
  const today = todayStr();
  const isAhead = (r: (typeof rows)[number]) => r.date >= today && ["pending", "confirmed", "seated"].includes(r.status);
  const upcoming = rows.filter(isAhead).reverse();
  const past = rows.filter((r) => !isAhead(r)).slice(0, PAST_SHOWN);

  const origins = new Map(await Promise.all([...new Set(past.map((r) => r.slug))].map(async (slug) => [slug, await guestOrigin(slug)] as const)));

  const link =
    "inline-flex items-center min-h-10 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary)] hover:underline";
  const row = (r: (typeof rows)[number], action: React.ReactNode) => (
    <li
      key={r.id}
      className="flex flex-wrap items-center justify-between gap-x-6 py-3 border-b border-[var(--color-surface-container)] last:border-0"
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold text-[var(--color-on-surface)] break-words">{r.name}</p>
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          {formatBookingDate(r.date, lang)}, {t.uhr(r.time.slice(0, 5))}, {t.persons(r.partySize)}
        </p>
        {t.status[r.status] && <p className="text-sm text-[var(--color-on-surface-variant)]">{t.status[r.status]}</p>}
      </div>
      {action}
    </li>
  );

  return (
    <>
      <section className="mb-10">
        <h2 className="text-lg font-display font-semibold mb-2">{t.upcoming}</h2>
        {upcoming.length === 0 ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] max-w-md">{t.none}</p>
        ) : (
          <ul>
            {upcoming.map((r) =>
              // A plain link: the route makes the personal link and leaves for the restaurant's page.
              row(r, r.status === "seated" ? null : <a href={`/my/reservations/${r.id}`} className={link}>{t.open}</a>),
            )}
          </ul>
        )}
      </section>
      {past.length > 0 && (
        <section className="mb-10">
          <h2 className="text-lg font-display font-semibold mb-2">{t.past}</h2>
          <ul>
            {past.map((r) =>
              row(
                r,
                r.restaurantStatus === "active" ? (
                  <a href={`${origins.get(r.slug)}/?partySize=${r.partySize}&lang=${lang}`} className={link}>{t.again}</a>
                ) : null,
              ),
            )}
          </ul>
        </section>
      )}
    </>
  );
}
