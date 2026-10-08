import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

export async function GET() {
  const ctx = await authorize("platform.docs.read");
  if (ctx instanceof Response) return ctx;

  const rows = await db
    .select({
      id: docArticles.id,
      categoryId: docArticles.categoryId,
      categorySlug: docCategories.slug,
      categoryTitle: docCategories.title,
      slug: docArticles.slug,
      title: docArticles.title,
      summary: docArticles.summary,
      body: docArticles.body,
      sortOrder: docArticles.sortOrder,
      published: docArticles.published,
      updatedAt: docArticles.updatedAt,
    })
    .from(docArticles)
    .leftJoin(docCategories, eq(docArticles.categoryId, docCategories.id))
    .orderBy(asc(docCategories.sortOrder), asc(docArticles.sortOrder), asc(docArticles.title));

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("platform.docs.manage");
  if (ctx instanceof Response) return ctx;

  const body = await request.json();
  const categoryId = String(body.categoryId ?? "");
  const slug = String(body.slug ?? "").trim().toLowerCase();
  const title = String(body.title ?? "").trim();
  if (!categoryId || !slug || !title) {
    return Response.json(
      { error: "categoryId, slug und title sind Pflicht" },
      { status: 400 },
    );
  }
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return Response.json(
      { error: "slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten" },
      { status: 400 },
    );
  }

  try {
    const [row] = await db
      .insert(docArticles)
      .values({
        categoryId,
        slug,
        title,
        summary: String(body.summary ?? ""),
        body: String(body.body ?? ""),
        sortOrder: Number.isFinite(body.sortOrder) ? Number(body.sortOrder) : 0,
        published: body.published !== false,
        updatedBy: ctx.user.id,
      })
      .returning();
    return Response.json(row, { status: 201 });
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (msg.includes("doc_articles_slug_idx")) {
      return Response.json({ error: "Slug bereits vergeben" }, { status: 409 });
    }
    return Response.json({ error: "Fehler beim Anlegen" }, { status: 500 });
  }
}
