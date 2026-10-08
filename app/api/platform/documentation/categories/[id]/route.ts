import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError, isUniqueViolation, isUuid, readJson, validationError } from "@/lib/api-errors";

const SLUG_FORMAT = "Der Slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.";
const SLUG_TAKEN = "Dieser Slug ist bereits vergeben.";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("platform.docs.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const body = await readJson(request);
  if (body instanceof Response) return body;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof body.title === "string") updates.title = body.title.trim();
  if (typeof body.description === "string") updates.description = body.description;
  if (typeof body.icon === "string") updates.icon = body.icon.trim() || "BookOpen";
  if (typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) && Math.abs(body.sortOrder) <= 32_767) {
    updates.sortOrder = body.sortOrder;
  }
  if (typeof body.published === "boolean") updates.published = body.published;
  if (typeof body.slug === "string") {
    const slug = body.slug.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slug)) {
      return validationError({ slug: SLUG_FORMAT });
    }
    updates.slug = slug;
  }

  try {
    const [before] = await db.select().from(docCategories).where(eq(docCategories.id, id)).limit(1);
    const [row] = await db
      .update(docCategories)
      .set(updates)
      .where(eq(docCategories.id, id))
      .returning();
    if (!row) return notFound();
    if (before) {
      await recordEvent(ctx, {
        action: "platform.docs.category.updated",
        restaurantId: null,
        organisationId: null,
        entity: { type: "doc_category", id: row.id, label: row.title },
        changes: [
          ...diff(before, row, ["published", "title", "slug"]),
          ...touched(before, row, ["description", "icon", "sortOrder"]),
        ],
      });
    }
    return Response.json(row);
  } catch (e) {
    if (isUniqueViolation(e)) {
      return apiError("SLUG_TAKEN", { error: SLUG_TAKEN, errors: { slug: SLUG_TAKEN } });
    }
    console.error("[platform/documentation] could not save the category:", e);
    return apiError("INTERNAL_ERROR");
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("platform.docs.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound();

  // Articles go with their category (ON DELETE CASCADE). A category that
  // still has some is not deleted by one click.
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(docArticles)
    .where(eq(docArticles.categoryId, id));
  if (n > 0) return apiError("DOC_CATEGORY_HAS_ARTICLES", { articles: n });

  const [row] = await db
    .delete(docCategories)
    .where(eq(docCategories.id, id))
    .returning({ id: docCategories.id, title: docCategories.title });
  if (!row) return notFound();
  await recordEvent(ctx, {
    action: "platform.docs.category.deleted",
    restaurantId: null,
    organisationId: null,
    entity: { type: "doc_category", id: row.id, label: row.title },
  });
  return Response.json({ ok: true });
}
