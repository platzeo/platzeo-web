import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { MarketingPageShell } from "@/components/marketing/page-shell";
import { DocContent } from "@/components/marketing/doc-content";
import { DocIcon } from "@/components/marketing/doc-icon";
import { getPublishedArticleBySlug } from "@/lib/docs";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const article = await getPublishedArticleBySlug(slug);
  if (!article) return { title: "Artikel nicht gefunden - platzeo.de" };
  return {
    title: `${article.title} - platzeo.de Dokumentation`,
    description: article.summary ?? undefined,
  };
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
      <section className="bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <div className="max-w-3xl mx-auto px-6 pt-16 pb-10 space-y-4">
          <Link
            href="/dokumentation"
            className="inline-flex items-center gap-1.5 text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Zurück zur Dokumentation
          </Link>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
            <DocIcon name={article.category.icon} className="w-4 h-4" />
            {article.category.title}
          </div>
          <h1 className="font-display text-3xl md:text-4xl font-bold text-[var(--color-on-surface)] leading-[1.15]">
            {article.title}
          </h1>
          {article.summary && (
            <p className="text-lg text-[var(--color-on-surface-variant)] leading-relaxed">
              {article.summary}
            </p>
          )}
          <p className="text-xs text-[var(--color-on-surface-variant)] pt-2">
            Zuletzt aktualisiert:{" "}
            {new Date(article.updatedAt).toLocaleDateString("de-DE", {
              year: "numeric",
              month: "long",
              day: "numeric",
            })}
          </p>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-lowest)] py-12">
        <div className="max-w-3xl mx-auto px-6">
          <DocContent source={article.body} />
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-12">
        <div className="max-w-3xl mx-auto px-6 flex flex-wrap items-center justify-between gap-4">
          <Link
            href="/dokumentation"
            className="inline-flex items-center gap-1.5 text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Alle Artikel
          </Link>
          <Link
            href="/support"
            className="inline-flex items-center gap-2 gradient-primary text-white font-medium px-5 h-10 rounded-md hover:opacity-90 transition-opacity text-sm"
          >
            Support kontaktieren
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
