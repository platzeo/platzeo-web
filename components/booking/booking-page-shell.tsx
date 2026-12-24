// Shared booking page shell: font faces, scoped <style>, hero (all
// four heroStyle variants), inactive-state card, form card with BookingForm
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
import { CalendarX2, MapPin, Phone, UtensilsCrossed } from "lucide-react";
import { BookingForm, type BookingFormProps } from "@/components/booking/booking-form";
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

export type BookingShellMode ="page" | "embed" | "preview";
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
  /** Transparent page background, no outer card / shadow (embed `seamless=1`). */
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
  /** The restaurant's statistics services: the page asks the guest first. */
  tracking?: TrackingConfig | null;
  /** Rendered after the form card — Aktivitäten, Veranstaltungen, bridges. */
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

  // Less padding on a narrow container: on a 390 px phone the days of the
  // calendar are then 40 px wide, and the form fits a 240 px column of a
  // website without scrolling sideways. Below 384 px (a phone of 360, or a
  // 390 px phone whose website keeps its own margins around the widget)
  // page, card and calendar give up most of their padding, so a day stays
  // about 40 px wide down to 340 px (MA-W17). Seven such days and their
  // gaps need 292 px; a narrower column cannot have them.
  const cardClass = seamless
    ? ""
    : "bg-[var(--color-surface-container-lowest)] rounded-xl p-3 @sm:p-5 @md:p-8";
  const cardStyle = seamless ? undefined : { boxShadow: "var(--shadow-ambient)" };

  const form = (
    <BookingForm {...bookingFormPropsFor(r, slug, lang)} {...(formProps ?? {})} />
  );

  return (
    <div className={rootClass} style={rootStyle} lang={t.htmlLang}>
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
            logoUrl={logoUrl}
            heroImageUrl={heroImageUrl}
            logoAlt={r.name ?? title}
            moreLabel={t.welcomeMore}
            lessLabel={t.welcomeLess}
          />
        )}

        {/* Seamless has no card and no page padding; below a hero it still
            needs air, or the form heading sits on the hero's lower edge. */}
        <div
          className={
            seamless
              ? `max-w-xl mx-auto${showHero ? " pt-8" : ""}`
              : "max-w-xl mx-auto px-2 @sm:px-4 @md:px-6 pt-10"
          }
        >
          {inactive ? (
            <div
              className={`${cardClass} flex flex-col items-center text-center${seamless ? " py-4" : ""}`}
              style={cardStyle}
            >
              <div className="w-16 h-16 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mb-4">
                <CalendarX2 className="w-8 h-8 text-[var(--color-on-surface-variant)]" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">
                {t.bookingUnavailable}
              </h2>
              {r.deactivationMessage && (
                <p className="text-sm text-[var(--color-on-surface-variant)] mb-4 max-w-sm">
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
                <p className="text-sm text-[var(--color-on-surface-variant)] max-w-sm">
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
                  <Phone className="inline w-4 h-4 mr-1.5 align-[-3px]" aria-hidden="true" />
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
            <div className={cardClass} style={cardStyle}>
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

          {loyaltyHref && !inactive && (
            // The link is 44 px high for a finger; the text stays where it
            // was (12 px of the old padding are now inside the link).
            <p className="text-sm text-center text-[var(--color-on-surface-variant)] pt-3">
              <a
                href={loyaltyHref}
                className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-[var(--color-on-surface)]"
              >
                {t.loyaltyLink}
              </a>
            </p>
          )}
        </div>
      </div>

      {children}

      {/* Last on the page: activities and events used to follow below it. */}
      <div className="@container">
        <div className={seamless ? "max-w-xl mx-auto" : "max-w-xl mx-auto px-2 @sm:px-4 @md:px-6 pb-10"}>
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
    </div>
  );
}

/* ── Legal footer ───────────────────────────────────────────────────────── */

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim());
}

