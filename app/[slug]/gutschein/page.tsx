// Buying a gift voucher (https://<slug>.platzeo.de/gutschein), in the look of
// the restaurant's booking page. Not there while the restaurant sells none.

import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CompactHero } from "@/components/booking/compact-hero";
import { VoucherForm } from "@/components/booking/voucher-form";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { buildScopedBookingCss, computeBookingVars } from "@/lib/booking-styling";
import { resolveBookingLang } from "@/lib/booking-errors";
import { guestOrigin } from "@/lib/custom-domain/active";
import { addDaysStr, todayStr } from "@/lib/dates";
import { storedGuestLang } from "@/lib/guest-language";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { withdrawalFunction } from "@/lib/vouchers/legal";
import { voucherOffer } from "@/lib/vouchers/settings";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";
import "@/components/booking/guest-inputs.css";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}

const SCOPE = "platzeo-voucher-page";
const TITLE = { de: "Gutschein verschenken", en: "Give a voucher" };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  if (!r) return {};
  const lang = storedGuestLang((await searchParams).lang) ?? resolveBookingLang(r.bookingLanguage);
  const name = r.pageTitle || r.name;
  return {
    title: `${TITLE[lang]} – ${name}`,
    description: lang === "en" ? `A gift voucher from ${name}, to print or to send by email.` : `Ein Gutschein von ${name}, zum Ausdrucken oder per E-Mail.`,
    alternates: { canonical: `${await guestOrigin(slug)}/gutschein` },
  };
}

export default async function VoucherPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const r = await getPublicRestaurant(slug);
  if (!r) return redirectOldSlugOrNotFound(slug, "/gutschein", query);
  const offer = await voucherOffer(r.id);
  if (!offer) notFound();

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
  const today = todayStr();

  return (
    <div
      className={`${SCOPE} min-h-screen bg-[var(--color-surface)] text-[var(--color-on-surface)]`}
      style={vars.inlineVars as CSSProperties}
      lang={lang}
    >
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
      {lang !== "de" && <script dangerouslySetInnerHTML={{ __html: `document.documentElement.lang=${JSON.stringify(lang)}` }} />}
      <CompactHero
        title={title}
        label={TITLE[lang]}
        address={formatRestaurantAddress(r.address, r.city) || null}
        logoUrl={r.logoUrl ?? null}
        logoAlt={r.name ?? title}
        heroImageUrl={r.heroImageUrl ?? null}
      />
      <main className="mx-auto w-full max-w-xl px-4 sm:px-6 py-8">
        {offer.open ? (
          <VoucherForm
            slug={slug}
            lang={lang}
            amounts={offer.amounts}
            minCents={offer.minCents}
            maxCents={offer.maxCents}
            today={today}
            lastDay={addDaysStr(today, 365)}
            restaurantName={r.name ?? null}
            privacyUrl={r.privacyUrl ?? null}
          />
        ) : (
          <p className="text-sm">
            {lang === "en" ? "Vouchers can't be bought online right now." : "Gerade können online keine Gutscheine gekauft werden."}
            {r.phone && (
              <>
                {" "}
                {lang === "en" ? "Please call" : "Bitte rufen Sie an:"}{" "}
                <a href={`tel:${r.phone.replace(/[^+\d]/g, "")}`} className="font-medium underline whitespace-nowrap">{r.phone}</a>
              </>
            )}
          </p>
        )}
      </main>
      <footer className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 px-4 sm:px-6 pb-8 text-[var(--color-on-surface-variant)]">
        {/* Easy to find for whoever has bought one (§ 356a BGB). */}
        <a href={`/widerruf?lang=${lang}`} className="inline-flex min-h-11 items-center self-start text-sm font-medium text-[var(--color-primary-text)] underline underline-offset-2">
          {withdrawalFunction(lang).start}
        </a>
        <PoweredByBadge className="h-8" />
      </footer>
    </div>
  );
}
