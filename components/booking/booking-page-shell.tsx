// Shared booking page shell: font faces, scoped <style>, hero (all
// four heroStyle variants), the notice of a closed page, BookingForm
// and any extra sections (Aktivitäten / Veranstaltungen) passed as children.
//
// Deliberately hook-free and without a "use client" directive so it can be
// rendered from the server pages (app/[slug]/page.tsx, /embed) *and* from
// the client-side admin preview with the exact same markup. BookingForm is a
// client component and forms the client boundary.
//
// Layout breakpoints use Tailwind v4 container queries (`@container` on the
// hero+form wrapper, `@3xl:` = 48rem = the old viewport `md:`) so the preview at
// ~46 % width renders exactly what the public page renders at that width.

import type { CSSProperties, ReactNode } from "react";
import { BookingForm, type BookingFormProps } from "@/components/booking/booking-form";
import { HeroLogo, HeroPhoto } from "@/components/booking/compact-hero";
import { StatisticsConsent, StatisticsLink } from "@/components/booking/statistics-consent";
import type { TrackingConfig } from "@/lib/integrations/services";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import {
  buildScopedBookingCss,
  computeBookingVars,
  isValidHex,
  type BookingThemeMode,
} from "@/lib/booking-styling";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";
import { ownImagePath } from "@/lib/own-image";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { WelcomeText } from "@/components/booking/welcome-text";
// @font-face rules of the five selectable fonts; the files come from this app.
import "@/components/booking/fonts/booking-fonts.css";
// 16 px text in the fields on touch screens (iOS zooms the page otherwise).
import "@/components/booking/guest-inputs.css";

/** Subset of the public restaurant payload (`/api/booking/[slug]`) the shell
 *  reads. Everything is optional so the admin can pass its draft object. */
export interface BookingRestaurantData {
  name?: string | null;
  description?: string | null;
  address?: string | null;
  phone?: string | null;
  menuUrl?: string | null;
  /** The restaurant's contact address; shown only in the closed panel. */
  email?: string | null;
  logoUrl?: string | null;
  heroImageUrl?: string | null;
  primaryColor?: string | null;
  themeMode?: string | null;
  fontFamily?: string | null;
  cornerRadius?: number | null;
  buttonStyle?: string | null;
  customCss?: string | null;
  heroStyle?: string | null;
  pageTitle?: string | null;
  welcomeText?: string | null;
  formHeading?: string | null;
  footerText?: string | null;
  bookingLanguage?: string | null;
  bookingPageActive?: boolean | null;
  /** From the public payload: false whenever online booking is closed, for
   *  whatever reason. Absent in the admin preview, which has no gate. */
  bookingOpen?: boolean | null;
  deactivationMessage?: string | null;
  minPartySize?: number | null;
  maxPartySize?: number | null;
  maxAdvanceDays?: number | null;
  city?: string | null;
  waitlistEnabled?: boolean | null;
  asksForReview?: boolean;
  areas?: { id: string; name: string }[] | null;
  groupMax?: number | null;
  phoneVisible?: boolean | null;
  phoneRequired?: boolean | null;
  notesVisible?: boolean | null;
  occasionVisible?: boolean | null;
  occasionOptions?: string[] | null;
  customFields?: BookingFormProps["customFields"];
  stepLabels?: BookingFormProps["stepLabels"];
  confirmationMsg?: string | null;
  pendingMsg?: string | null;
  termsEnabled?: boolean | null;
  termsUrl?: string | null;
  impressumUrl?: string | null;
  privacyUrl?: string | null;
  newsletterEnabled?: boolean | null;
  newsletterLabel?: string | null;
  guestCountStyle?: string | null;
  timeSlotStyle?: string | null;
  /** The card or deposit the restaurant asks for from a party size on. */
  guarantee?: { kind: "card" | "deposit"; fromPartySize: number; centsPerPerson: number } | null;
}

