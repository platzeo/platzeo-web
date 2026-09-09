import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CalendarX2, MapPin, Phone, UtensilsCrossed } from "lucide-react";
import { BookingForm } from "@/components/booking/booking-form";
import { EventsList } from "@/components/booking/events-list";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { buildScopedBookingCss, getFontHref, DARK_SURFACE_VARS } from "@/lib/booking-styling";
import { getBookingStrings } from "@/lib/booking-i18n";
import { restaurantOrigin } from "@/lib/restaurant-url";

interface Props {
  params: Promise<{ slug: string }>;
}

/** Parse hex to [r, g, b] */
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/** Relative luminance (WCAG 2.x formula) - 0 = black, 1 = white */
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Mix a hex color toward white (amount 0→1) */
function lightenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r + (255 - r) * amount),
    Math.round(g + (255 - g) * amount),
    Math.round(b + (255 - b) * amount),
  );
}

/** Mix a hex color toward black (amount 0→1) */
function darkenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r * (1 - amount)),
    Math.round(g * (1 - amount)),
    Math.round(b * (1 - amount)),
  );
}

async function fetchRestaurant(slug: string) {
  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = headersList.get("x-forwarded-proto") || "http";
  const baseUrl = `${protocol}://${host}`;
  const res = await fetch(`${baseUrl}/api/booking/${slug}`, { cache: "no-store" });
  if (!res.ok) return null;
  return res.json();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await fetchRestaurant(slug);
  if (!r) return {};
  const t = getBookingStrings(r.bookingLanguage);
  const title = r.ogTitle || r.pageTitle || r.name || t.bookingTitle;
  const description =
    r.ogDescription || r.welcomeText || r.description || undefined;
  // Social crawlers need absolute image URLs. Uploads are stored as
  // `/uploads/…` paths, so resolve them against the restaurant's own origin
  // (`https://<slug>.platzeo.de`) rather than the root metadataBase.
  const origin = restaurantOrigin(slug);
  const imageUrl: string | undefined = r.ogImageUrl || r.heroImageUrl || undefined;
  const absoluteImage = imageUrl ? new URL(imageUrl, origin).toString() : undefined;
  const images = absoluteImage ? [{ url: absoluteImage }] : undefined;
  return {
    title,
    description,
    alternates: { canonical: origin },
    openGraph: {
      title,
      description,
      url: origin,
      images,
      type: "website",
    },
    twitter: {
      card: images ? "summary_large_image" : "summary",
      title,
      description,
      images: absoluteImage ? [absoluteImage] : undefined,
    },
  };
}

