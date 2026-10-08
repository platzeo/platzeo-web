import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docCategories } from "@/lib/db/schema";
import { asc } from "drizzle-orm";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, isUniqueViolation, readJson, validationError } from "@/lib/api-errors";

const SLUG_FORMAT = "Der Slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.";
const SLUG_TAKEN = "Dieser Slug ist bereits vergeben.";

export async function GET() {
  const ctx = await authorize("platform.docs.read");
  if (ctx instanceof Response) return ctx;

  const rows = await db
    .select()
    .from(docCategories)
    .orderBy(asc(docCategories.sortOrder), asc(docCategories.title));

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("platform.docs.manage");
  if (ctx instanceof Response) return ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const slug = String(body.slug ?? "").trim().toLowerCase();
  const title = String(body.title ?? "").trim();
  if (!slug || !title) {
    return validationError({
      ...(slug ? {} : { slug: "Bitte geben Sie einen Slug an." }),
      ...(title ? {} : { title: "Bitte geben Sie einen Titel an." }),
    });
  }
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return validationError({ slug: SLUG_FORMAT });
  }

  try {
    const [row] = await db
      .insert(docCategories)
      .values({
        slug,
        title,
        description: String(body.description ?? ""),
        icon: String(body.icon ?? "BookOpen"),
        sortOrder: typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) && Math.abs(body.sortOrder) <= 32_767 ? body.sortOrder : 0,
        published: body.published !== false,
      })
      .returning();
    await recordEvent(ctx, {
      action: "platform.docs.category.created",
      restaurantId: null,
      organisationId: null,
      entity: { type: "doc_category", id: row.id, label: row.title },
      changes: [...change("published", null, row.published), ...change("slug", null, row.slug)],
    });
    return Response.json(row, { status: 201 });
  } catch (e) {
    if (isUniqueViolation(e)) {
      return apiError("SLUG_TAKEN", { error: SLUG_TAKEN, errors: { slug: SLUG_TAKEN } });
    }
    console.error("[platform/documentation] could not create the category:", e);
    return apiError("INTERNAL_ERROR");
  }
}
