import type { Metadata } from "next";
import { BookingPageShell, resolveBookingLang } from "@/components/booking/booking-page-shell";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { EventsList } from "@/components/booking/events-list";
import { EmbedBridge } from "./embed-bridge";
import { parseEmbedOptions, resolveEmbedLook, usablePrimary, type EmbedSearchParams } from "./options";
import { normalizeThemeMode } from "@/lib/booking-styling";
import { getBookingStrings } from "@/lib/booking-i18n";
import { closedPanelEmail, getPublicRestaurant } from "@/lib/public-restaurant";
import { guestOrigin } from "@/lib/custom-domain/active";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";

/*
 * iFrame embed. URL: https://<slug>.platzeo.de/embed (root hosts: /<slug>/embed)
 *
 * Query params (all optional, values in any case; parsed in ./options.ts):
 *   id=<string>            widget instance id echoed in every postMessage,
 *                          trimmed and cut at 64 characters (default "default")
 *   theme=light|dark|auto  overrides the restaurant's themeMode (auto = prefers-color-scheme)
 *   primary=<hex>          overrides primaryColor: six hex digits, with or without leading "#";
 *                          ignored when it cannot be told from the form's background
 *   lang=de|en             overrides bookingLanguage for every string on the page
 *   compact=1|true         hides the hero (logo/title/welcome/address): card + form only
 *   seamless=1|true        transparent page background, no outer card/shadow.
 *                          The theme then never follows the device: "auto"
 *                          means light, and a restaurant whose own theme is
 *                          dark keeps its background unless the address says
 *                          theme=dark (see resolveEmbedLook).
 *   sections=<list>        what follows the table form: "activities", "events",
 *                          both separated by a comma, or "all". Default: none.
 *                          The embed shows the table form only unless the
 *                          website asks for more, so nothing appears on a
 *                          restaurant's website that it did not put there.
 *   date=YYYY-MM-DD        open with this slot chosen, for a link such as "today
 *   time=HH:MM             19:00" on the restaurant's website. The slot stays
 *   partySize=<n>          chosen when it is free for that party; otherwise
 *                          the calendar opens on that day's month with what is
 *                          not free taken back (components/booking/booking-form.tsx).
 *
 * Defaults: hero shown, light card on the surface background — the iframe
 * matches the admin preview. postMessage (iframe → parent, targetOrigin "*",
 * sent by ./embed-bridge.tsx):
 *   {type:"platzeo:ready", id, lang, title, slug}   once, before the others
 *   {type:"platzeo:resize", id, height}
 *   {type:"platzeo:booking-confirmed", id, status, partySize}   status ∈ confirmed|pending|unverified
 *   {type:"platzeo:step-changed", id, step, partySize}   step ∈ datetime|guest|confirm|done;
 *                                             none while booking is closed
 *   {type:"platzeo:escape", id}               Escape pressed in the frame and not
 *                                             used there (an overlay may close)
 * The loader https://platzeo.de/widget.js auto-resizes any
 * <iframe data-platzeo-embed …> based on the resize messages.
 * postMessage (parent → iframe), read by ./embed-bridge.tsx:
 *   {type:"platzeo:backdrop", backdrop}       backdrop ∈ light|dark|unknown: what is
 *                                             behind a seamless frame whose address
 *                                             names no light or dark theme
 *
 * An address that matches no restaurant shows ./not-found.tsx, a short notice
 * that fits into a restaurant's website, not the main site's 404 page.
 */

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<EmbedSearchParams>;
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
  // For the frame's `title` on the website: what it is and whose.
  const title = getBookingStrings(lang).bookingTitle;
  const look = resolveEmbedLook(opts, r.themeMode);
  const theme = look.theme;
  // The same condition as the shell's closed state: no form, no steps.
  const closed = r.bookingPageActive === false || r.bookingOpen === false;

  return (
    <BookingPageShell
      restaurant={{ ...r, email: await closedPanelEmail(r) }}
      slug={slug}
      scope={SCOPE}
      mode="embed"
      showHero={!opts.compact}
      seamless={look.seamless}
      themeOverride={theme}
      primaryOverride={usablePrimary(opts.primary, theme ?? normalizeThemeMode(r.themeMode))}
      langOverride={opts.lang}
      manageHref={`${await guestOrigin(slug)}/manage`}
      // A card is entered in a window of our own, never in a frame.
      formProps={{ paymentPlace: "window", ...(opts.selection ? { initialSelection: opts.selection } : {}) }}
    >
      {opts.activities && (
        <ActivitiesSection slug={slug} lang={lang} privacyUrl={r.privacyUrl} restaurantName={r.name} embedded seamless={look.seamless} />
      )}
      {opts.events && (
        <EventsList slug={slug} lang={lang} privacyUrl={r.privacyUrl} restaurantName={r.name} embedded seamless={look.seamless} />
      )}
      <EmbedBridge
        widgetId={opts.widgetId}
        slug={slug}
        hasForm={!closed}
        lang={lang}
        title={r.name ? `${title} – ${r.name}` : title}
        backdropGuess={look.guess}
      />
    </BookingPageShell>
  );
}