export default async function LandingPage({ params }: Props) {
  const { slug } = await params;
  const r = await fetchRestaurant(slug);
  if (!r) notFound();

  // Build CSS variable overrides from the restaurant's primaryColor and themeMode
  const primaryColor = r.primaryColor || "#14422b";
  const themeMode = r.themeMode || "light";
  const isDark = themeMode === "dark";
  const isAuto = themeMode === "auto";
  const t = getBookingStrings(r.bookingLanguage);

  // Determine if primary color is "light" (luminance > 0.4)
  // Light colors need dark text on top; dark colors need white text
  const primaryLum = luminance(primaryColor);
  const isLightPrimary = primaryLum > 0.4;

  const containerColor = isLightPrimary
    ? darkenHex(primaryColor, 0.15)
    : lightenHex(primaryColor, 0.25);

  const onPrimary = isLightPrimary ? "#1a1a1a" : "#ffffff";

  const heroTextMain = isLightPrimary ? "#1a1a1a" : "#ffffff";
  const heroTextMuted = isLightPrimary ? "rgba(26,26,26,0.7)" : "rgba(255,255,255,0.75)";
  const heroTextFaint = isLightPrimary ? "rgba(26,26,26,0.5)" : "rgba(255,255,255,0.6)";
  const heroGlassBg = isLightPrimary ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.15)";
  const hasHeroImage = !!r.heroImageUrl;

  const colorOverrides: Record<string, string> = {
    "--color-primary": primaryColor,
    "--color-primary-container": containerColor,
    "--color-primary-hover": darkenHex(primaryColor, 0.2),
    "--color-on-primary": onPrimary,
    "--color-status-confirmed": primaryColor,
    "--hero-text": hasHeroImage ? "#ffffff" : heroTextMain,
    "--hero-text-muted": hasHeroImage ? "rgba(255,255,255,0.75)" : heroTextMuted,
    "--hero-text-faint": hasHeroImage ? "rgba(255,255,255,0.6)" : heroTextFaint,
    "--hero-glass-bg": hasHeroImage ? "rgba(255,255,255,0.15)" : heroGlassBg,
  };

  if (isDark) {
    Object.assign(colorOverrides, DARK_SURFACE_VARS);
  }

  const styleOverrides = colorOverrides as React.CSSProperties;

  // Booking-page customisation: font, radius, button-style, custom CSS
  const SCOPE = "platzeo-booking-page";
  const fontHref = getFontHref(r.fontFamily);
  const scopedCss = buildScopedBookingCss({
    scope: SCOPE,
    fontFamily: r.fontFamily,
    cornerRadius: r.cornerRadius,
    buttonStyle: r.buttonStyle,
    customCss: r.customCss,
    autoDarkVars: isAuto ? DARK_SURFACE_VARS : null,
  });

  // Hero variants — admin "heroStyle"
  const heroStyle: "gradient" | "fullwidth" | "compact" | "sidebyside" =
    r.heroStyle === "fullwidth" || r.heroStyle === "compact" || r.heroStyle === "sidebyside"
      ? r.heroStyle
      : "gradient";

  const heroBgInner = (
    <>
      {r.heroImageUrl ? (
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url(${r.heroImageUrl})` }}
        >
          <div className="absolute inset-0 bg-black/50" />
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
    </>
  );

  const heroContent = (
    <div className="relative max-w-xl mx-auto px-6 text-center">
      <div className="flex items-center justify-center gap-3 mb-3">
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0"
          style={{ backgroundColor: "var(--hero-glass-bg)" }}
        >
          {r.logoUrl ? (
            <img src={r.logoUrl} alt={r.name} className="w-full h-full object-cover" />
          ) : (
            <UtensilsCrossed className="w-5 h-5" style={{ color: "var(--hero-text)" }} />
          )}
        </div>
        <h1 className="font-display text-2xl md:text-3xl font-bold leading-tight" style={{ color: "var(--hero-text)" }}>
          {r.pageTitle || r.name}
        </h1>
      </div>
      {(r.welcomeText || r.description) && (
        <p className="text-sm max-w-sm mx-auto leading-relaxed mb-2" style={{ color: "var(--hero-text-muted)" }}>
          {r.welcomeText || r.description}
        </p>
      )}
      {r.address && (
        <div className="flex items-center justify-center gap-1.5 text-xs" style={{ color: "var(--hero-text-faint)" }}>
          <MapPin className="w-3 h-3 flex-shrink-0" />
          {r.address}
        </div>
      )}
    </div>
  );

  // Hero padding varies by style: compact = tight, fullwidth = generous,
  // gradient = current default, sidebyside handled separately below.
  const heroPaddingClass =
    heroStyle === "compact"
      ? "py-5"
      : heroStyle === "fullwidth"
        ? "py-16"
        : "py-10";

  const heroSection =
    heroStyle === "sidebyside" && r.heroImageUrl ? (
      <div className="grid md:grid-cols-2 gap-0 items-stretch">
        <div
          className="bg-cover bg-center min-h-[200px] md:min-h-[320px]"
          style={{ backgroundImage: `url(${r.heroImageUrl})` }}
        />
        <div className="gradient-primary relative overflow-hidden flex items-center">
          <div className="py-10 w-full">{heroContent}</div>
        </div>
      </div>
    ) : (
      <div className="gradient-primary relative overflow-hidden">
        {heroBgInner}
        <div className={heroPaddingClass}>{heroContent}</div>
      </div>
    );

  const inactive = r.bookingPageActive === false;

  return (
    <div
      className={`${SCOPE} min-h-screen bg-[var(--color-surface)]`}
      style={styleOverrides}
      lang={t.htmlLang}
    >
      {fontHref && <link rel="stylesheet" href={fontHref} />}
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}

      {heroSection}

      <div className="max-w-xl mx-auto px-6 py-10">
        {inactive ? (
          <div
            className="bg-[var(--color-surface-container-lowest)] rounded-xl p-8 flex flex-col items-center text-center"
            style={{ boxShadow: "var(--shadow-ambient)" }}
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
            {r.phone && (
              <div className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
                <Phone className="w-4 h-4 flex-shrink-0" />
                <span>{t.phoneAvailable} {r.phone}</span>
              </div>
            )}
          </div>
        ) : (
          <div
            className="bg-[var(--color-surface-container-lowest)] rounded-xl p-8"
            style={{ boxShadow: "var(--shadow-ambient)" }}
          >
            <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-6">
              {r.formHeading || t.bookingTitle}
            </h2>
            <BookingForm
              slug={slug}
              maxPartySize={r.maxPartySize ?? 8}
              phoneVisible={r.phoneVisible ?? true}
              notesVisible={r.notesVisible ?? true}
              occasionVisible={r.occasionVisible ?? false}
              occasionOptions={r.occasionOptions ?? null}
              customFields={r.customFields ?? null}
              footerText={r.footerText ?? null}
              stepLabels={r.stepLabels ?? null}
              confirmationMsg={r.confirmationMsg ?? null}
              pendingMsg={r.pendingMsg ?? null}
              language={r.bookingLanguage ?? "de"}
              termsEnabled={r.termsEnabled ?? false}
              termsUrl={r.termsUrl ?? null}
              newsletterEnabled={r.newsletterEnabled ?? false}
              newsletterLabel={r.newsletterLabel ?? null}
              guestCountStyle={(r.guestCountStyle as "buttons" | "dropdown" | "stepper" | null) ?? "buttons"}
              timeSlotStyle={(r.timeSlotStyle as "buttons" | "dropdown" | "list" | null) ?? "buttons"}
            />
          </div>
        )}
      </div>

      <ActivitiesSection slug={slug} />

      <EventsList slug={slug} />
    </div>
  );
}
