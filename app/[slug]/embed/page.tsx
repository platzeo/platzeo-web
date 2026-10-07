import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { BookingPageShell } from "@/components/booking/booking-page-shell";
import { EmbedBridge } from "./embed-bridge";
import { normalizeHexInput, type BookingThemeMode } from "@/lib/booking-styling";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";

/*
 * iFrame embed. URL: https://<slug>.platzeo.de/embed (root hosts: /<slug>/embed)
 *
 * Query params (all optional):
 *   id=<string>            widget instance id echoed in every postMessage (default "default")
 *   theme=light|dark|auto  overrides the restaurant's themeMode (auto = prefers-color-scheme)
 *   primary=<hex>          overrides primaryColor, with or without leading "#"
 *   lang=de|en             overrides bookingLanguage for every string on the page
 *   compact=1|true         hides the hero (logo/title/welcome/address): card + form only
 *   seamless=1|true        transparent page background, no outer card/shadow
 *
 * Defaults: hero shown, light card on the surface background — the iframe
 * matches the admin preview. postMessage (iframe → parent, targetOrigin "*"):
 *   {type:"platzeo:resize", id, height}
 *   {type:"platzeo:booking-confirmed", id}
 *   {type:"platzeo:step-changed", id, step}   step ∈ datetime|guest|confirm|done
 * The loader https://platzeo.de/widget.js auto-resizes any
 * <iframe data-platzeo-embed …> based on the resize messages.
 */

type SearchParams = { [key: string]: string | string[] | undefined };

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}

interface EmbedOptions {
  widgetId: string;
  theme: BookingThemeMode | null;
  primary: string | null;
  lang: BookingLang | null;
  compact: boolean;
  seamless: boolean;
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function flag(v: string | string[] | undefined): boolean {
  const s = first(v);
  return s === "1" || s === "true";
}

function parseEmbedOptions(sp: SearchParams): EmbedOptions {
  const theme = first(sp.theme);
  const lang = first(sp.lang);
  const id = first(sp.id)?.trim();
  return {
    widgetId: id ? id.slice(0, 64) : "default",
    theme: theme === "light" || theme === "dark" || theme === "auto" ? theme : null,
    primary: normalizeHexInput(first(sp.primary)),
    lang: lang === "de" || lang === "en" ? lang : null,
    compact: flag(sp.compact),
    seamless: flag(sp.seamless),
  };
}

async function fetchRestaurant(slug: string) {
  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = headersList.get("x-forwarded-proto") || "http";
  const res = await fetch(`${protocol}://${host}/api/booking/${slug}`, { cache: "no-store" });
  if (!res.ok) return null;
  return res.json();
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const opts = parseEmbedOptions(await searchParams);
  const r = await fetchRestaurant(slug);
  if (!r) return {};
  const t = getBookingStrings(opts.lang ?? r.bookingLanguage);
  const name = r.pageTitle || r.name;
  return {
    title: name ? `${t.bookingTitle} – ${name}` : t.bookingTitle,
  };
}

const SCOPE = "platzeo-booking-embed";

export default async function EmbedPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const opts = parseEmbedOptions(await searchParams);
  const r = await fetchRestaurant(slug);
  if (!r) notFound();

  return (
    <BookingPageShell
      restaurant={r}
      slug={slug}
      scope={SCOPE}
      mode="embed"
      showHero={!opts.compact}
      seamless={opts.seamless}
      themeOverride={opts.theme}
      primaryOverride={opts.primary}
      langOverride={opts.lang}
    >
      <EmbedBridge widgetId={opts.widgetId} />
    </BookingPageShell>
  );
}
