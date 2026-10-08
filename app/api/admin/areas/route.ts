import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { areas } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { authorize } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";
import { recordEvent } from "@/lib/events";

const areaCreateSchema = z.object({
  name: z
    .string("Name ist erforderlich")
    .trim()
    .min(1, "Name ist erforderlich")
    .max(100, "Name darf höchstens 100 Zeichen lang sein"),
  sortOrder: z.number().int().min(-32768).max(32767).optional(),
  isActive: z.boolean().optional(),
  isOnlineBookable: z.boolean().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Farbe muss ein Hex-Wert wie #14422b sein")
    .nullable()
    .optional(),
});

export async function GET() {
  const ctx = await authorize("tables.read");
  if (ctx instanceof Response) return ctx;

  const result = await db
    .select()
    .from(areas)
    .where(eq(areas.restaurantId, ctx.restaurantId))
    .orderBy(areas.sortOrder);

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("tables.manage");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);

  const parsed = areaCreateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Ungültige Daten", errors: zodFieldErrors(parsed.error) },
      { status: 400 }
    );
  }
  const data = parsed.data;

  const [area] = await db
    .insert(areas)
    .values({
      restaurantId: ctx.restaurantId,
      name: data.name,
      sortOrder: data.sortOrder ?? 0,
      isActive: data.isActive ?? true,
      isOnlineBookable: data.isOnlineBookable ?? true,
      color: data.color ?? null,
    })
    .returning();

  await recordEvent(ctx, {
    action: "area.created",
    entity: { type: "area", id: area.id, label: area.name },
  });

  return Response.json(area, { status: 201 });
}
