// The layout of the two legal pages Platzeo generates for a restaurant
// (<slug>.platzeo.de/impressum and /datenschutz, M-015): the restaurant's
// name, the way back to its booking page, the sections, and the Platzeo
// mark that ends every guest page. A reading page: one column, no boxes.

import type { ReactNode } from "react";
import { PoweredByBadge } from "@/components/brand/powered-by-badge";
import { DocumentLang } from "@/app/[slug]/document-lang";

export type TenantLegalSection = { title: string; body: ReactNode };

const TEXT = {
  de: { back: (name: string) => `Zurück zur Buchungsseite von ${name}`, poweredBy: "Powered by platzeo" },
  en: { back: (name: string) => `Back to the booking page of ${name}`, poweredBy: "Powered by platzeo" },
} as const;

export function TenantLegalPage({
  lang,
  restaurantName,
  bookingPageHref,
  title,
  subtitle,
  sections,
  footnote,
}: {
  lang: "de" | "en";
  restaurantName: string;
  bookingPageHref: string;
  title: string;
  subtitle?: string;
  sections: TenantLegalSection[];
  footnote?: ReactNode;
}) {
  const t = TEXT[lang];
  return (
    <main lang={lang} className="min-h-screen bg-[var(--color-surface)] text-[var(--color-on-surface)]">
      {lang !== "de" && <DocumentLang lang={lang} />}
      <div className="mx-auto max-w-2xl px-4 pb-12 pt-8 sm:px-6 sm:pb-16 sm:pt-12">
        <a
          href={bookingPageHref}
          className="inline-flex min-h-11 items-center text-sm text-[var(--color-on-surface-variant)] underline-offset-2 hover:text-[var(--color-on-surface)] hover:underline [overflow-wrap:anywhere]"
        >
          {t.back(restaurantName)}
        </a>
        <h1 className="mt-6 font-display text-3xl font-extrabold leading-tight tracking-[-0.018em] [overflow-wrap:anywhere] sm:text-4xl">
          {title}
        </h1>
        {subtitle && <p className="mt-2 text-base text-[var(--color-on-surface-variant)]">{subtitle}</p>}
        <div className="mt-10 flex flex-col gap-10">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="font-display text-xl font-bold leading-snug [overflow-wrap:anywhere]">{section.title}</h2>
              <div className="mt-3 text-base leading-[1.65] [overflow-wrap:anywhere]">{section.body}</div>
            </section>
          ))}
        </div>
        {footnote && <div className="mt-10 text-sm text-[var(--color-on-surface-variant)]">{footnote}</div>}
        <footer className="mt-12 flex justify-center">
          <PoweredByBadge className="h-8 text-[var(--color-on-surface-variant)]" label={t.poweredBy} />
        </footer>
      </div>
    </main>
  );
}
