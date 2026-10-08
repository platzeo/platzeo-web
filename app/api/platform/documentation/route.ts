import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { asc } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

/**
 * Returns the full documentation tree (all categories with their articles),
 * including drafts. Used by the platform admin editor.
 */
export async function GET() {
  const ctx = await authorize("platform.docs.read");
  if (ctx instanceof Response) return ctx;

  const [categories, articles] = await Promise.all([
    db
      .select()
      .from(docCategories)
      .orderBy(asc(docCategories.sortOrder), asc(docCategories.title)),
    db
      .select({
        id: docArticles.id,
        categoryId: docArticles.categoryId,
        slug: docArticles.slug,
        title: docArticles.title,
        summary: docArticles.summary,
        sortOrder: docArticles.sortOrder,
        published: docArticles.published,
        updatedAt: docArticles.updatedAt,
      })
      .from(docArticles)
      .orderBy(asc(docArticles.sortOrder), asc(docArticles.title)),
  ]);

  const byCategory = new Map<string, typeof articles>();
  for (const a of articles) {
    const list = byCategory.get(a.categoryId) ?? [];
    list.push(a);
    byCategory.set(a.categoryId, list);
  }

  return Response.json(
    categories.map((c) => ({
      ...c,
      articles: byCategory.get(c.id) ?? [],
    })),
  );
}
