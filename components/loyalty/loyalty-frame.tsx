// The frame of the guest-facing loyalty pages (sign-up and card), in the
// "Gastraum" look of the marketing home page (G-33): a photo hero that runs
// to the edges of the window, then sections on one shared grid with the same
// left edge, separated by whitespace, no boxes. On these pages the
// restaurant's own colours, logo and hero picture take the place of
// Platzeo's; without a picture the hero is a field of the restaurant's
// colour with its initial set large. Server component.

import type { CSSProperties, ReactNode } from "react";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { buildScopedBookingCss, computeBookingVars } from "@/lib/booking-styling";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";
import type { LoyaltyGuestStrings } from "@/lib/loyalty/guest-i18n";
import { ownImagePath } from "@/lib/own-image";
import type { PublicRestaurant } from "@/lib/public-restaurant";
import { guestOrigin } from "@/lib/custom-domain/active";

const SCOPE = "platzeo-loyalty-page";

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

/** The first letter of a name, for the hero without a picture. */
function initialOf(name: string): string {
  const letter = Array.from(name.trim()).find((c) => /\p{L}|\p{N}/u.test(c));
  return (letter ?? "").toLocaleUpperCase("de");
}

export async function LoyaltyFrame({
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
  children: ReactNode;
}) {
  const heroImageUrl = ownImagePath(r.heroImageUrl);
  const vars = computeBookingVars({
    primaryColor: primaryColor || r.primaryColor,
    themeMode: r.themeMode,
    hasHeroImage: !!heroImageUrl,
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
  const logo = ownImagePath(logoUrl) ?? ownImagePath(r.logoUrl);
  const links = [
    // The booking page is the root of the restaurant's own address.
    { href: `${await guestOrigin(slug)}/`, label: t.toBooking, external: false },
    ...(isHttpUrl(r.impressumUrl) ? [{ href: r.impressumUrl.trim(), label: t.imprint, external: true }] : []),
    ...(isHttpUrl(r.privacyUrl) ? [{ href: r.privacyUrl.trim(), label: t.privacy, external: true }] : []),
  ];

  return (
    <div
      className={`${SCOPE} min-h-screen flex flex-col overflow-x-clip bg-[var(--color-surface)] text-[var(--color-on-surface)]`}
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

      <header
        className={`relative flex flex-col justify-end overflow-hidden ${
          heroImageUrl ? "min-h-[300px] sm:min-h-[360px] lg:min-h-[440px]" : "min-h-[220px] lg:min-h-[300px]"
        }`}
        style={
          heroImageUrl
            ? { backgroundColor: "var(--color-primary)" }
            : {
                backgroundColor: "var(--color-primary)",
                backgroundImage:
                  "radial-gradient(120% 140% at 0% 0%, var(--color-primary) 35%, var(--color-primary-container) 100%)",
              }
        }
      >
        {heroImageUrl ? (
          <>
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: `url(${heroImageUrl})` }}
            />
            {/* 30 % over the whole picture, and 45 % more behind the text
                below: together 61 %, so white text keeps 4.5:1 on a white
                photo (HERO_IMAGE_OVERLAY is 60 %). */}
            <div aria-hidden="true" className="absolute inset-0 bg-black/30" />
          </>
        ) : (
          <span
            aria-hidden="true"
            className="absolute -right-6 -bottom-24 lg:-bottom-36 font-display text-[18rem] lg:text-[26rem] font-extrabold leading-none tracking-tight select-none"
            // The primary colour on the lighter end of the field: text that
            // crosses the letter keeps the contrast it has on the colour.
            style={{ color: "var(--color-primary)" }}
          >
            {initialOf(title)}
          </span>
        )}
        <div
          className="marketing-gutter relative pt-16 pb-8 lg:pb-14"
          style={
            heroImageUrl
              ? { backgroundImage: "linear-gradient(180deg, rgba(0,0,0,0) 0, rgba(0,0,0,0.45) 3.5rem)" }
              : undefined
          }
        >
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt=""
              className="mb-5 w-12 h-12 lg:w-14 lg:h-14 rounded-md object-cover"
              style={{ backgroundColor: "var(--hero-glass-bg)" }}
            />
          )}
          <h1
            className="font-display max-w-[900px] text-[clamp(2rem,8.5vw,3.75rem)] font-extrabold leading-[1.05] tracking-[-0.02em] break-words [overflow-wrap:anywhere]"
            style={{ color: "var(--hero-text)" }}
          >
            {title}
          </h1>
          <p className="mt-3 text-lg font-medium lg:text-xl" style={{ color: "var(--hero-text-muted)" }}>
            {label}
          </p>
        </div>
      </header>

      <main className="flex-1 marketing-gutter pt-12 pb-16 lg:pt-20 lg:pb-24 space-y-14 lg:space-y-20">{children}</main>

      <footer className="marketing-gutter pb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-sm text-[var(--color-on-surface-variant)]">
        <nav className="flex flex-wrap items-center gap-x-5">
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              {...(l.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="py-2 hover:underline hover:text-[var(--color-on-surface)] pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11"
            >
              {l.label}
            </a>
          ))}
        </nav>
        <PoweredByBadge className="h-8 self-start sm:self-auto" />
      </footer>
    </div>
  );
}

/**
 * One section of a loyalty page on the shared grid: the heading on the first
 * of three column lines, the content across the other two from the second
 * line on (on a phone, one under the other with the same left edge).
 */
export function LoyaltySection({
  heading,
  children,
  testId,
}: {
  heading: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-3" data-testid={testId}>
      <h2 className="font-display text-2xl lg:text-[1.75rem] font-extrabold leading-tight tracking-[-0.01em] break-words [overflow-wrap:anywhere]">
        {heading}
      </h2>
      <div className="min-w-0 max-w-[640px] lg:col-span-2">{children}</div>
    </section>
  );
}

/** A list of rewards with their cost: whitespace between rows, no rules. */
export function RewardList({ rows }: { rows: { id: string; title: string; cost: string | null }[] }) {
  return (
    <ul className="text-base">
      {rows.map((row) => (
        <li key={row.id} className="flex justify-between gap-4 py-2">
          <span className="break-words min-w-0">{row.title}</span>
          {row.cost && <span className="text-[var(--color-on-surface-variant)] whitespace-nowrap">{row.cost}</span>}
        </li>
      ))}
    </ul>
  );
}
