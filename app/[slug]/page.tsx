import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  BookingPageShell,
  resolveBookingLang,
} from "@/components/booking/booking-page-shell";
import { EventsList } from "@/components/booking/events-list";
import { ActivitiesSection } from "@/components/booking/activities-section";
import { getBookingStrings } from "@/lib/booking-i18n";
import { restaurantOrigin } from "@/lib/restaurant-url";

interface Props {
  params: Promise<{ slug: string }>;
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

// The scoped stylesheet is keyed on this class; the embed and the admin
// preview use their own scopes so they can coexist in one document.
const SCOPE = "platzeo-booking-page";

export default async function LandingPage({ params }: Props) {
  const { slug } = await params;
  const r = await fetchRestaurant(slug);
  if (!r) notFound();
  const lang = resolveBookingLang(r.bookingLanguage);

  return (
    <BookingPageShell restaurant={r} slug={slug} scope={SCOPE} mode="page">
      <ActivitiesSection slug={slug} lang={lang} />
      <EventsList slug={slug} lang={lang} />
    </BookingPageShell>
  );
}
