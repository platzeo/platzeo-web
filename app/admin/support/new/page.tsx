import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminHeader } from "@/components/admin/header";
import { NewRequest } from "@/components/admin/support/new-request";
import { getPublishedDocTree } from "@/lib/docs";
import { SUPPORT_TOPICS } from "@/lib/support/topics";

export const metadata: Metadata = { title: "Neue Anfrage" };
// Help articles can be renamed or unpublished at any time.
export const dynamic = "force-dynamic";

/** Titles of the published help articles the topics point to; empty when they cannot be read. */
async function helpArticles(): Promise<Record<string, string>> {
  const wanted = new Set(SUPPORT_TOPICS.flatMap((t) => t.articles));
  try {
    const tree = await getPublishedDocTree();
    const out: Record<string, string> = {};
    for (const a of tree.flatMap((c) => c.articles)) if (wanted.has(a.slug)) out[a.slug] = a.title;
    return out;
  } catch (err) {
    console.error("[support] help articles not read:", err);
    return {};
  }
}

export default async function NewSupportRequestPage() {
  const articles = await helpArticles();
  return (
    <>
      <AdminHeader title="Neue Anfrage" subtitle="Wir antworten hier und per E-Mail" />
      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 overflow-y-auto max-w-3xl w-full">
        <Suspense>
          <NewRequest articles={articles} />
        </Suspense>
      </main>
    </>
  );
}
