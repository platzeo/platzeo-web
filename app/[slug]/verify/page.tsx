// E-mail verification landing page (https://<slug>.platzeo.de/verify?token=…).
// Server half: fetches the restaurant so the design settings, language and
// <title> are applied before the token is checked; VerifyClient performs the
// (single-use) verification request and shows the result card.
//
// The compact hero mirrors the `gradient` hero of components/booking/
// booking-page-shell.tsx and is copied rather than imported so this page
// doesn't pull the booking form into its bundle.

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
            {PAGE_LABEL[lang]}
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
