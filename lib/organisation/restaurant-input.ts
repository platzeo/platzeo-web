/**
 * What a customer types when a restaurant is created: at signup and when an
 * organisation owner adds another one. One set of rules for both, so a web
 * address that signup refuses cannot be taken through the other door.
 *
 * Length limits follow the column sizes, so nothing reaches the database
 * that it would refuse.
 */
import { z } from "zod";
import {
  isReservedSlug,
  SLUG_MAX_LENGTH,
  SLUG_MIN_LENGTH,
} from "@/app/api/signup/reserved-slugs";

export const restaurantNameSchema = z
  .string()
  .trim()
  .min(1, "Restaurantname ist erforderlich")
  .max(255, "Restaurantname ist zu lang");

export const restaurantSlugSchema = z
  .string()
  .min(SLUG_MIN_LENGTH, `Mindestens ${SLUG_MIN_LENGTH} Zeichen`)
  // The slug becomes a host name; a DNS label has at most 63 characters.
  .max(SLUG_MAX_LENGTH, `Höchstens ${SLUG_MAX_LENGTH} Zeichen`)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Ungültiger Slug")
  .refine((slug) => !isReservedSlug(slug), "Diese Adresse ist reserviert");

/** The form of "add a restaurant" (POST /api/platform/my-organisation/restaurants). */
export const addRestaurantSchema = z.object({
  name: restaurantNameSchema,
  slug: restaurantSlugSchema,
  address: z.string().trim().max(500, "Die Adresse ist zu lang").optional(),
  city: z.string().trim().max(255, "Der Ort ist zu lang").optional(),
  phone: z.string().trim().max(50, "Die Telefonnummer ist zu lang").optional(),
});

export type AddRestaurantInput = z.infer<typeof addRestaurantSchema>;

/** First message per field, for a form. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    if (key && !out[key]) out[key] = issue.message;
  }
  return out;
}

/**
 * A web address from a restaurant name: "Café Größenwahn" gives
 * "cafe-groessenwahn". Only a suggestion; the form lets the owner change it.
 * No server imports, the form uses it in the browser.
 */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, "");
}
