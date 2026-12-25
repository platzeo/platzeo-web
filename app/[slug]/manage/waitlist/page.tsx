// The page of a waitlist entry, reached from its mails
// (/<slug>/manage/waitlist?token=…, lib/waitlist/link.ts): see the entry,
// leave the list, take an offered table.
import type { Metadata } from "next";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { reservations, restaurants, waitlistEntries } from "@/lib/db/schema";
import { resolveBookingLang } from "@/lib/booking-errors";
import { dateStrInTz, timeStrInTz, todayStr } from "@/lib/dates";
import { guestLangOf, storedGuestLang } from "@/lib/guest-language";
import { guaranteeFor } from "@/lib/payments/guarantee";
import { paymentOfReservation } from "@/lib/payments/store";
import { bookingLink, paymentToken } from "@/lib/payments/token";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { canSell } from "@/lib/tickets/settings";
import { waitlistEntryIdFromToken } from "@/lib/waitlist/link";
import { ManageFrame } from "../manage-frame";
import { WaitlistClient, type WaitlistView } from "./waitlist-client";

type Query = { token?: string | string[]; lang?: string | string[] };
interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Query>;
}

const LABEL = { de: "Warteliste", en: "Waitlist" };

/** How the reservation an entry became stands, for its guest. */
const AS_BOOKED = {
  pending: "asked",
  confirmed: "booked",
  seated: "booked",
  completed: "booked",
  cancelled: "cancelled",
  no_show: null,
} as const;

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const r = await getPublicRestaurant((await params).slug);
  if (!r) return {};
  const lang = storedGuestLang((await searchParams).lang) ?? resolveBookingLang(r.bookingLanguage);
  return { title: `${LABEL[lang]} – ${r.pageTitle || r.name}`, robots: { index: false, follow: false } };
}

/** What taking the table will ask for: a card or a deposit. Null: nothing. */
async function termsOfOffer(restaurantId: string, offer: typeof reservations.$inferSelect, lang: "de" | "en"): Promise<string | null> {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  const terms = guaranteeFor(restaurant, { date: offer.date, time: offer.time, partySize: offer.partySize, request: false, lang });
  return terms && (await canSell(restaurant.orgId)) ? terms.text : null;
}

export default async function WaitlistPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const r = await getPublicRestaurant(slug);
  if (!r) return redirectOldSlugOrNotFound(slug, "/manage/waitlist", query);
  const token = typeof query.token === "string" ? query.token : "";
  const entryId = waitlistEntryIdFromToken(token);
  const [found] = entryId
    ? await db
        .select({ entry: waitlistEntries, reservation: reservations })
        .from(waitlistEntries)
        .leftJoin(reservations, eq(reservations.id, waitlistEntries.reservationId))
        .where(and(eq(waitlistEntries.id, entryId), eq(waitlistEntries.restaurantId, r.id)))
        .limit(1)
    : [];
  const lang = storedGuestLang(query.lang) ?? guestLangOf(found?.entry, r.bookingLanguage);

  let view: WaitlistView = { state: "over" };
  // What became a reservation is told as it stands now: staff or the guest
  // may have moved or cancelled it since.
  if (found && (found.reservation ?? found.entry).date >= todayStr()) {
    const { entry, reservation } = found;
    const { date, partySize } = reservation ?? entry;
    const base = { date, partySize };
    const until = reservation?.offeredUntil ?? null;
    const payment = reservation?.waitingFor === "payment" ? await paymentOfReservation(reservation.id) : null;
    if (payment?.status === "open") {
      view = { ...base, state: "paying", time: reservation!.time.slice(0, 5), payToken: paymentToken(bookingLink(payment)) };
    } else if (entry.status === "booked") {
      const state = reservation && AS_BOOKED[reservation.status];
      if (reservation && state) view = { ...base, state, time: reservation.time.slice(0, 5) };
    } else if (reservation && until && until > new Date()) {
      view = {
        ...base,
        state: "offered",
        time: reservation.time.slice(0, 5),
        until: { date: dateStrInTz(until), time: timeStrInTz(until), today: dateStrInTz(until) === todayStr() },
        terms: await termsOfOffer(r.id, reservation, lang),
      };
    } else view = { ...base, state: "waiting", from: entry.timeFrom.slice(0, 5), to: entry.timeTo.slice(0, 5) };
  }

  return (
    <ManageFrame restaurant={r} lang={lang} label={LABEL[lang]}>
      <WaitlistClient slug={slug} token={token} lang={lang} view={view} phone={r.phone ?? null} />
    </ManageFrame>
  );
}
