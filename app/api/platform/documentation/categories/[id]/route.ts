import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docCategories } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireSuperAdmin } from "@/lib/api-auth";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, errorRes] = await requireSuperAdmin();
  if (errorRes) return errorRes;

  const { id } = await params;
  const body = await request.json();

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof body.title === "string") updates.title = body.title.trim();
  if (typeof body.description === "string") updates.description = body.description;
  if (typeof body.icon === "string") updates.icon = body.icon.trim() || "BookOpen";
  if (Number.isFinite(body.sortOrder)) updates.sortOrder = Number(body.sortOrder);
  if (typeof body.published === "boolean") updates.published = body.published;
  if (typeof body.slug === "string") {
    const slug = body.slug.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slug)) {
      return Response.json(
        { error: "slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten" },
        { status: 400 },
      );
    }
    updates.slug = slug;
  }

  try {
    const [row] = await db
      .update(docCategories)
      .set(updates)
      .where(eq(docCategories.id, id))
      .returning();
    if (!row) return Response.json({ error: "Nicht gefunden" }, { status: 404 });
    return Response.json(row);
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (msg.includes("doc_categories_slug_idx")) {
      return Response.json({ error: "Slug bereits vergeben" }, { status: 409 });
    }
    return Response.json({ error: "Fehler beim Speichern" }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const [, errorRes] = await requireSuperAdmin();
  if (errorRes) return errorRes;

  const { id } = await params;
  const [row] = await db
    .delete(docCategories)
    .where(eq(docCategories.id, id))
    .returning({ id: docCategories.id });
  if (!row) return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  return Response.json({ ok: true });
}
