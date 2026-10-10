// Guest self-service page reached from the confirmation e-mail
// (https://<slug>.platzeo.de/manage?token=… for a table reservation,
// ?resource_token=… for an activity booking, ?event_token=… for an event
// sign-up; see lib/manage-links.ts). The server half fetches the
// restaurant so the design settings, language and <title> are right from the
// first paint; the token-gated reservation lookup lives in ManageClient.
//
// The hero below mirrors the `gradient` hero of components/booking/
// booking-page-shell.tsx; it is copied rather than imported so this page
// doesn't pull the whole booking form into its bundle. If the shell ever
// exports its Hero, switch to that.

import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { MapPin, UtensilsCrossed } from "lucide-react";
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

      {/* Hero — same look as the booking page's `gradient` hero */}
      <div className="gradient-primary relative overflow-hidden">
        {r.heroImageUrl ? (
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${r.heroImageUrl})` }}
          >
            <div className="absolute inset-0 bg-black/60" />
          </div>
        ) : (
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage:
                "radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 20%, white 1px, transparent 1px)",
              backgroundSize: "60px 60px",
            }}
          />
        )}
        <div className="relative max-w-xl mx-auto px-6 py-8 text-center">
          <div className="flex items-center justify-center gap-3 mb-2">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0"
              style={{ backgroundColor: "var(--hero-glass-bg)" }}
            >
              {r.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.logoUrl} alt={r.name ?? title} className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-5 h-5" style={{ color: "var(--hero-text)" }} />
              )}
            </div>
            <h1
              className="font-display text-2xl font-bold leading-tight"
              style={{ color: "var(--hero-text)" }}
            >
              {title}
            </h1>
          </div>
          <p className="text-sm" style={{ color: "var(--hero-text-muted)" }}>
            {PAGE_LABEL[lang][kind]}
          </p>
          {address && (
            <div
              className="flex justify-center items-center gap-1.5 text-xs mt-2"
              style={{ color: "var(--hero-text-faint)" }}
            >
              <MapPin className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{address}</span>
            </div>
          )}
        </div>
      </div>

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
