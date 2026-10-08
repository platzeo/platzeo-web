import { and, eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { resourceCategories } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";

const MESSAGE = "Dieser Kurzname ist schon vergeben. Bitte wählen Sie einen anderen.";

/**
 * 409 for a slug another category of the restaurant already has. The answer
 * names the field and suggests the next free slug ("billard-2"), which the
 * form offers when the slug was filled in from the name.
 */
export async function slugTaken(restaurantId: string, slug: string): Promise<Response> {
  let suggestion: string | undefined;
  try {
    const base = slug.replace(/-\d+$/, "") || slug;
    const taken = new Set(
      (
        await db
          .select({ slug: resourceCategories.slug })
          .from(resourceCategories)
          .where(
            and(
              eq(resourceCategories.restaurantId, restaurantId),
              // The slug holds only a-z, 0-9 and "-", so it needs no escaping.
              like(resourceCategories.slug, `${base}%`),
            ),
          )
      ).map((r) => r.slug),
    );
    for (let n = 2; n < 200; n++) {
      const candidate = `${base.slice(0, 80 - String(n).length - 1)}-${n}`;
      if (!taken.has(candidate)) {
        suggestion = candidate;
        break;
      }
    }
  } catch {
    // The refusal is what matters; it goes out without a suggestion.
  }
  return apiError("SLUG_TAKEN", {
    error: MESSAGE,
    errors: { slug: MESSAGE },
    ...(suggestion ? { suggestion } : {}),
  });
}
