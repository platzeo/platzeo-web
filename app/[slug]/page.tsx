import type { Metadata } from "next";
import { preload } from "react-dom";
import {
  BookingPageShell,
  resolveBookingLang,
} from "@/components/booking/booking-page-shell";
import { EventsList } from "@/components/booking/events-list";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { getBookingStrings } from "@/lib/booking-i18n";
import { guestOrigin } from "@/lib/custom-domain/active";
import { closedPanelEmail, getPublicRestaurant } from "@/lib/public-restaurant";
import { getGuestProgram } from "@/lib/loyalty/public";
import { trackingOf } from "@/lib/integrations/connections";
import { ownImagePath } from "@/lib/own-image";
import { sellsOnline } from "@/lib/vouchers/settings";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { storedGuestLang } from "@/lib/guest-language";
import { JsonLd } from "@/components/directory/json-ld";
import { loadOpening } from "@/lib/closures";
import { addDaysStr, todayStr } from "@/lib/dates";
import { restaurantFacts } from "@/lib/directory/entries";
import { SPECIAL_DAYS_AHEAD, restaurantJsonLd } from "@/lib/directory/structured-data";
import { parseSelection } from "./embed/options";

interface Props {
  params: Promise<{ slug: string }>;
  /**
   * `lang=de|en`: the booking page in that language, whatever the
   * restaurant's own is. The links back from the manage and verify pages and
   * from the mails carry the language the guest booked in (S2CB-01).
   * `date`, `time`, `partySize`: open with this table chosen, as the embed
   * does. `from=directory`: the guest came from www.platzeo.de/restaurants.
   */
  searchParams: Promise<Partial<Record<"lang" | "partySize" | "date" | "time" | "from", string | string[]>>>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  if (!r) return {};
  const t = getBookingStrings(storedGuestLang((await searchParams).lang) ?? r.bookingLanguage);
  const title = r.ogTitle || r.pageTitle || r.name || t.bookingTitle;
  const description =
    r.ogDescription || r.welcomeText || r.description || undefined;
  // Social crawlers need absolute image URLs. Uploads are stored as
  // `/uploads/…` paths, so resolve them against the restaurant's own origin
  // (its own name, or `https://<slug>.platzeo.de`) rather than the root
  // metadataBase. That one is also the canonical address under both names.
  const origin = await guestOrigin(slug);
  const imageUrl = r.ogImageUrl || r.heroImageUrl || (await restaurantFacts(slug))?.pictures[0];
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
      locale: t.htmlLang === "en" ? "en_GB" : "de_DE",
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

// The scoped stylesheet is keyed on this class; the embed and the admin
// preview use their own scopes so they can coexist in one document.
const SCOPE = "platzeo-booking-page";

export default async function LandingPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const r = await getPublicRestaurant(slug);
  // No restaurant under this address: it may be an old one that still redirects.
  if (!r) return redirectOldSlugOrNotFound(slug);
  const query = await searchParams;
  const langOverride = storedGuestLang(query.lang);
  // "Noch einmal reservieren" of the guest account opens with the same party,
  // without a day.
  const partySize = typeof query.partySize === "string" && /^[1-9]\d{0,2}$/.test(query.partySize) ? Number(query.partySize) : null;
  const initialSelection = parseSelection(query) ?? (partySize ? { date: "", time: null, partySize } : null);
  const lang = langOverride ?? resolveBookingLang(r.bookingLanguage);

  // The way to the loyalty sign-up, while there is something to sign up
  // for: the programme is switched on, the add-on is booked and guests may
  // sign up themselves. The loyalty pages link back here.
  const loyalty = await getGuestProgram(r.id);
  const loyaltyHref =
    loyalty?.running && loyalty.program.signupPublic ? `${await guestOrigin(slug)}/loyalty` : null;

  // A closed page has nothing to tell a search engine.
  const facts = r.bookingOpen ? await restaurantFacts(slug) : null;
  const today = todayStr();
  const origin = await guestOrigin(slug);
  const jsonLd = facts
    ? restaurantJsonLd({
        entry: facts,
        origin,
        opening: await loadOpening({ id: facts.id, ...facts.place }, today, addDaysStr(today, SPECIAL_DAYS_AHEAD)),
        today,
        lang,
      })
    : null;

  // The photo is the largest thing on the page and a background, which the
  // browser would only find after the styles.
  const photo = ownImagePath(r.heroImageUrl);
  if (photo) preload(photo, { as: "image", fetchPriority: "high" });

  return (
    <BookingPageShell restaurant={{ ...r, email: await closedPanelEmail(r) }} slug={slug} scope={SCOPE} mode="page" tracking={await trackingOf(r.id)} loyaltyHref={loyaltyHref} manageHref={`${origin}/manage`} voucherHref={(await sellsOnline(r.id)) ? `${origin}/gutschein${langOverride ? `?lang=${langOverride}` : ""}` : null} langOverride={langOverride}
      formProps={{ initialSelection, from: query.from === "directory" ? "directory" : undefined }}>
      <JsonLd data={jsonLd} />
      <ActivitiesSection slug={slug} lang={lang} privacyUrl={r.privacyUrl} restaurantName={r.name} />
      <EventsList slug={slug} lang={lang} privacyUrl={r.privacyUrl} restaurantName={r.name} />
    </BookingPageShell>
  );
}
