// E-mail verification landing page (https://<slug>.platzeo.de/verify?token=…).
// Server half: fetches the restaurant so the design settings, language and
// <title> are applied before the token is checked; VerifyClient performs the
// (single-use) verification request and shows the result card.
//
// The hero is CompactHero (components/booking/compact-hero.tsx, also
// exported by the booking page shell), shared with /manage.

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
import { VerifyClient } from "./verify-client";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string | string[]; lang?: string | string[] }>;
}

const SCOPE = "platzeo-verify-page";

const PAGE_LABEL: Record<BookingLang, string> = {
  de: "Reservierung bestätigen",
  en: "Confirm reservation",
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  if (!r) return {};
  const lang = storedGuestLang((await searchParams).lang) ?? resolveBookingLang(r.bookingLanguage);
  const name = r.pageTitle || r.name;
  return {
    title: name ? `${PAGE_LABEL[lang]} – ${name}` : PAGE_LABEL[lang],
  };
}

export default async function VerifyPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const { token } = query;
  const r = await getPublicRestaurant(slug);
  // No restaurant under this address: it may be an old one that still
  // redirects. Links in mails already sent carry the old slug and the token.
  if (!r) return redirectOldSlugOrNotFound(slug, "/verify", query);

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

      {/* Compact hero — same look as the booking page's `gradient` hero */}
      <CompactHero
        title={title}
        label={PAGE_LABEL[lang]}
        address={address || null}
        logoUrl={r.logoUrl ?? null}
        logoAlt={r.name ?? title}
        heroImageUrl={r.heroImageUrl ?? null}
      />

      <VerifyClient
        slug={slug}
        token={typeof token === "string" && token ? token : null}
        lang={lang}
        linkLang={storedGuestLang(query.lang)}
      />
      <footer className="flex justify-center px-4 pb-8 text-[var(--color-on-surface-variant)]">
        <PoweredByBadge className="h-8" />
      </footer>
    </div>
  );
}
