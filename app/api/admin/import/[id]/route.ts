import { type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { dataImports } from "@/lib/db/schema";
import { describeImport, findImport, resumeImports } from "@/lib/import/job";
import { authorize, notFound } from "@/lib/permissions/authorize";

type Params = { params: Promise<{ id: string }> };

/** GET /api/admin/import/[id]: how far it is. */
export async function GET(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const row = await findImport(ctx.restaurantId, (await params).id);
  if (!row) return notFound("Import nicht gefunden");
  // Somebody is waiting for it: do not leave a dead job to the cron.
  if (row.status === "running" || row.status === "undoing") await resumeImports();
  return Response.json(describeImport(row));
}

/** DELETE /api/admin/import/[id]: throws the uploaded file away. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const ctx = await authorize("guests.manage");
  if (ctx instanceof Response) return ctx;
  const row = await findImport(ctx.restaurantId, (await params).id);
  if (!row) return notFound("Import nicht gefunden");
  await db.delete(dataImports).where(and(eq(dataImports.id, row.id), eq(dataImports.status, "uploaded")));
  return Response.json({ ok: true });
}
