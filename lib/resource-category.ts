/**
 * A category that is switched off takes its activities off the booking
 * page: they are not listed, and the slots and book routes refuse them like
 * an activity that does not exist (a guest could still have its id).
 * Activities without a category are not affected.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";

export async function inInactiveCategory(resource: { categoryId: string | null }): Promise<boolean> {
  if (!resource.categoryId) return false;
  const [category] = await db
    .select({ isActive: resourceCategories.isActive })
    .from(resourceCategories)
    .where(eq(resourceCategories.id, resource.categoryId))
    .limit(1);
  return category ? !category.isActive : false;
}
