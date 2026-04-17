import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";
import { DocIcon } from "@/components/marketing/doc-icon";
import { getPublishedDocTree } from "@/lib/docs";

export const metadata = {
  title: "Dokumentation - platzeo.de",
  description:
    "Einrichtung, Integration und Best Practices für platzeo.de. Alles, was Sie zum Start brauchen.",
};

// The content is editable by platform admins at /platform/documentation,
// so we render fresh on every request.
export const dynamic = "force-dynamic";

export default async function DokumentationPage() {
  const tree = await getPublishedDocTree();

  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Dokumentation"
        title="Hilfe & Anleitungen"
        subtitle="Alles, was Sie brauchen, um platzeo.de optimal zu nutzen. Von der Einrichtung bis zur API-Integration."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="max-w-6xl mx-auto px-6">
          {tree.length === 0 ? (
            <p className="text-center text-sm text-[var(--color-on-surface-variant)]">
              Die Dokumentation wird gerade vorbereitet.
            </p>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {tree.map((cat) => (
                <div
                  key={cat.id}
                  className="bg-[var(--color-surface-container-low)] rounded-md p-6 space-y-4"
                >
                  <DocIcon
                    name={cat.icon}
                    className="w-5 h-5 text-[var(--color-primary)]"
                  />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-1">
                      {cat.title}
                    </h2>
                    {cat.description && (
                      <p className="text-sm text-[var(--color-on-surface-variant)]">
                        {cat.description}
                      </p>
                    )}
                  </div>
                  {cat.articles.length > 0 && (
                    <ul className="space-y-2 pt-2 border-t border-[var(--color-outline-variant)]/20">
                      {cat.articles.map((a) => (
                        <li key={a.id}>
                          <Link
                            href={`/dokumentation/${a.slug}`}
                            className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors inline-flex items-center gap-1.5 group"
                          >
                            <span>{a.title}</span>
                            <ArrowRight className="w-3 h-3 opacity-0 -ml-2 group-hover:opacity-60 group-hover:ml-0 transition-all" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-16">
        <div className="max-w-3xl mx-auto px-6 text-center space-y-4">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
            Ihre Frage nicht dabei?
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            Unser Support-Team antwortet in der Regel innerhalb weniger Stunden.
          </p>
          <Link
            href="/support"
            className="inline-flex items-center gap-2 gradient-primary text-white font-medium px-6 h-11 rounded-md hover:opacity-90 transition-opacity"
          >
            Support kontaktieren
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </MarketingPageShell>
  );
}
