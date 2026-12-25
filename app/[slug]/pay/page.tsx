// The payment page (https://<slug>.platzeo.de/pay?token=…): where a booking
// made in a frame on another website leaves its card or deposit, and where a
// bank sends the guest back to. Opening the link again continues the same
// payment. The server half brings the restaurant's look, PayClient asks how
// the payment stands. A guest whose bank declined a fee pays it here, too.

import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { CompactHero } from "@/components/booking/compact-hero";
import { PayClient } from "@/components/booking/payment/pay-client";
import { paymentTexts } from "@/components/booking/payment/payment-texts";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { buildScopedBookingCss, computeBookingVars } from "@/lib/booking-styling";
import { resolveBookingLang } from "@/lib/booking-errors";
import { storedGuestLang } from "@/lib/guest-language";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string | string[]; lang?: string | string[]; for?: string | string[] }>;
}

const SCOPE = "platzeo-pay-page";

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const r = await getPublicRestaurant((await params).slug);
  if (!r) return {};
  const query = await searchParams;
  const lang = storedGuestLang(query.lang) ?? resolveBookingLang(r.bookingLanguage);
  return { title: `${headingOf(query, lang)} – ${r.pageTitle || r.name}` };
}

/** `for=fee`: the link of the mail about a declined fee. `for=ticket`: an event or an activity. */
const headingOf = (query: { for?: string | string[] }, lang: "de" | "en") =>
  query.for === "fee" ? paymentTexts(lang).feeTitle : query.for === "ticket" ? paymentTexts(lang).ticket.title : paymentTexts(lang).title;

export default async function PayPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const r = await getPublicRestaurant(slug);
  if (!r) return redirectOldSlugOrNotFound(slug, "/pay", query);

  const lang = storedGuestLang(query.lang) ?? resolveBookingLang(r.bookingLanguage);
  const vars = computeBookingVars({ primaryColor: r.primaryColor, themeMode: r.themeMode, hasHeroImage: !!r.heroImageUrl });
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

  return (
    <div
      className={`${SCOPE} min-h-screen bg-[var(--color-surface)] text-[var(--color-on-surface)]`}
      style={vars.inlineVars as CSSProperties}
      lang={lang}
    >
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
      {/* The root layout says lang="de"; an English page corrects the document. */}
      {lang !== "de" && (
        <script dangerouslySetInnerHTML={{ __html: `document.documentElement.lang=${JSON.stringify(lang)}` }} />
      )}
      <CompactHero
        title={title}
        label={headingOf(query, lang)}
        address={formatRestaurantAddress(r.address, r.city) || null}
        logoUrl={r.logoUrl ?? null}
        logoAlt={r.name ?? title}
        heroImageUrl={r.heroImageUrl ?? null}
      />
      <main className="mx-auto w-full max-w-xl px-4 sm:px-6 py-8">
        <PayClient slug={slug} token={typeof query.token === "string" ? query.token : null} lang={lang} />
      </main>
      <footer className="flex justify-center px-4 pb-8 text-[var(--color-on-surface-variant)]">
        <PoweredByBadge className="h-8" />
      </footer>
    </div>
  );
}
