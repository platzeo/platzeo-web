// "Keine E-Mails zu Bewertungen mehr", reached from such a mail
// (/<slug>/manage/reviews?token=…, lib/reviews).
import type { Metadata } from "next";
import { resolveBookingLang } from "@/lib/booking-errors";
import { storedGuestLang } from "@/lib/guest-language";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { guestOfReviewLink } from "@/lib/reviews";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { ManageFrame } from "../manage-frame";
import { EndReviewMails } from "./end-review-mails";

type Query = { token?: string | string[]; lang?: string | string[] };
interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Query>;
}

const LABEL = { de: "E-Mails zu Bewertungen", en: "Emails about reviews" };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const r = await getPublicRestaurant((await params).slug);
  if (!r) return {};
  const lang = storedGuestLang((await searchParams).lang) ?? resolveBookingLang(r.bookingLanguage);
  return { title: `${LABEL[lang]} – ${r.pageTitle || r.name}`, robots: { index: false, follow: false } };
}

export default async function ReviewMailsPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const query = await searchParams;
  const r = await getPublicRestaurant(slug);
  if (!r) return redirectOldSlugOrNotFound(slug, "/manage/reviews", query);
  const token = typeof query.token === "string" ? query.token : "";
  const guest = await guestOfReviewLink(slug, token);
  const lang = storedGuestLang(query.lang) ?? resolveBookingLang(r.bookingLanguage);
  return (
    <ManageFrame restaurant={r} lang={lang} label={LABEL[lang]}>
      <EndReviewMails
        slug={slug}
        token={token}
        lang={lang}
        restaurantName={r.name}
        state={!guest ? "unknown" : guest.reviewEndedAt ? "ended" : "on"}
      />
    </ManageFrame>
  );
}