/** Impressum · Datenschutz links (only those that are set) plus the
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
        <nav className="flex flex-wrap items-center justify-center gap-x-2">
          {links.map((l, i) => (
            <span key={l.href} className="flex items-center gap-x-2">
              {i > 0 && <span aria-hidden="true">·</span>}
              <a
                href={l.href}
                target="_blank"
                rel="noopener noreferrer"
                className={link}
              >
                {l.label}
              </a>
            </span>
          ))}
          {statistics && (
            <span className="flex items-center gap-x-2">
              {links.length > 0 && <span aria-hidden="true">·</span>}
              <StatisticsLink label={t.statistics} className={link} />
            </span>
          )}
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
  logoUrl: string | null;
  heroImageUrl: string | null;
  logoAlt: string;
  /** The button under a long welcome text (G-32). */
  moreLabel: string;
  lessLabel: string;
}

function HeroBackground({ heroImageUrl }: { heroImageUrl: string | null }) {
  return heroImageUrl ? (
    <div
      className="absolute inset-0 bg-cover bg-center"
      style={{ backgroundImage: `url(${heroImageUrl})` }}
    >
      {/* 60 % (HERO_IMAGE_OVERLAY): white text keeps 4.5:1 on a white photo. */}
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
  );
}

function HeroLogo({
  logoUrl,
  alt,
  sizeClass,
  iconClass,
}: {
  logoUrl: string | null;
  alt: string;
  sizeClass: string;
  iconClass: string;
}) {
  return (
    <div
      className={`${sizeClass} rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0`}
      style={{ backgroundColor: "var(--hero-glass-bg)" }}
    >
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt={alt} className="w-full h-full object-cover" />
      ) : (
        <UtensilsCrossed className={iconClass} style={{ color: "var(--hero-text)" }} />
      )}
    </div>
  );
}

function HeroAddress({
  address,
  className = "flex justify-center",
}: {
  address: string;
  /** Must include the display utility (`flex` / `hidden @md:flex`). */
  className?: string;
}) {
  if (!address) return null;
  return (
    <div
      className={`items-center gap-1.5 text-xs ${className}`}
      style={{ color: "var(--hero-text-faint)" }}
    >
      <MapPin className="w-3 h-3 flex-shrink-0" />
      <span className="truncate">{address}</span>
    </div>
  );
}

function Hero({ style, title, welcome, address, logoUrl, heroImageUrl, logoAlt, moreLabel, lessLabel }: HeroProps) {
  // A long welcome text is cut after three lines with a "mehr" button (G-32).
  const labels = { moreLabel, lessLabel };
  // Centered content shared by gradient + sidebyside (the current look).
  const centered = (
    <div className="relative max-w-xl mx-auto px-6 text-center">
      <div className="flex items-center justify-center gap-3 mb-3">
        <HeroLogo logoUrl={logoUrl} alt={logoAlt} sizeClass="w-9 h-9" iconClass="w-5 h-5" />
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
      <HeroAddress address={address} />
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
        <HeroBackground heroImageUrl={heroImageUrl} />
        <div className={`relative w-full py-16 @3xl:py-20${heroImageUrl ? " @max-[400px]:py-3" : ""}`}>
          <div className="max-w-3xl mx-auto px-6 text-center">
            <div className="flex justify-center mb-4">
              <HeroLogo logoUrl={logoUrl} alt={logoAlt} sizeClass="w-14 h-14" iconClass="w-7 h-7" />
            </div>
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
            <HeroAddress address={address} />
          </div>
        </div>
      </div>
    );
  }

  if (style === "compact") {
    // Single thin row: logo + title left-aligned, small welcome text.
    return (
      <div className="gradient-primary relative overflow-hidden">
        <HeroBackground heroImageUrl={heroImageUrl} />
        <div className="relative max-w-xl mx-auto px-6 py-4 flex items-center gap-3">
          <HeroLogo logoUrl={logoUrl} alt={logoAlt} sizeClass="w-8 h-8" iconClass="w-4 h-4" />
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
          <HeroAddress address={address} className="hidden @md:flex flex-shrink-0 max-w-[40%] min-w-0" />
        </div>
      </div>
    );
  }

  // gradient (default)
  return (
    <div className="gradient-primary relative overflow-hidden">
      <HeroBackground heroImageUrl={heroImageUrl} />
      <div className="py-10">{centered}</div>
    </div>
  );
}

// The small hero of /manage and /verify (L-12). It lives in a file of its
// own: those pages import it from there, so their bundle does not take in
// the booking form this file brings along.
export { CompactHero } from "@/components/booking/compact-hero";
