import Link from "next/link";
import {
  ArrowLink,
  Item,
  MarketingPageShell,
  PageHeader,
  Section,
  textLinkClass,
} from "@/components/marketing/page-shell";
import { SUPPORT_PHONE, marketingMetadata } from "@/components/marketing/site";
import { CONTACT_TOPICS, contactTopic } from "@/lib/contact/rules";
import { ContactForm } from "./contact-form";
import { getPublishedDocTree } from "@/lib/docs";
import {
  PLANS,
  PRIORITY_SUPPORT_PLAN,
  SUPPORT_REPLY_PRIORITY,
  SUPPORT_REPLY_STANDARD,
} from "@/lib/billing/plans";

const priorityPlan = PLANS[PRIORITY_SUPPORT_PLAN].name;

export const metadata = marketingMetadata({
  title: "Support: Hilfe und Kontakt | platzeo.de",
  description:
    "So erreichen Sie den Support von platzeo.de: per E-Mail, per Telefon, über die Dokumentation und über die Statusseite.",
  path: "/support",
});

// The topics link to help articles, which platform admins can rename or
// unpublish, so the page looks up what is published on every request.
export const dynamic = "force-dynamic";

const channels = [
  {
    title: "E-Mail",
    // Reply times per plan: owner's decision BU-020.
    description: `Antwort ${SUPPORT_REPLY_STANDARD}, im ${priorityPlan}-Tarif ${SUPPORT_REPLY_PRIORITY}.`,
    href: "mailto:support@platzeo.de",
    cta: "support@platzeo.de",
  },
  {
    title: "Telefon",
    // Missed calls become callback tickets (fonial journal -> Zammad).
    description: "Wenn gerade niemand abnimmt, rufen wir Sie zurück.",
    href: SUPPORT_PHONE.href,
    cta: SUPPORT_PHONE.text,
  },
  {
    title: "Dokumentation",
    description: "Die häufigsten Fragen finden Sie in unserer Hilfe.",
    href: "/dokumentation",
    cta: "Zur Dokumentation",
  },
  {
    title: "Status",
    description: "Zeigt, ob Website, Buchungsseiten, API und Mailversand gerade laufen, mit Antwortzeiten und den Störungen der letzten Wochen.",
    href: "https://status.platzeo.de/",
    cta: "Zum Systemstatus",
  },
];

// Each topic leads to the help article that answers it (`article`, a slug of
// lib/db/seed-docs.ts) or straight to the page that solves it (`href`).
const topics: { title: string; article?: string; href?: string }[] = [
  { title: "Mein Restaurant ist nicht erreichbar", article: "buchungsseite-aktivieren" },
  { title: "Wie ändere ich meinen Tarif?", article: "billing" },
  { title: "Wie binde ich die Buchung in meine Website ein?", article: "js-widget" },
  { title: "WordPress-Plugin zeigt leere Seite", article: "wordpress-plugin" },
  { title: "Ich kann mich nicht einloggen", href: "/forgot-password" },
  { title: "Wie exportiere ich meine Daten?", article: "dsgvo-export-loeschung" },
];

/** Slugs of the published help articles; empty when they cannot be read. */
async function publishedArticles(): Promise<Set<string>> {
  try {
    const tree = await getPublishedDocTree();
    return new Set(tree.flatMap((category) => category.articles.map((a) => a.slug)));
  } catch (err) {
    console.error("[support] could not load the help articles:", err);
    return new Set();
  }
}

export default async function SupportPage({ searchParams }: { searchParams: Promise<{ thema?: string | string[] }> }) {
  const topic = contactTopic((await searchParams).thema);
  const published = await publishedArticles();
  // A topic whose article is not published falls back to the help index.
  const topicHref = (t: (typeof topics)[number]) =>
    t.href ?? (t.article && published.has(t.article) ? `/dokumentation/${t.article}` : "/dokumentation");

  return (
    <MarketingPageShell>
      <PageHeader
        title="Support"
      />

      <section className="marketing-gutter grid grid-cols-1 gap-x-8 gap-y-10 pb-[72px] sm:grid-cols-2 lg:grid-cols-3 lg:pb-32">
        {channels.map(({ title, description, href, cta }) => (
          <Item key={title} title={title} as="h2">
            <p>{description}</p>
            <ArrowLink href={href} className="break-all">
              {cta}
            </ArrowLink>
          </Item>
        ))}
      </section>

      <Section
        id="kontakt"
        title={topic === "frage" ? "Schreiben Sie uns" : CONTACT_TOPICS[topic]}
        className="scroll-mt-24"
      >
        <ContactForm topic={topic} />
      </Section>

      <Section tinted title="Häufige Themen">
        <ul className="flex flex-col">
          {topics.map((t) => (
            <li key={t.title}>
              <Link
                href={topicHref(t)}
                className="flex min-h-12 items-center py-1.5 text-lg font-bold text-[var(--color-on-surface)] underline decoration-[var(--color-outline-variant)] underline-offset-[6px] transition-colors hover:text-[var(--color-primary)] hover:decoration-[var(--color-primary)]"
              >
                {t.title}
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={`Priorisierter Support im ${priorityPlan}-Tarif`} className="pt-16 lg:pt-28">
        <p className="max-w-[640px] lg:text-lg">
          Anfragen von Kunden im {priorityPlan}-Tarif beantworten wir
          {" "}{SUPPORT_REPLY_PRIORITY}, in den anderen Tarifen{" "}
          {SUPPORT_REPLY_STANDARD}. Schreiben Sie uns von der E-Mail-Adresse
          Ihres Kontos an{" "}
          <a href="mailto:support@platzeo.de" className={textLinkClass}>
            support@platzeo.de
          </a>
          .
        </p>
      </Section>
    </MarketingPageShell>
  );
}
