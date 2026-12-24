// Guest self-service page reached from the confirmation e-mail
// (https://<slug>.platzeo.de/manage?token=… for a table reservation,
// ?resource_token=… for an activity booking, ?event_token=… for an event
// sign-up; see lib/manage-links.ts). The server half fetches the
// restaurant so the design settings, language and <title> are right from the
// first paint; the token-gated reservation lookup lives in ManageClient.
//
// The look around it is ManageFrame, shared with the waitlist page.

import type { Metadata } from "next";
import { resolveBookingLang, type BookingLang } from "@/lib/booking-errors";
import { storedGuestLang } from "@/lib/guest-language";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { ManageClient, type ManageKind } from "./manage-client";
import { ManageFrame } from "./manage-frame";

type Query = {
  token?: string | string[];
  resource_token?: string | string[];
  event_token?: string | string[];
  /** The language the guest booked in; links in mails carry it. */
  lang?: string | string[];
  /** "Wir kommen" in the reminder. */
  coming?: string | string[];
};

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Query>;
}

/** Which kind of booking the link is for, and its token. */
function linkOf(query: Query): { kind: ManageKind; token: string | null } {
  const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : null);
  const resource = one(query.resource_token);
  if (resource) return { kind: "resource", token: resource };
  const event = one(query.event_token);
  if (event) return { kind: "event", token: event };
  return { kind: "reservation", token: one(query.token) };
}

const PAGE_LABEL: Record<BookingLang, Record<ManageKind, string>> = {
  de: {
    reservation: "Reservierung verwalten",
    resource: "Buchung verwalten",
    event: "Anmeldung verwalten",
  },
  en: {
    reservation: "Manage reservation",
    resource: "Manage booking",
    event: "Manage sign-up",
  },
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  if (!r) return {};
  const query = await searchParams;
  const lang = storedGuestLang(query.lang) ?? resolveBookingLang(r.bookingLanguage);
  const name = r.pageTitle || r.name;
  const label = PAGE_LABEL[lang][linkOf(query).kind];
  return {
    title: name ? `${label} – ${name}` : label,
    // A page behind a personal link has no place in a search index.
    robots: { index: false, follow: false },
  };
}

export default async function ManageReservationPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const { kind, token } = linkOf(query);
  const r = await getPublicRestaurant(slug);
  // No restaurant under this address: it may be an old one that still
  // redirects. Links in mails already sent carry the old slug and the token.
  if (!r) return redirectOldSlugOrNotFound(slug, "/manage", query);

  const lang = storedGuestLang(query.lang) ?? resolveBookingLang(r.bookingLanguage);
  return (
    <ManageFrame restaurant={r} lang={lang} label={PAGE_LABEL[lang][kind]}>
      <ManageClient
        slug={slug}
        kind={kind}
        token={token}
        lang={lang}
        linkLang={storedGuestLang(query.lang)}
        askComing={query.coming !== undefined}
        restaurant={{
          name: r.name ?? null,
          address: r.address ?? null,
          city: r.city ?? null,
          phone: r.phone ?? null,
        }}
      />
    </ManageFrame>
  );
}
