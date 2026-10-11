// Guest self-service page reached from the confirmation e-mail
// (https://<slug>.platzeo.de/manage?token=… for a table reservation,
// ?resource_token=… for an activity booking, ?event_token=… for an event
// sign-up; see lib/manage-links.ts). The server half fetches the
// restaurant so the design settings, language and <title> are right from the
// first paint; the token-gated reservation lookup lives in ManageClient.
//
// The hero is CompactHero (components/booking/compact-hero.tsx, also
// exported by the booking page shell), shared with /verify.

import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { CompactHero } from "@/components/booking/compact-hero";
import {
  buildScopedBookingCss,
  computeBookingVars,
} from "@/lib/booking-styling";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";
import { getBookingStrings } from "@/lib/booking-i18n";
import { resolveBookingLang, type BookingLang } from "@/lib/booking-errors";
import { storedGuestLang } from "@/lib/guest-language";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { ManageClient, type ManageKind } from "./manage-client";

type Query = {
  token?: string | string[];
  resource_token?: string | string[];
  event_token?: string | string[];
  /** The language the guest booked in; links in mails carry it. */
  lang?: string | string[];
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

const SCOPE = "platzeo-manage-page";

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
  const t = getBookingStrings(lang);
  const hasHeroImage = !!r.heroImageUrl;

  const vars = computeBookingVars({
    primaryColor: r.primaryColor,
    themeMode: r.themeMode,
    hasHeroImage,
  });
  const scopedCss = buildScopedBookingCss({
    scope: SCOPE,
    fontFamily: r.fontFamily,
    cornerRadius: r.cornerRadius,
    buttonStyle: r.buttonStyle,
    customCss: r.customCss,
    baseVars: vars.baseVars,
    autoDarkVars: vars.autoDarkVars,
    documentBackground: "surface",
    themeMode: vars.themeMode,
  });

  const title: string = r.pageTitle || r.name || "Restaurant";
  const address = formatRestaurantAddress(r.address, r.city);

  return (
    <div
      className={`${SCOPE} min-h-screen bg-[var(--color-surface)] text-[var(--color-on-surface)]`}
      style={vars.inlineVars as CSSProperties}
      lang={t.htmlLang}
    >
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
      {/* The root layout says lang="de"; an English page corrects the document. */}
      {t.htmlLang !== "de" && (
        <script
          dangerouslySetInnerHTML={{ __html: `document.documentElement.lang=${JSON.stringify(t.htmlLang)}` }}
        />
      )}

      <CompactHero
        title={title}
        label={PAGE_LABEL[lang][kind]}
        address={address || null}
        logoUrl={r.logoUrl ?? null}
        logoAlt={r.name ?? title}
        heroImageUrl={r.heroImageUrl ?? null}
      />

      <ManageClient
        slug={slug}
        kind={kind}
        token={token}
        lang={lang}
        linkLang={storedGuestLang(query.lang)}
        restaurant={{
          name: r.name ?? null,
          address: r.address ?? null,
          city: r.city ?? null,
          phone: r.phone ?? null,
        }}
      />
      <footer className="flex justify-center px-4 pb-8 text-[var(--color-on-surface-variant)]">
        <PoweredByBadge className="h-8" />
      </footer>
    </div>
  );
}
