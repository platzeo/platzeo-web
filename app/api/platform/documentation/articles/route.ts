import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { asc, eq } from "drizzle-orm";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUniqueViolation, isUuid, readJson, validationError } from "@/lib/api-errors";

const SLUG_FORMAT = "Der Slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.";
const SLUG_TAKEN = "Dieser Slug ist bereits vergeben.";
const CATEGORY_UNKNOWN = "Diese Kategorie gibt es nicht.";

async function categoryExists(id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: docCategories.id })
    .from(docCategories)
    .where(eq(docCategories.id, id))
    .limit(1);
  return !!row;
}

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

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const categoryId = String(body.categoryId ?? "");
  const slug = String(body.slug ?? "").trim().toLowerCase();
  const title = String(body.title ?? "").trim();
  if (!categoryId || !slug || !title) {
    return validationError({
      ...(categoryId ? {} : { categoryId: "Bitte wählen Sie eine Kategorie." }),
      ...(slug ? {} : { slug: "Bitte geben Sie einen Slug an." }),
      ...(title ? {} : { title: "Bitte geben Sie einen Titel an." }),
    });
  }
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return validationError({ slug: SLUG_FORMAT });
  }
  if (!isUuid(categoryId) || !(await categoryExists(categoryId))) {
    return validationError({ categoryId: CATEGORY_UNKNOWN });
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
        sortOrder: typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) && Math.abs(body.sortOrder) <= 32_767 ? body.sortOrder : 0,
        published: body.published !== false,
        updatedBy: ctx.user.id,
      })
      .returning();
    await recordEvent(ctx, {
      action: "platform.docs.article.created",
      restaurantId: null,
      organisationId: null,
      entity: { type: "doc_article", id: row.id, label: row.title },
      changes: [...change("published", null, row.published), ...change("slug", null, row.slug)],
    });
    return Response.json(row, { status: 201 });
  } catch (e) {
    if (isUniqueViolation(e)) {
      return apiError("SLUG_TAKEN", { error: SLUG_TAKEN, errors: { slug: SLUG_TAKEN } });
    }
    console.error("[platform/documentation] could not create the article:", e);
    return apiError("INTERNAL_ERROR");
  }
}
