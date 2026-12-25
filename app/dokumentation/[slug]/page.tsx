import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import { ArrowLink, Section } from "@/components/marketing/page-shell";
import { DocContent } from "@/components/marketing/doc-content";
import { marketingMetadata } from "@/components/marketing/site";
import { getPublishedArticleBySlug } from "@/lib/docs";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const article = await getPublishedArticleBySlug(slug);
  if (!article) return { title: "Artikel nicht gefunden | platzeo.de", robots: { index: false } };
  return marketingMetadata({
    title: `${article.title} | platzeo.de Dokumentation`,
    description: article.summary ?? `${article.title}: Anleitung in der Dokumentation von platzeo.de.`,
    path: `/dokumentation/${article.slug}`,
  });
}

export default async function ArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const article = await getPublishedArticleBySlug(slug);
  if (!article) notFound();

  return (
    <MarketingPageShell>
      <section className="marketing-gutter pb-12 pt-10 lg:pb-20 lg:pt-16">
        <Link
          href="/dokumentation"
          className="inline-flex min-h-11 items-center gap-2 font-medium text-[var(--color-on-surface-variant)] transition-colors hover:text-[var(--color-on-surface)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Dokumentation, {article.category.title}
        </Link>
        <h1 className="mt-3 hyphens-auto text-[clamp(1.875rem,8.4vw,2.5rem)] font-extrabold leading-[1.06] tracking-[-0.03em] text-[var(--color-on-surface)] [overflow-wrap:anywhere] [hyphenate-limit-chars:10_4_4] [-webkit-hyphenate-limit-before:4] [-webkit-hyphenate-limit-after:4] sm:text-5xl lg:mt-4 lg:text-[clamp(2.75rem,4vw,3.75rem)]">
          {article.title}
        </h1>
        {article.summary && (
          <p className="mt-5 max-w-[640px] text-lg leading-normal lg:mt-7 lg:text-xl lg:leading-[1.55]">
            {article.summary}
          </p>
        )}
      </section>

      {/* The article sits on the two wide columns; the first one names when
          it was last changed. */}
      <section className="marketing-gutter grid grid-cols-1 items-start gap-x-8 gap-y-6 pb-[72px] lg:grid-cols-3 lg:pb-32">
        <p className="text-[0.9375rem] lg:sticky lg:top-28">
          Zuletzt aktualisiert am{" "}
          {new Date(article.updatedAt).toLocaleDateString("de-DE", {
            year: "numeric",
            month: "long",
            day: "numeric",
            timeZone: "Europe/Berlin",
          })}
        </p>
        <div className="min-w-0 max-w-[720px] lg:col-span-2">
          <DocContent source={article.body} title={article.title} />
        </div>
      </section>

      <Section tinted title="Noch Fragen?">
        <div className="flex flex-col items-start gap-1">
          <ArrowLink href="/dokumentation">Alle Artikel</ArrowLink>
          <ArrowLink href="/support">Support kontaktieren</ArrowLink>
        </div>
      </Section>
    </MarketingPageShell>
  );
}
