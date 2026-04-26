import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CalendarX2 } from "lucide-react";
import { BookingForm } from "@/components/booking/booking-form";
import { EmbedBridge } from "./embed-bridge";
import { buildScopedBookingCss, getFontHref } from "@/lib/booking-styling";
import { getBookingStrings } from "@/lib/booking-i18n";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

/* ── Colour helpers (same as app/[slug]/page.tsx) ── */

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

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function lightenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r + (255 - r) * amount),
    Math.round(g + (255 - g) * amount),
    Math.round(b + (255 - b) * amount),
  );
}

function darkenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r * (1 - amount)),
    Math.round(g * (1 - amount)),
    Math.round(b * (1 - amount)),
  );
}

/* ── Validate a hex colour string ── */
function isValidHex(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex);
}

export default async function EmbedPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;

  // Extract URL params
  const themeParam = typeof sp.theme === "string" ? sp.theme : undefined;
  const primaryParam = typeof sp.primary === "string" ? sp.primary : undefined;
  const widgetId = typeof sp.id === "string" ? sp.id : "default";
  const seamless = sp.seamless === "true" || sp.seamless === "1";

  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = headersList.get("x-forwarded-proto") || "http";
  const baseUrl = `${protocol}://${host}`;

  const res = await fetch(`${baseUrl}/api/booking/${slug}`, {
    cache: "no-store",
  });

  if (!res.ok) {
    notFound();
  }

  const r = await res.json();

  // Determine primary colour: URL param overrides restaurant setting
  let primaryColor = r.primaryColor || "#14422b";
  if (primaryParam) {
    const decoded = decodeURIComponent(primaryParam);
    const candidate = decoded.startsWith("#") ? decoded : `#${decoded}`;
    if (isValidHex(candidate)) {
      primaryColor = candidate;
    }
  }

  // Determine theme: URL param overrides restaurant setting
  const themeMode =
    themeParam === "light" || themeParam === "dark"
      ? themeParam
      : r.themeMode || "light";
  const isDark = themeMode === "dark";

  // Colour logic (same as main booking page)
  const primaryLum = luminance(primaryColor);
  const isLightPrimary = primaryLum > 0.4;

  const containerColor = isLightPrimary
    ? darkenHex(primaryColor, 0.15)
    : lightenHex(primaryColor, 0.25);

  const onPrimary = isLightPrimary ? "#1a1a1a" : "#ffffff";

  const colorOverrides: Record<string, string> = {
    "--color-primary": primaryColor,
    "--color-primary-container": containerColor,
    "--color-primary-hover": darkenHex(primaryColor, 0.2),
    "--color-on-primary": onPrimary,
    "--color-status-confirmed": primaryColor,
  };

  if (isDark) {
    Object.assign(colorOverrides, {
      "--color-surface": "#121517",
      "--color-surface-dim": "#0e1012",
      "--color-surface-bright": "#1e2528",
      "--color-surface-container-lowest": "#0e1012",
      "--color-surface-container-low": "#191c1e",
      "--color-surface-container": "#1e2528",
      "--color-surface-container-high": "#282e32",
      "--color-surface-container-highest": "#333a3f",
      "--color-on-surface": "#e0e3e5",
      "--color-on-surface-variant": "#bec3c8",
      "--color-outline": "#8c9196",
      "--color-outline-variant": "#3f484f",
    });
  }

  const styleOverrides = colorOverrides as React.CSSProperties;
  const t = getBookingStrings(r.bookingLanguage);

  // Booking-page customisation: font, radius, button-style, custom CSS
  const SCOPE = "platzeo-booking-embed";
  const fontHref = getFontHref(r.fontFamily);
  const scopedCss = buildScopedBookingCss({
    scope: SCOPE,
    fontFamily: r.fontFamily,
    cornerRadius: r.cornerRadius,
    buttonStyle: r.buttonStyle,
    customCss: r.customCss,
  });

  const formProps = {
    slug,
    maxPartySize: r.maxPartySize ?? 8,
    phoneVisible: r.phoneVisible ?? true,
    notesVisible: r.notesVisible ?? true,
    occasionVisible: r.occasionVisible ?? false,
    occasionOptions: r.occasionOptions ?? null,
    footerText: r.footerText ?? null,
    stepLabels: r.stepLabels ?? null,
    confirmationMsg: r.confirmationMsg ?? null,
    pendingMsg: r.pendingMsg ?? null,
    language: r.bookingLanguage ?? "de",
    termsEnabled: r.termsEnabled ?? false,
    termsUrl: r.termsUrl ?? null,
    newsletterEnabled: r.newsletterEnabled ?? false,
    newsletterLabel: r.newsletterLabel ?? null,
    guestCountStyle: (r.guestCountStyle as "buttons" | "dropdown" | "stepper" | null) ?? "buttons",
  };

  // Inactive booking page - minimal message
  if (r.bookingPageActive === false) {
    return (
      <div
        className={`${SCOPE} ${seamless ? "" : "bg-[var(--color-surface)] p-6"}`}
        style={seamless ? { ...styleOverrides, background: "transparent" } : styleOverrides}
        lang={t.htmlLang}
      >
        {fontHref && <link rel="stylesheet" href={fontHref} />}
        {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
        <EmbedBridge widgetId={widgetId} />
        <div className="max-w-xl mx-auto">
          <div
            className={seamless
              ? "flex flex-col items-center text-center py-4"
              : "bg-[var(--color-surface-container-lowest)] rounded-xl p-8 flex flex-col items-center text-center"
            }
            style={seamless ? undefined : { boxShadow: "var(--shadow-ambient)" }}
          >
            <div className="w-16 h-16 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mb-4">
              <CalendarX2 className="w-8 h-8 text-[var(--color-on-surface-variant)]" />
            </div>
            <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">
              {t.embedUnavailable}
            </h2>
            {r.deactivationMessage && (
              <p className="text-sm text-[var(--color-on-surface-variant)] max-w-sm">
                {r.deactivationMessage}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (seamless) {
    return (
      <div
        className={SCOPE}
        style={{ ...styleOverrides, background: "transparent" }}
        lang={t.htmlLang}
      >
        {fontHref && <link rel="stylesheet" href={fontHref} />}
        {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
        <EmbedBridge widgetId={widgetId} />
        <div className="max-w-xl mx-auto">
          <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-6">
            {r.formHeading || t.bookingTitle}
          </h2>
          <BookingForm {...formProps} />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${SCOPE} bg-[var(--color-surface)] p-6`}
      style={styleOverrides}
      lang={t.htmlLang}
    >
      {fontHref && <link rel="stylesheet" href={fontHref} />}
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}
      <EmbedBridge widgetId={widgetId} />
      <div className="max-w-xl mx-auto">
        <div
          className="bg-[var(--color-surface-container-lowest)] rounded-xl p-8"
          style={{ boxShadow: "var(--shadow-ambient)" }}
        >
          <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-6">
            {r.formHeading || t.bookingTitle}
          </h2>
          <BookingForm {...formProps} />
        </div>
      </div>
    </div>
  );
}