/** What a guest reads in place of the form when the browser runs no scripts. */
const NO_SCRIPT: Record<BookingLang, { text: string; phone: string }> = {
  de: {
    text: "Für die Online-Reservierung muss JavaScript in Ihrem Browser eingeschaltet sein.",
    phone: "Telefonisch erreichen Sie uns unter",
  },
  en: {
    text: "Online booking needs JavaScript to be switched on in your browser.",
    phone: "You can reach us by phone on",
  },
};

export type BookingShellMode = "page" | "embed" | "preview";
export type HeroStyle = "gradient" | "fullwidth" | "compact" | "sidebyside";

export const HERO_STYLES: readonly HeroStyle[] = ["gradient", "fullwidth", "compact", "sidebyside"];

/** `sidebyside` needs a hero image and falls back to `gradient` without one. */
export function resolveHeroStyle(value: unknown, hasHeroImage: boolean): HeroStyle {
  const style = HERO_STYLES.includes(value as HeroStyle) ? (value as HeroStyle) : "gradient";
  if (style === "sidebyside" && !hasHeroImage) return "gradient";
  return style;
}

export function resolveBookingLang(value: unknown): BookingLang {
  return value === "en" ? "en" : "de";
}

/** Maps the restaurant payload to BookingForm props (single place). */
export function bookingFormPropsFor(
  r: BookingRestaurantData,
  slug: string,
  language: BookingLang,
): BookingFormProps {
  return {
    slug,
    minPartySize: r.minPartySize ?? 1,
    maxPartySize: r.maxPartySize ?? 8,
    maxAdvanceDays: r.maxAdvanceDays ?? null,
    waitlistEnabled: r.waitlistEnabled ?? false,
    asksForReview: r.asksForReview ?? false,
    areas: r.areas ?? [],
    groupMax: r.groupMax ?? null,
    restaurantAddress: formatRestaurantAddress(r.address, r.city),
    restaurantPhone: r.phone ?? null,
    guarantee: r.guarantee ?? null,
    phoneVisible: r.phoneVisible ?? true,
    phoneRequired: r.phoneRequired ?? false,
    notesVisible: r.notesVisible ?? true,
    occasionVisible: r.occasionVisible ?? false,
    occasionOptions: r.occasionOptions ?? null,
    customFields: r.customFields ?? null,
    footerText: r.footerText ?? null,
    heading: r.formHeading || getBookingStrings(language).bookingTitle,
    stepLabels: r.stepLabels ?? null,
    confirmationMsg: r.confirmationMsg ?? null,
    pendingMsg: r.pendingMsg ?? null,
    language,
    termsEnabled: r.termsEnabled ?? false,
    termsUrl: r.termsUrl ?? null,
    restaurantName: r.name ?? null,
    privacyUrl: r.privacyUrl ?? null,
    newsletterEnabled: r.newsletterEnabled ?? false,
    newsletterLabel: r.newsletterLabel ?? null,
    guestCountStyle:
      r.guestCountStyle === "dropdown" || r.guestCountStyle === "stepper" ? r.guestCountStyle : "buttons",
    timeSlotStyle:
      r.timeSlotStyle === "dropdown" || r.timeSlotStyle === "list" ? r.timeSlotStyle : "buttons",
  };
}

export interface BookingPageShellProps {
  restaurant: BookingRestaurantData;
  slug: string;
  /** CSS class the scoped stylesheet is keyed on (unique per surface). */
  scope: string;
  mode: BookingShellMode;
  /** Hero (logo / title / welcome text / address). Default: shown. */
  showHero?: boolean;
  /** Transparent page background, no side padding (embed `seamless=1`). */
  seamless?: boolean;
  themeOverride?: BookingThemeMode | null;
  /** `#rrggbb`; ignored when invalid. */
  primaryOverride?: string | null;
  langOverride?: BookingLang | null;
  /** Overrides merged over the restaurant-derived BookingForm props
   *  (e.g. `previewMode`, `previewStep`). */
  formProps?: Partial<BookingFormProps>;
  /** Extra classes for the scope root (the admin preview adds its frame). */
  className?: string;
  /** Address of the restaurant's loyalty sign-up page. Set only while the
   *  programme runs and takes sign-ups; a quiet link under the form then. */
  loyaltyHref?: string | null;
  /** Where a guest without the mail asks for the links again. */
  manageHref?: string;
  /** Address of the page that sells vouchers, while the restaurant sells them online. */
  voucherHref?: string | null;
  /** The restaurant's statistics services: the page asks the guest first. */
  tracking?: TrackingConfig | null;
  /** Rendered after the form — Aktivitäten, Veranstaltungen, bridges. */
  children?: ReactNode;
}

