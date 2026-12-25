/** The look of a page behind a personal link: the restaurant's colours, its short header, the badge. */
import type { CSSProperties, ReactNode } from "react";
import { CompactHero } from "@/components/booking/compact-hero";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { buildScopedBookingCss, computeBookingVars } from "@/lib/booking-styling";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";
import type { getPublicRestaurant } from "@/lib/public-restaurant";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";
import "@/components/booking/guest-inputs.css";

const SCOPE = "platzeo-manage-page";

export function ManageFrame({
  restaurant: r,
  lang,
  label,
  children,
}: {
  restaurant: NonNullable<Awaited<ReturnType<typeof getPublicRestaurant>>>;
  lang: BookingLang;
  label: string;
  children: ReactNode;
}) {
  const t = getBookingStrings(lang);
  const vars = computeBookingVars({
    primaryColor: r.primaryColor,
    themeMode: r.themeMode,
    hasHeroImage: !!r.heroImageUrl,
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
        label={label}
        address={formatRestaurantAddress(r.address, r.city) || null}
        logoUrl={r.logoUrl ?? null}
        logoAlt={r.name ?? title}
        heroImageUrl={r.heroImageUrl ?? null}
      />
      <main>{children}</main>
      <footer className="flex justify-center px-4 pb-8 text-[var(--color-on-surface-variant)]">
        <PoweredByBadge className="h-8" />
      </footer>
    </div>
  );
}
