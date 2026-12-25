// <slug>.platzeo.de/datenschutz: the privacy notice Platzeo generates for a
// restaurant's booking page from its template (M-015). SWITCHED OFF until
// the owner approves the text (lib/legal/links.ts): while off, every
// address answers 404, as before. While on, a restaurant with its own
// privacy link is sent there, and one without complete Impressum facts
// (the notice names the controller with them) has no such page.

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TenantLegalPage } from "@/components/legal/tenant-legal-page";
import { impressumComplete, usableLegalUrl } from "@/lib/legal/impressum";
import { privacyTemplateEnabled } from "@/lib/legal/links";
import { PRIVACY_TEMPLATE_STAND, privacySections } from "@/lib/legal/privacy-template";
import { loadTenantLegalFacts } from "@/lib/legal/tenant-legal";
import { storedGuestLang } from "@/lib/guest-language";
import { guestOrigin } from "@/lib/custom-domain/active";
import { rootOrigin } from "@/lib/restaurant-url";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}

const TEXT = {
  de: {
    title: "Datenschutzhinweise",
    subtitle: (name: string) => `Wie ${name} mit Ihren Angaben aus Reservierungen und Buchungen umgeht.`,
    stand: (date: string) => `Stand: ${date}`,
  },
  en: {
    title: "Privacy notice",
    subtitle: (name: string) => `How ${name} handles the details you give when you reserve or book.`,
    stand: (date: string) => `Last updated: ${date}`,
  },
} as const;

function langOf(bookingLanguage: string | null, override: "de" | "en" | null): "de" | "en" {
  return override ?? (bookingLanguage === "en" ? "en" : "de");
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  if (!privacyTemplateEnabled()) return {};
  const { slug } = await params;
  const r = await loadTenantLegalFacts(slug);
  if (!r) return {};
  const t = TEXT[langOf(r.bookingLanguage, storedGuestLang((await searchParams).lang))];
  return { title: `${t.title} | ${r.name}`, alternates: { canonical: `${await guestOrigin(slug)}/datenschutz` } };
}

export default async function TenantPrivacyPage({ params, searchParams }: Props) {
  // Off until the owner has approved the text: nothing here exists.
  if (!privacyTemplateEnabled()) notFound();
  const { slug } = await params;
  const r = await loadTenantLegalFacts(slug);
  if (!r) return redirectOldSlugOrNotFound(slug, "/datenschutz");
  // The restaurant's own privacy policy wins.
  const own = usableLegalUrl(r.privacyUrl);
  if (own) redirect(own);
  if (!r.imprint || !impressumComplete(r.imprint)) notFound();
  const override = storedGuestLang((await searchParams).lang);
  const lang = langOf(r.bookingLanguage, override);
  const t = TEXT[lang];
  return (
    <TenantLegalPage
      lang={lang}
      restaurantName={r.name}
      bookingPageHref={`${await guestOrigin(slug)}/${override ? `?lang=${override}` : ""}`}
      title={t.title}
      subtitle={t.subtitle(r.name)}
      sections={privacySections(lang, {
        restaurantName: r.name,
        host: new URL(await guestOrigin(slug)).host,
        imprint: r.imprint,
        offers: r.offers,
        services: r.services,
        platzeoPrivacyUrl: `${rootOrigin()}/datenschutz`,
      })}
      footnote={PRIVACY_TEMPLATE_STAND ? t.stand(PRIVACY_TEMPLATE_STAND) : undefined}
    />
  );
}
