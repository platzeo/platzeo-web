// Guest self-service page reached from the confirmation e-mail
// (https://<slug>.platzeo.de/manage?token=…). The server half fetches the
// restaurant so the design settings, language and <title> are right from the
// first paint; the token-gated reservation lookup lives in ManageClient.
//
// The hero below mirrors the `gradient` hero of components/booking/
// booking-page-shell.tsx; it is copied rather than imported so this page
// doesn't pull the whole booking form into its bundle. If the shell ever
// exports its Hero, switch to that.

import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { MapPin, UtensilsCrossed } from "lucide-react";
import {
  buildScopedBookingCss,
  computeBookingVars,
  getFontHref,
} from "@/lib/booking-styling";
import { getBookingStrings } from "@/lib/booking-i18n";
import { resolveBookingLang, type BookingLang } from "@/lib/booking-errors";
import { ManageClient } from "./manage-client";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}

const SCOPE = "platzeo-manage-page";

const PAGE_LABEL: Record<BookingLang, string> = {
  de: "Reservierung verwalten",
  en: "Manage reservation",
};

async function fetchRestaurant(slug: string) {
  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = headersList.get("x-forwarded-proto") || "http";
  const res = await fetch(`${protocol}://${host}/api/booking/${slug}`, { cache: "no-store" });
  if (!res.ok) return null;
  return res.json();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await fetchRestaurant(slug);
  if (!r) return {};
  const lang = resolveBookingLang(r.bookingLanguage);
  const name = r.pageTitle || r.name;
  return {
    title: name ? `${PAGE_LABEL[lang]} – ${name}` : PAGE_LABEL[lang],
  };
}

export default async function ManageReservationPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { token } = await searchParams;
  const r = await fetchRestaurant(slug);
  if (!r) notFound();

  const lang = resolveBookingLang(r.bookingLanguage);
  const t = getBookingStrings(lang);
  const hasHeroImage = !!r.heroImageUrl;

  const vars = computeBookingVars({
    primaryColor: r.primaryColor,
    themeMode: r.themeMode,
    hasHeroImage,
  });
  const fontHref = getFontHref(r.fontFamily);
  const scopedCss = buildScopedBookingCss({
    scope: SCOPE,
    fontFamily: r.fontFamily,
    cornerRadius: r.cornerRadius,
    buttonStyle: r.buttonStyle,
    customCss: r.customCss,
    baseVars: vars.baseVars,
    autoDarkVars: vars.autoDarkVars,
  });

  const title: string = r.pageTitle || r.name || "Restaurant";
  const address = [r.address, r.city].filter(Boolean).join(", ");

  return (
    <div
      className={`${SCOPE} min-h-screen bg-[var(--color-surface)] text-[var(--color-on-surface)]`}
      style={vars.inlineVars as CSSProperties}
      lang={t.htmlLang}
    >
      {fontHref && <link rel="stylesheet" href={fontHref} />}
      {scopedCss && <style dangerouslySetInnerHTML={{ __html: scopedCss }} />}

      {/* Hero — same look as the booking page's `gradient` hero */}
      <div className="gradient-primary relative overflow-hidden">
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

      <ManageClient
        slug={slug}
        token={typeof token === "string" && token ? token : null}
        lang={lang}
        restaurant={{
          address: r.address ?? null,
          city: r.city ?? null,
          phone: r.phone ?? null,
        }}
      />
    </div>
  );
}
