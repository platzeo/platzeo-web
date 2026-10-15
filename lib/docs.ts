import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { staffAppPlayUrl, withPlayListing } from "@/lib/staff-app-store";

export type PublicDocCategory = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon: string | null;
  articles: {
    id: string;
    slug: string;
    title: string;
    summary: string | null;
  }[];
};

export type PublicDocArticle = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  body: string;
  updatedAt: Date;
  category: {
    id: string;
    slug: string;
    title: string;
    icon: string | null;
  };
};

export async function getPublishedDocTree(): Promise<PublicDocCategory[]> {
  const [categories, articles] = await Promise.all([
    db
      .select({
        id: docCategories.id,
        slug: docCategories.slug,
        title: docCategories.title,
        description: docCategories.description,
        icon: docCategories.icon,
        sortOrder: docCategories.sortOrder,
      })
      .from(docCategories)
      .where(eq(docCategories.published, true))
      .orderBy(asc(docCategories.sortOrder), asc(docCategories.title)),
    db
      .select({
        id: docArticles.id,
        categoryId: docArticles.categoryId,
        slug: docArticles.slug,
        title: docArticles.title,
        summary: docArticles.summary,
        sortOrder: docArticles.sortOrder,
      })
      .from(docArticles)
      .where(eq(docArticles.published, true))
      .orderBy(asc(docArticles.sortOrder), asc(docArticles.title)),
  ]);

  const byCategory = new Map<string, typeof articles>();
  for (const a of articles) {
    const list = byCategory.get(a.categoryId) ?? [];
    list.push(a);
    byCategory.set(a.categoryId, list);
  }

  return categories.map((c) => ({
    id: c.id,
    slug: c.slug,
    title: c.title,
    description: c.description,
    icon: c.icon,
    articles: (byCategory.get(c.id) ?? []).map((a) => ({
      id: a.id,
      slug: a.slug,
      title: a.title,
      summary: a.summary,
    })),
  }));
}

export async function getPublishedArticleBySlug(
  slug: string,
): Promise<PublicDocArticle | null> {
  const [row] = await db
    .select({
      id: docArticles.id,
      slug: docArticles.slug,
      title: docArticles.title,
      summary: docArticles.summary,
      body: docArticles.body,
      updatedAt: docArticles.updatedAt,
      categoryId: docCategories.id,
      categorySlug: docCategories.slug,
      categoryTitle: docCategories.title,
      categoryIcon: docCategories.icon,
      categoryPublished: docCategories.published,
    })
    .from(docArticles)
    .innerJoin(docCategories, eq(docArticles.categoryId, docCategories.id))
    .where(and(eq(docArticles.slug, slug), eq(docArticles.published, true)))
    .limit(1);

  if (!row || !row.categoryPublished) return null;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    // The staff app's Google Play listing, while there is one (MF-09).
    body: withPlayListing(row.body, staffAppPlayUrl()),
    updatedAt: row.updatedAt,
    category: {
      id: row.categoryId,
      slug: row.categorySlug,
      title: row.categoryTitle,
      icon: row.categoryIcon,
    },
  };
}