export function BookingPageShell({
  restaurant: r,
  slug,
  scope,
  mode,
  showHero = true,
  seamless = false,
  themeOverride,
  primaryOverride,
  langOverride,
  formProps,
  className,
  loyaltyHref,
  manageHref,
  voucherHref,
  tracking,
  children,
}: BookingPageShellProps) {
  const lang = resolveBookingLang(langOverride ?? r.bookingLanguage);
  const t = getBookingStrings(lang);
  // Only images of this app are shown. The pages already get them checked
  // (lib/public-restaurant.ts); the admin preview passes its draft, which
  // may hold an address stored before the API refused other servers.
  const logoUrl = ownImagePath(r.logoUrl);
  const heroImageUrl = ownImagePath(r.heroImageUrl);
  const hasHeroImage = !!heroImageUrl;
  const heroStyle = resolveHeroStyle(r.heroStyle, hasHeroImage);

  const vars = computeBookingVars({
    primaryColor: isValidHex(primaryOverride) ? primaryOverride : r.primaryColor,
    themeMode: themeOverride ?? r.themeMode,
    hasHeroImage,
    heroStyle,
  });

  const scopedCss = buildScopedBookingCss({
    scope,
    fontFamily: r.fontFamily,
    cornerRadius: r.cornerRadius,
    buttonStyle: r.buttonStyle,
    customCss: r.customCss,
    baseVars: vars.baseVars,
    autoDarkVars: vars.autoDarkVars,
    // Page and embed are the whole document: paint it like the shell, or
    // leave it clear for a seamless embed. The preview sits inside the admin.
    documentBackground: mode === "preview" ? null : seamless ? "transparent" : "surface",
    themeMode: vars.themeMode,
  });

  const rootStyle: CSSProperties = {
    ...(vars.inlineVars as CSSProperties),
    ...(seamless ? { background: "transparent" } : {}),
  };

  // One closed state for guests: the restaurant's own switch and every
  // billing or platform reason render the same panel with the phone number.
  const inactive = r.bookingPageActive === false || r.bookingOpen === false;
  // A real address only (staff entries without one use a placeholder domain).
  const closedEmail =
    typeof r.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim()) && !/\.invalid$/i.test(r.email.trim())
      ? r.email.trim()
      : null;
  const title = r.pageTitle || r.name || "Restaurant";
  const welcome = r.welcomeText || r.description || "";

  // `@container` lives on an inner wrapper around hero + form only: size
  // containment on the scope root would turn it into the containing block of
  // the `fixed inset-0` modals in ActivitiesSection / EventsList (children).
  const rootClass = [
    scope,
    mode === "page" ? "min-h-screen" : "",
    seamless ? "" : "bg-[var(--color-surface)]",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  // Less padding on a narrow container: seven days of the calendar and their
  // gaps need 292 px, so the form fits a 340 px column of a website with days
  // of about 40 px (MA-W17). A narrower column cannot have them.
  const column = `max-w-xl mx-auto${seamless ? "" : " px-2 @sm:px-4 @md:px-6"}`;

  const form = (
    <BookingForm {...bookingFormPropsFor(r, slug, lang)} {...(formProps ?? {})} />
  );

  // The preview lies inside the admin's own <main>.
  const Root = mode === "preview" ? "div" : "main";

  return (
    <Root className={rootClass} style={rootStyle} lang={t.htmlLang}>
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
      {/* The root layout says lang="de" for every page. An English booking
          page corrects the document itself, so browsers do not offer to
          translate it and screen readers pick the right voice. */}
      {mode !== "preview" && t.htmlLang !== "de" && (
        <script
          dangerouslySetInnerHTML={{
            __html: `document.documentElement.lang=${JSON.stringify(t.htmlLang)}`,
          }}
        />
      )}

      <div className="@container">
        {showHero && (
          <Hero
            style={heroStyle}
            title={title}
            welcome={welcome}
            address={r.address ?? ""}
            menuUrl={isHttpUrl(r.menuUrl) ? r.menuUrl.trim() : null}
            menuLabel={t.menuLink}
            logoUrl={logoUrl}
            heroImageUrl={heroImageUrl}
            logoAlt={r.name ?? title}
            moreLabel={t.welcomeMore}
            lessLabel={t.welcomeLess}
          />
        )}

        {/* Below a hero a seamless form needs air too, or its heading sits on
            the hero's lower edge. */}
        <div className={`${column}${!seamless || showHero ? " pt-8" : ""}`}>
          {inactive ? (
            <div className={seamless ? "py-4" : undefined}>
              <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-3">
                {t.bookingUnavailable}
              </h2>
              {r.deactivationMessage && (
                <p className="text-sm text-[var(--color-on-surface-variant)] mb-3">
                  {r.deactivationMessage}
                </p>
              )}
              {/* Never only the heading (VB-005): the phone number, else the
                  e-mail address, else the address with a sentence. */}
              {!r.phone && closedEmail && (
                <p className="text-sm text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
                  {t.emailAvailable}{" "}
                  <a href={`mailto:${closedEmail}`} className="font-medium text-[var(--color-on-surface)] underline">
                    {closedEmail}
                  </a>
                </p>
              )}
              {!r.phone && !closedEmail && (
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  {t.contactRestaurant}
                  {r.address && (
                    <>
                      <br />
                      <span className="font-medium text-[var(--color-on-surface)]">{r.address}</span>
                    </>
                  )}
                </p>
              )}
              {r.phone && (
                // The number is a link: on a phone one tap calls the restaurant.
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  {t.phoneAvailable}{" "}
                  <a
                    href={`tel:${r.phone.replace(/[^+\d]/g, "")}`}
                    className="font-medium text-[var(--color-on-surface)] underline whitespace-nowrap"
                  >
                    {r.phone}
                  </a>
                </p>
              )}
            </div>
          ) : (
            <div>
              {/* Without scripts the form can load nothing: it used to show
                  "Verfügbarkeit wird geprüft…" for good (S2GP-3). The guest
                  reads why instead, and the phone number where there is one. */}
              {mode !== "preview" && (
                <noscript>
                  <style>{`.${scope} [data-needs-script]{display:none}`}</style>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {NO_SCRIPT[lang].text}
                    {r.phone && (
                      <>
                        {" "}
                        {NO_SCRIPT[lang].phone}{" "}
                        <a
                          href={`tel:${r.phone.replace(/[^+\d]/g, "")}`}
                          className="font-medium text-[var(--color-on-surface)] underline whitespace-nowrap"
                        >
                          {r.phone}
                        </a>
                        .
                      </>
                    )}
                  </p>
                </noscript>
              )}
              <div data-needs-script="">{form}</div>
            </div>
          )}

          {(manageHref || (!inactive && (loyaltyHref || voucherHref))) && (
            // A link is 44 px high for a finger.
            <p className="flex flex-wrap gap-x-6 text-sm text-[var(--color-on-surface-variant)] pt-3">
              {[
                // A closed page still leads to the table a guest has.
                { href: manageHref && `${manageHref}?lang=${lang}`, label: t.manageLink },
                { href: !inactive && voucherHref, label: t.voucherLink },
                { href: !inactive && loyaltyHref, label: t.loyaltyLink },
              ].map(
                ({ href, label }) =>
                  href && (
                    <a
                      key={href}
                      href={href}
                      target={mode === "embed" ? "_blank" : undefined}
                      rel="noopener"
                      className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-[var(--color-on-surface)]"
                    >
                      {label}
                    </a>
                  ),
              )}
            </p>
          )}
        </div>
      </div>

      {children}

      {/* Last on the page: activities and events used to follow below it. */}
      <div className="@container">
        <div className={seamless ? column : `${column} pb-10`}>
          <LegalFooter
            impressumUrl={r.impressumUrl ?? null}
            privacyUrl={r.privacyUrl ?? null}
            statistics={!!tracking}
            seamless={seamless}
            t={t}
          />
        </div>
      </div>
      {tracking && <StatisticsConsent slug={slug} tracking={tracking} lang={lang} privacyUrl={r.privacyUrl ?? null} />}
    </Root>
  );
}

