import type { Metadata } from "next";
import { BookingPageShell, resolveBookingLang } from "@/components/booking/booking-page-shell";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { EventsList } from "@/components/booking/events-list";
import { EmbedBridge } from "./embed-bridge";
import { normalizeHexInput, type BookingThemeMode } from "@/lib/booking-styling";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";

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
 *   sections=<list>        what follows the table form: "activities", "events",
 *                          both separated by a comma, or "all". Default: none.
 *                          The embed shows the table form only unless the
 *                          website asks for more, so nothing appears on a
 *                          restaurant's website that it did not put there.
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
  activities: boolean;
  events: boolean;
}

/** `sections=activities,events` (or `all`); unknown names are ignored. */
function parseSections(value: string | undefined): { activities: boolean; events: boolean } {
  const names = (value ?? "")
    .toLowerCase()
    .split(/[\s,;+]+/)
    .filter(Boolean);
  const all = names.includes("all");
  return {
    activities: all || names.includes("activities"),
    events: all || names.includes("events"),
  };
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
    ...parseSections(first(sp.sections)),
  };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const opts = parseEmbedOptions(await searchParams);
  const r = await getPublicRestaurant(slug);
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
  const query = await searchParams;
  const opts = parseEmbedOptions(query);
  const r = await getPublicRestaurant(slug);
  // No restaurant under this address: it may be an old one that still redirects.
  if (!r) return redirectOldSlugOrNotFound(slug, "/embed", query);
  const lang = opts.lang ?? resolveBookingLang(r.bookingLanguage);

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
      {opts.activities && (
        <ActivitiesSection slug={slug} lang={lang} privacyUrl={r.privacyUrl} embedded seamless={opts.seamless} />
      )}
      {opts.events && (
        <EventsList slug={slug} lang={lang} privacyUrl={r.privacyUrl} embedded seamless={opts.seamless} />
      )}
      <EmbedBridge widgetId={opts.widgetId} />
    </BookingPageShell>
  );
}
