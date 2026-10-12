import { describe, expect, it } from "vitest";
import { FOREIGN_IMAGE_MESSAGE, isOwnImagePath, ownImagePath } from "@/lib/own-image";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";

// VP-01: logo, hero image and share image took any string through the API.
// Guests' browsers then loaded `https://other.example/hero.png` on the
// booking page, the embed, the manage, verify and loyalty pages, and the
// Open Graph tags carried the address.

const OWN = [
  // what POST /api/admin/upload stores
  "/uploads/7a86fe32-6727-5036-a1a0-6c32b3f456da/logo.webp?v=mgi3k2a9",
  "/uploads/7a86fe32-6727-5036-a1a0-6c32b3f456da/hero.webp",
  "/uploads/7a86fe32-6727-5036-a1a0-6c32b3f456da/og.webp?v=1",
  // what the seed uses
  "/photos/terrace-1600.webp",
  "/photos/pexels-boris-ivas-28180462-18823970.jpg",
  "/logos/platzeo-icon-green.svg",
];

const FOREIGN = [
  "https://evil.example/hero.png",
  "http://evil.example/hero.png",
  "HTTPS://EVIL.EXAMPLE/hero.png",
  "//evil.example/hero.png",
  "/\\evil.example/hero.png",
  "\\\\evil.example\\hero.png",
  "/uploads//evil.example/hero.png",
  "/uploads/../../evil.example/hero.png",
  "/uploads/%2e%2e/secret.png",
  " /uploads/a.png",
  "/uploads/a.png ",
  "/uploads/a b.png",
  "uploads/a.png",
  "hero.png",
  "/api/admin/restaurant",
  "/uploads/",
  "/uploads",
  "javascript:alert(1)",
  "data:image/png;base64,AAAA",
  'x");}</style><script>alert(1)</script>',
  "/uploads/a.png);background:url(https://evil.example/b.png",
  "/uploads/a.png\"onerror=\"alert(1)",
  "/uploads/a.png#x",
  "/uploads/a.png?v=1&next=https://evil.example",
  `/uploads/${"a".repeat(600)}.png`,
];

describe("isOwnImagePath", () => {
  it("accepts uploads and the pictures the app ships", () => {
    for (const value of OWN) {
      expect(isOwnImagePath(value), value).toBe(true);
      expect(ownImagePath(value), value).toBe(value);
    }
  });

  it("refuses every other address", () => {
    for (const value of FOREIGN) {
      expect(isOwnImagePath(value), value).toBe(false);
      expect(ownImagePath(value), value).toBeNull();
    }
    for (const value of [null, undefined, "", 42, {}, ["/uploads/a.png"]]) {
      expect(isOwnImagePath(value), String(value)).toBe(false);
      expect(ownImagePath(value), String(value)).toBeNull();
    }
  });
});

describe("restaurant settings: logo, hero image and share image", () => {
  const FIELDS = ["logoUrl", "heroImageUrl", "ogImageUrl"] as const;

  it("stores an upload, a shipped picture or nothing", () => {
    for (const field of FIELDS) {
      for (const value of [...OWN, ""]) {
        expect(restaurantUpdateSchema.safeParse({ [field]: value }).success, `${field} ${value}`).toBe(true);
      }
    }
    // The share image can also be cleared with null.
    expect(restaurantUpdateSchema.safeParse({ ogImageUrl: null }).success).toBe(true);
  });

  it("refuses an address of another server with a German sentence at the field", () => {
    for (const field of FIELDS) {
      for (const value of FOREIGN) {
        const parsed = restaurantUpdateSchema.safeParse({ [field]: value });
        expect(parsed.success, `${field} ${value}`).toBe(false);
        if (!parsed.success) {
          expect(zodFieldErrors(parsed.error), `${field} ${value}`).toEqual({ [field]: FOREIGN_IMAGE_MESSAGE });
        }
      }
    }
    // True for an address of another server and for another restaurant's
    // upload on this one, which is no other server (S3CC-2).
    expect(FOREIGN_IMAGE_MESSAGE).toMatch(/nur Bilder, die für dieses Restaurant hochgeladen wurden/);
    expect(FOREIGN_IMAGE_MESSAGE).not.toMatch(/anderer Server/);
  });
});