/* ── Legal footer ───────────────────────────────────────────────────────── */

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim());
}

/** Impressum and Datenschutz links (only those that are set) plus the
 *  "Powered by platzeo" badge. Ends the page in every mode. */
function LegalFooter({
  impressumUrl,
  privacyUrl,
  statistics,
  seamless,
  t,
}: {
  impressumUrl: string | null;
  privacyUrl: string | null;
  statistics: boolean;
  seamless: boolean;
  t: ReturnType<typeof getBookingStrings>;
}) {
  const links = [
    isHttpUrl(impressumUrl) ? { href: impressumUrl.trim(), label: t.impressum } : null,
    isHttpUrl(privacyUrl) ? { href: privacyUrl.trim(), label: t.privacy } : null,
  ].filter((l): l is { href: string; label: string } => l !== null);
  const link =
    "hover:underline hover:text-[var(--color-on-surface)] pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11";

  return (
    <footer
      className={`flex flex-col items-center gap-3 text-xs text-[var(--color-on-surface-variant)] ${
        seamless ? "pt-5 pb-1" : "pt-6"
      }`}
    >
      {(links.length > 0 || statistics) && (
        <nav className="flex flex-wrap items-center justify-center gap-x-5">
          {links.map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className={link}>
              {l.label}
            </a>
          ))}
          {statistics && <StatisticsLink label={t.statistics} className={link} />}
        </nav>
      )}
      <PoweredByBadge className="h-8 text-[var(--color-on-surface-variant)]" label={t.poweredBy} />
    </footer>
  );
}

