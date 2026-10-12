import Link from "next/link";
import {
  ArrowLink,
  Item,
  MarketingPageShell,
  PageHeader,
  Section,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { getPublishedDocTree } from "@/lib/docs";
import {
  PLANS,
  PRIORITY_SUPPORT_PLAN,
  SUPPORT_REPLY_PRIORITY,
  SUPPORT_REPLY_STANDARD,
} from "@/lib/billing/plans";

export const metadata = marketingMetadata({
  title: "Dokumentation: Hilfe und Anleitungen | platzeo.de",
  description:
    "Anleitungen zu platzeo.de: Restaurant einrichten, Reservierungen verwalten, Buchungsseite gestalten, Treueprogramm, Einbettung, API und Abrechnung.",
  path: "/dokumentation",
});

// The content is editable by platform admins at /platform/documentation,
// so we render fresh on every request.
export const dynamic = "force-dynamic";

export default async function DokumentationPage() {
  const tree = await getPublishedDocTree();

  return (
    <MarketingPageShell>
      <PageHeader
        title="Hilfe und Anleitungen"
        subtitle="Alles, was Sie brauchen, um platzeo.de zu nutzen: von der Einrichtung bis zur Anbindung über die API."
      />

      {tree.length === 0 ? (
        <section className="marketing-gutter pb-[72px] lg:pb-32">
          <p className="max-w-[640px] lg:text-lg">
            Die Dokumentation wird gerade vorbereitet.
          </p>
        </section>
      ) : (
        <section className="marketing-gutter grid grid-cols-1 gap-x-8 gap-y-12 pb-[72px] sm:grid-cols-2 lg:grid-cols-3 lg:gap-y-16 lg:pb-32">
          {tree.map((cat) => (
            <Item key={cat.id} title={cat.title} as="h2">
              {cat.description && <p>{cat.description}</p>}
              {cat.articles.length > 0 && (
                <ul className="mt-1.5 flex flex-col">
                  {cat.articles.map((a) => (
                    <li key={a.id}>
                      <Link
                        href={`/dokumentation/${a.slug}`}
                        className="flex min-h-11 items-center py-1 font-medium text-[var(--color-on-surface)] underline decoration-[var(--color-outline-variant)] underline-offset-4 transition-colors hover:text-[var(--color-primary)] hover:decoration-[var(--color-primary)]"
                      >
                        {a.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Item>
          ))}
        </section>
      )}

      <Section tinted title="Ihre Frage ist nicht dabei?">
        <div className="flex flex-col items-start gap-3">
          <p className="max-w-[640px] lg:text-lg">
            Schreiben Sie unserem Support. Er antwortet{" "}
            {SUPPORT_REPLY_STANDARD}, im {PLANS[PRIORITY_SUPPORT_PLAN].name}-Tarif{" "}
            {SUPPORT_REPLY_PRIORITY}.
          </p>
          <ArrowLink href="/support">Support kontaktieren</ArrowLink>
        </div>
      </Section>
    </MarketingPageShell>
  );
}
