import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docArticles, docCategories } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { apiError, isUniqueViolation, isUuid, readJson, validationError } from "@/lib/api-errors";

const SLUG_FORMAT = "Der Slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.";
const SLUG_TAKEN = "Dieser Slug ist bereits vergeben.";
const CATEGORY_UNKNOWN = "Diese Kategorie gibt es nicht.";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("platform.docs.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound();
  const [row] = await db
    .select()
    .from(docArticles)
    .where(eq(docArticles.id, id))
    .limit(1);
  if (!row) return notFound();
  return Response.json(row);
}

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

  const updates: Record<string, unknown> = {
    updatedAt: new Date(),
    updatedBy: ctx.user.id,
  };
  if (typeof body.categoryId === "string" && body.categoryId) {
    const [category] = isUuid(body.categoryId)
      ? await db
          .select({ id: docCategories.id })
          .from(docCategories)
          .where(eq(docCategories.id, body.categoryId))
          .limit(1)
      : [];
    if (!category) return validationError({ categoryId: CATEGORY_UNKNOWN });
    updates.categoryId = body.categoryId;
  }
  if (typeof body.title === "string") updates.title = body.title.trim();
  if (typeof body.summary === "string") updates.summary = body.summary;
  if (typeof body.body === "string") updates.body = body.body;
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
    const [before] = await db.select().from(docArticles).where(eq(docArticles.id, id)).limit(1);
    const [row] = await db
      .update(docArticles)
      .set(updates)
      .where(eq(docArticles.id, id))
      .returning();
    if (!row) return notFound();
    if (before) {
      await recordEvent(ctx, {
        action: "platform.docs.article.updated",
        restaurantId: null,
        organisationId: null,
        entity: { type: "doc_article", id: row.id, label: row.title },
        changes: [
          // Whether it is on the public site, and under which address.
          ...diff(before, row, ["published", "title", "slug"]),
          // Long texts: that they changed, not their content.
          ...touched(before, row, ["summary", "body", "categoryId", "sortOrder"]),
        ],
      });
    }
    return Response.json(row);
  } catch (e) {
    if (isUniqueViolation(e)) {
      return apiError("SLUG_TAKEN", { error: SLUG_TAKEN, errors: { slug: SLUG_TAKEN } });
    }
    console.error("[platform/documentation] could not save the article:", e);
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
  const [row] = await db
    .delete(docArticles)
    .where(eq(docArticles.id, id))
    .returning({ id: docArticles.id, title: docArticles.title, published: docArticles.published });
  if (!row) return notFound();
  await recordEvent(ctx, {
    action: "platform.docs.article.deleted",
    restaurantId: null,
    organisationId: null,
    entity: { type: "doc_article", id: row.id, label: row.title },
    changes: change("published", row.published, null),
  });
  return Response.json({ ok: true });
}