/* ── Hero ───────────────────────────────────────────────────────────────── */

interface HeroProps {
  style: HeroStyle;
  title: string;
  welcome: string;
  address: string;
  menuUrl: string | null;
  menuLabel: string;
  logoUrl: string | null;
  heroImageUrl: string | null;
  logoAlt: string;
  /** The button under a long welcome text (G-32). */
  moreLabel: string;
  lessLabel: string;
}

/** Address and menu: what a guest looks for before the form. */
function HeroFacts({
  address,
  menuUrl,
  menuLabel,
  className = "justify-center",
  addressClassName = "",
}: Pick<HeroProps, "address" | "menuUrl" | "menuLabel"> & { className?: string; addressClassName?: string }) {
  if (!address && !menuUrl) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-4 ${className}`}>
      {address && (
        <p className={`min-w-0 truncate text-xs ${addressClassName}`} style={{ color: "var(--hero-text-faint)" }}>
          {address}
        </p>
      )}
      {menuUrl && (
        // A new tab: what is chosen in the form below stays.
        <a
          href={menuUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center py-1 text-sm font-medium underline underline-offset-4 pointer-coarse:min-h-11"
          style={{ color: "var(--hero-text)" }}
        >
          {menuLabel}
        </a>
      )}
    </div>
  );
}

function Hero({ style, title, welcome, address, menuUrl, menuLabel, logoUrl, heroImageUrl, logoAlt, moreLabel, lessLabel }: HeroProps) {
  // A long welcome text is cut after three lines with a "mehr" button (G-32).
  const labels = { moreLabel, lessLabel };
  const facts = { address, menuUrl, menuLabel };
  // Centered content shared by `gradient` and `sidebyside`.
  const centered = (
    <div className="relative max-w-xl mx-auto px-6 text-center">
      <div className="flex items-center justify-center gap-3 mb-3">
        <HeroLogo logoUrl={logoUrl} alt={logoAlt} className="h-9" />
        <h1
          className="font-display text-2xl @3xl:text-3xl font-bold leading-tight"
          style={{ color: "var(--hero-text)" }}
        >
          {title}
        </h1>
      </div>
      {welcome && (
        <WelcomeText
          text={welcome}
          lines={3}
          className="text-sm leading-relaxed"
          wrapperClassName="max-w-sm mx-auto mb-2"
          style={{ color: "var(--hero-text-muted)" }}
          {...labels}
        />
      )}
      <HeroFacts {...facts} />
    </div>
  );

  if (style === "sidebyside" && heroImageUrl) {
    return (
      <div className="grid @3xl:grid-cols-2 gap-0 items-stretch">
        <div
          className="bg-cover bg-center min-h-[200px] @3xl:min-h-[320px]"
          style={{ backgroundImage: `url(${heroImageUrl})` }}
        />
        <div className="gradient-primary relative overflow-hidden flex items-center">
          <div className="py-10 w-full">{centered}</div>
        </div>
      </div>
    );
  }

  if (style === "fullwidth") {
    // Full-bleed, taller, bigger display title, wider welcome text.
    // With an image, on a phone narrower than 400 px the image is lower, so
    // that the form starts in the upper half of a 640 px screen (G-32); it
    // ended at 423 px there and the form began at 465. Title and welcome
    // text are one step smaller there, for a long title and welcome text.
    return (
      <div
        className={`gradient-primary relative overflow-hidden flex items-center ${
          heroImageUrl ? "min-h-[320px] @max-[400px]:min-h-0 @3xl:min-h-[420px]" : ""
        }`}
      >
        <HeroPhoto heroImageUrl={heroImageUrl} />
        <div className={`relative w-full py-16 @3xl:py-20${heroImageUrl ? " @max-[400px]:py-3" : ""}`}>
          <div className="max-w-3xl mx-auto px-6 text-center">
            <HeroLogo logoUrl={logoUrl} alt={logoAlt} className="mx-auto mb-4 h-14" />
            <h1
              className="font-display text-3xl @max-[400px]:text-2xl @3xl:text-5xl font-bold leading-tight mb-4"
              style={{ color: "var(--hero-text)" }}
            >
              {title}
            </h1>
            {welcome && (
              <WelcomeText
                text={welcome}
                lines={3}
                className="text-base @max-[400px]:text-sm @3xl:text-lg leading-relaxed"
                wrapperClassName="max-w-lg mx-auto mb-3"
                style={{ color: "var(--hero-text-muted)" }}
                {...labels}
              />
            )}
            <HeroFacts {...facts} />
          </div>
        </div>
      </div>
    );
  }

  if (style === "compact") {
    // Single thin row: logo + title left-aligned, small welcome text.
    return (
      <div className="gradient-primary relative overflow-hidden">
        <HeroPhoto heroImageUrl={heroImageUrl} />
        <div className="relative max-w-xl mx-auto px-6 py-4 flex items-center gap-3">
          <HeroLogo logoUrl={logoUrl} alt={logoAlt} className="h-8" />
          <div className="min-w-0 flex-1">
            <h1
              className="font-display text-lg font-bold leading-tight truncate"
              style={{ color: "var(--hero-text)" }}
            >
              {title}
            </h1>
            {welcome && (
              <WelcomeText
                text={welcome}
                lines={1}
                layout="inline"
                className="text-xs leading-snug"
                style={{ color: "var(--hero-text-muted)" }}
                {...labels}
              />
            )}
          </div>
          <HeroFacts {...facts} className="flex-shrink-0 max-w-[40%] justify-end" addressClassName="hidden @md:block" />
        </div>
      </div>
    );
  }

  // `gradient`, the default: the plain colour or the photo. The stored value
  // is older than the look; the admin calls it "Farbe".
  return (
    <div className="gradient-primary relative overflow-hidden">
      <HeroPhoto heroImageUrl={heroImageUrl} />
      <div className="py-10">{centered}</div>
    </div>
  );
}

