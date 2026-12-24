// <slug>.platzeo.de/impressum: the Impressum Platzeo generates from the
// facts the restaurant entered (M-015). A restaurant with its own Impressum
// link is sent there; one whose facts are not complete has no such page.

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TenantLegalPage, type TenantLegalSection } from "@/components/legal/tenant-legal-page";
import { LEGAL_FORMS, impressumComplete, usableLegalUrl, type ImpressumData, type LegalForm } from "@/lib/legal/impressum";
import { loadTenantLegalFacts } from "@/lib/legal/tenant-legal";
import { storedGuestLang } from "@/lib/guest-language";
import { guestOrigin } from "@/lib/custom-domain/active";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}

const TEXT = {
  de: {
    title: "Impressum",
    subtitle: "Angaben gemäß § 5 DDG",
    provider: "Anbieter",
    represented: "Vertreten durch",
    contact: "Kontakt",
    phone: "Telefon",
    email: "E-Mail",
    register: "Registereintrag",
    registerCourt: "Registergericht",
    registerNumber: "Registernummer",
    tax: "Steuerliche Angaben",
    vatId: "Umsatzsteuer-Identifikationsnummer gemäß § 27a Umsatzsteuergesetz",
    economicId: "Wirtschafts-Identifikationsnummer gemäß § 139c Abgabenordnung",
    authority: "Zuständige Aufsichtsbehörde",
    operates: (name: string) => `Betreiber von ${name}`,
    footnote: (name: string) => `Diese Seite erstellt Platzeo aus den Angaben von ${name}.`,
  },
  en: {
    title: "Legal notice",
    subtitle: "Information pursuant to § 5 DDG (German Digital Services Act)",
    provider: "Provider",
    represented: "Represented by",
    contact: "Contact",
    phone: "Phone",
    email: "Email",
    register: "Register entry",
    registerCourt: "Register court",
    registerNumber: "Register number",
    tax: "Tax details",
    vatId: "VAT identification number pursuant to § 27a of the German VAT Act",
    economicId: "Business identification number pursuant to § 139c of the German Fiscal Code",
    authority: "Supervisory authority",
    operates: (name: string) => `Operator of ${name}`,
    footnote: (name: string) => `Platzeo creates this page from the details provided by ${name}.`,
  },
} as const;

function langOf(bookingLanguage: string | null, override: "de" | "en" | null): "de" | "en" {
  return override ?? (bookingLanguage === "en" ? "en" : "de");
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await loadTenantLegalFacts(slug);
  if (!r) return {};
  const t = TEXT[langOf(r.bookingLanguage, storedGuestLang((await searchParams).lang))];
  return { title: `${t.title} | ${r.name}`, alternates: { canonical: `${await guestOrigin(slug)}/impressum` } };
}

function impressumSections(imprint: ImpressumData, restaurantName: string, lang: "de" | "en"): TenantLegalSection[] {
  const t = TEXT[lang];
  const form = imprint.legalForm ? LEGAL_FORMS[imprint.legalForm as LegalForm] : undefined;
  const sections: TenantLegalSection[] = [
    {
      title: t.provider,
      body: (
        <p>
          {imprint.legalName}
          {form && form.label !== "Einzelunternehmen" && (
            <>
              <br />
              {form.label}
            </>
          )}
          {imprint.legalName?.trim() !== restaurantName.trim() && (
            <>
              <br />
              {t.operates(restaurantName)}
            </>
          )}
          <br />
          <br />
          {imprint.street}
          <br />
          {imprint.postalCode} {imprint.city}
          {imprint.country && (
            <>
              <br />
              {imprint.country}
            </>
          )}
        </p>
      ),
    },
  ];
  if (imprint.representative && !form?.person) {
    sections.push({ title: t.represented, body: <p>{imprint.representative}</p> });
  }
  sections.push({
    title: t.contact,
    body: (
      <p>
        {t.phone}:{" "}
        <a href={`tel:${imprint.phone?.replace(/[^+0-9]/g, "")}`} className="underline underline-offset-2">
          {imprint.phone}
        </a>
        <br />
        {t.email}:{" "}
        <a href={`mailto:${imprint.email}`} className="underline underline-offset-2 [overflow-wrap:anywhere]">
          {imprint.email}
        </a>
      </p>
    ),
  });
  if (imprint.registerCourt || imprint.registerNumber) {
    sections.push({
      title: t.register,
      body: (
        <p>
          {t.registerCourt}: {imprint.registerCourt}
          <br />
          {t.registerNumber}: {imprint.registerNumber}
        </p>
      ),
    });
  }
  if (imprint.vatId || imprint.economicId) {
    sections.push({
      title: t.tax,
      body: (
        <p>
          {imprint.vatId && (
            <>
              {t.vatId}: {imprint.vatId}
            </>
          )}
          {imprint.vatId && imprint.economicId && <br />}
          {imprint.economicId && (
            <>
              {t.economicId}: {imprint.economicId}
            </>
          )}
        </p>
      ),
    });
  }
  if (imprint.authority) sections.push({ title: t.authority, body: <p>{imprint.authority}</p> });
  return sections;
}

export default async function TenantImpressumPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const r = await loadTenantLegalFacts(slug);
  if (!r) return redirectOldSlugOrNotFound(slug, "/impressum");
  // The restaurant's own Impressum wins.
  const own = usableLegalUrl(r.impressumUrl);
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
      subtitle={t.subtitle}
      sections={impressumSections(r.imprint, r.name, lang)}
      footnote={t.footnote(r.name)}
    />
  );
}
