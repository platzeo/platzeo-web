import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { docCategories } from "@/lib/db/schema";
import { asc } from "drizzle-orm";
import { requireSuperAdmin } from "@/lib/api-auth";

export async function GET() {
  const [, errorRes] = await requireSuperAdmin();
  if (errorRes) return errorRes;

  const rows = await db
    .select()
    .from(docCategories)
    .orderBy(asc(docCategories.sortOrder), asc(docCategories.title));

  return Response.json(rows);
}

export async function POST(request: NextRequest) {
  const [, errorRes] = await requireSuperAdmin();
  if (errorRes) return errorRes;

  const body = await request.json();
  const slug = String(body.slug ?? "").trim().toLowerCase();
  const title = String(body.title ?? "").trim();
  if (!slug || !title) {
    return Response.json({ error: "slug und title sind Pflicht" }, { status: 400 });
  }
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return Response.json(
      { error: "slug darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten" },
      { status: 400 },
    );
  }

  try {
    const [row] = await db
      .insert(docCategories)
      .values({
        slug,
        title,
        description: String(body.description ?? ""),
        icon: String(body.icon ?? "BookOpen"),
        sortOrder: Number.isFinite(body.sortOrder) ? Number(body.sortOrder) : 0,
        published: body.published !== false,
      })
      .returning();
    return Response.json(row, { status: 201 });
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (msg.includes("doc_categories_slug_idx")) {
      return Response.json({ error: "Slug bereits vergeben" }, { status: 409 });
    }
    return Response.json({ error: "Fehler beim Anlegen" }, { status: 500 });
  }
}
