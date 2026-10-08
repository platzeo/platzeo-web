/**
 * The pure parts of organisation ownership and "add a restaurant": where a
 * person starts after login, and the rules for a restaurant's name and web
 * address, which signup and the add form share.
 */
import { describe, expect, it } from "vitest";
import { GUEST_RETENTION_MONTHS } from "@/lib/guests/retention-period";
import { hasSingleRestaurant, isPlatformStaff, landingPath, mayAddRestaurant } from "@/lib/organisation/landing";
import { addRestaurantSchema, fieldErrors, restaurantSlugSchema, slugFromName } from "@/lib/organisation/restaurant-input";
import { accountPermissions } from "@/lib/permissions/access";
import type { Permission } from "@/lib/permissions/catalogue";

const one = [{ id: "r1" }];
const two = [{ id: "r1" }, { id: "r2" }];

function overview(role: string, restaurants: Array<{ id: string }>, orgId: string | null = "org") {
  return {
    accountPermissions: [...accountPermissions({ role, orgId })] as Permission[],
    restaurants: restaurants as never,
  };
}

describe("where a person starts", () => {
  it("in the restaurant, unless they hold something above it", () => {
    for (const role of ["restaurant_owner", "manager", "host", "accountant", "service", "viewer"]) {
      expect(landingPath(overview(role, one), false), role).toBe("/admin/dashboard");
    }
  });

  it("in the restaurant for the owner of an organisation's one restaurant", () => {
    expect(landingPath(overview("org_owner", one), true)).toBe("/admin/dashboard");
  });

  it("on the overview for owners of several restaurants, of none, and for owners without a membership", () => {
    expect(landingPath(overview("org_owner", two), false)).toBe("/platform/overview");
    expect(landingPath(overview("org_owner", []), false)).toBe("/platform/overview");
    expect(landingPath(overview("org_owner", one), false)).toBe("/platform/overview");
  });

  it("on the overview for platform staff", () => {
    expect(landingPath(overview("platform_admin", [], null), false)).toBe("/platform/overview");
    expect(landingPath(overview("platform_support", [], null), false)).toBe("/platform/overview");
  });

  it("knows who has one restaurant and who may add one", () => {
    expect(hasSingleRestaurant(overview("org_owner", one))).toBe(true);
    expect(hasSingleRestaurant(overview("org_owner", two))).toBe(false);
    expect(hasSingleRestaurant(overview("restaurant_owner", one))).toBe(false);
    expect(hasSingleRestaurant(overview("platform_admin", one, null))).toBe(false);
    // An organisation owner without an organisation holds nothing.
    expect(hasSingleRestaurant(overview("org_owner", one, null))).toBe(false);

    expect(mayAddRestaurant(overview("org_owner", one))).toBe(true);
    expect(mayAddRestaurant(overview("org_owner", one, null))).toBe(false);
    for (const role of ["restaurant_owner", "manager", "platform_admin", "platform_support"]) {
      expect(mayAddRestaurant(overview(role, one, role.startsWith("platform") ? null : "org")), role).toBe(false);
    }
    expect(isPlatformStaff(overview("platform_support", [], null))).toBe(true);
    expect(isPlatformStaff(overview("org_owner", one))).toBe(false);
  });
});

describe("a restaurant's web address", () => {
  it("is suggested from the name", () => {
    expect(slugFromName("Café Größenwahn")).toBe("cafe-groessenwahn");
    expect(slugFromName("  Zum Löwen & Bären!  ")).toBe("zum-loewen-baeren");
    expect(slugFromName("Crêperie Élysée")).toBe("creperie-elysee");
    expect(slugFromName("!!!")).toBe("");
    expect(slugFromName("a".repeat(80))).toHaveLength(63);
    expect(slugFromName(`${"a".repeat(62)} b`)).toBe("a".repeat(62));
  });

  it("every suggestion that is long enough passes the rules", () => {
    for (const name of ["Café Größenwahn", "Zum Löwen", "Trattoria Da Enzo 2", "a".repeat(80)]) {
      expect(restaurantSlugSchema.safeParse(slugFromName(name)).success, name).toBe(true);
    }
  });

  it("follows the rules of signup", () => {
    for (const bad of ["ab", "Mit Leerzeichen", "GROSS", "-vorn", "hinten-", "doppel--strich", "admin", "www", "api", "a".repeat(64)]) {
      expect(restaurantSlugSchema.safeParse(bad).success, bad).toBe(false);
    }
    for (const good of ["abc", "zum-loewen", "haus-2", "a".repeat(63)]) {
      expect(restaurantSlugSchema.safeParse(good).success, good).toBe(true);
    }
  });

  it("names the field that is wrong", () => {
    const parsed = addRestaurantSchema.safeParse({ name: " ", slug: "x", phone: "1".repeat(51) });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldErrors(parsed.error)).toEqual({
        name: "Restaurantname ist erforderlich",
        slug: "Mindestens 3 Zeichen",
        phone: "Die Telefonnummer ist zu lang",
      });
    }
    expect(addRestaurantSchema.parse({ name: " Zweites Haus ", slug: "zweites-haus" })).toEqual({
      name: "Zweites Haus",
      slug: "zweites-haus",
    });
  });
});

describe("guest data retention", () => {
  it("is 36 months", () => {
    expect(GUEST_RETENTION_MONTHS).toBe(36);
  });
});
