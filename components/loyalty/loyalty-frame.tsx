// The frame of the guest-facing loyalty pages (sign-up and card): the
// restaurant's design settings, language, a compact hero and the footer with
// the legal links and the platzeo badge, like the booking, manage and
// verify pages. Server component; the hero mirrors the `gradient` hero of
// components/booking/booking-page-shell.tsx and is copied rather than
// imported so these pages do not pull the booking form into their bundle.

import type { CSSProperties } from "react";
import { UtensilsCrossed } from "lucide-react";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { buildScopedBookingCss, computeBookingVars } from "@/lib/booking-styling";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";
import type { LoyaltyGuestStrings } from "@/lib/loyalty/guest-i18n";
import type { PublicRestaurant } from "@/lib/public-restaurant";
import { restaurantOrigin } from "@/lib/restaurant-url";

const SCOPE = "platzeo-loyalty-page";

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

export function LoyaltyFrame({
  restaurant: r,
  slug,
  primaryColor,
  logoUrl,
  t,
  label,
  children,
}: {
  restaurant: PublicRestaurant;
  slug: string;
  /** The programme's own colour, when it has one; else the restaurant's. */
  primaryColor: string | null;
  /** The programme's own logo, when it has one; else the restaurant's. */
  logoUrl: string | null;
  t: LoyaltyGuestStrings;
  /** What this page is, under the restaurant's name. */
  label: string;
  children: React.ReactNode;
}) {
  const hasHeroImage = !!r.heroImageUrl;
  const vars = computeBookingVars({
    primaryColor: primaryColor || r.primaryColor,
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

  // Whose programme this is: the restaurant's name. The booking page's own
  // headline (`pageTitle`, "Tisch reservieren") says nothing on a card.
  const title: string = r.name || "Restaurant";
  const logo = logoUrl || r.logoUrl;
  const links = [
    // The booking page is the root of the restaurant's own address.
    { href: `${restaurantOrigin(slug)}/`, label: t.toBooking, external: false },
    ...(isHttpUrl(r.impressumUrl) ? [{ href: r.impressumUrl.trim(), label: t.imprint, external: true }] : []),
    ...(isHttpUrl(r.privacyUrl) ? [{ href: r.privacyUrl.trim(), label: t.privacy, external: true }] : []),
  ];

  return (
    <div
      className={`${SCOPE} min-h-screen flex flex-col bg-[var(--color-surface)] text-[var(--color-on-surface)]`}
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

      <header className="gradient-primary relative overflow-hidden">
        {r.heroImageUrl ? (
          <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${r.heroImageUrl})` }}>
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
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logo} alt="" className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-5 h-5" style={{ color: "var(--hero-text)" }} />
              )}
            </div>
            <h1
              className="font-display text-2xl font-bold leading-tight break-words [overflow-wrap:anywhere] min-w-0"
              style={{ color: "var(--hero-text)" }}
            >
              {title}
            </h1>
          </div>
          <p className="text-sm" style={{ color: "var(--hero-text-muted)" }}>
            {label}
          </p>
        </div>
      </header>

      <main className="flex-1 w-full max-w-xl mx-auto px-4 sm:px-6 py-8">{children}</main>

      <footer className="flex flex-col items-center gap-3 text-xs text-[var(--color-on-surface-variant)] px-4 pb-8">
        <nav className="flex flex-wrap items-center justify-center gap-x-2">
          {links.map((l, i) => (
            <span key={l.href} className="flex items-center gap-x-2">
              {i > 0 && <span aria-hidden="true">·</span>}
              <a
                href={l.href}
                {...(l.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="py-2 hover:underline hover:text-[var(--color-on-surface)] pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11"
              >
                {l.label}
              </a>
            </span>
          ))}
        </nav>
        <PoweredByBadge className="h-8" />
      </footer>
    </div>
  );
}

/** The one surface the page content sits on, as on the manage and verify pages. */
export const loyaltyPanelClass = "bg-[var(--color-surface-container-lowest)] rounded-xl p-6";
export const loyaltyPanelStyle = { boxShadow: "var(--shadow-ambient)" } as const;
