/**
 * MF-09: the staff app's Google Play listing. The test server runs without
 * STAFF_APP_PLAY_URL, so neither the admin's Staff App page nor the help
 * article shows a link and the article keeps its old text. With the
 * setting (in the test process, against the test database) the article
 * links to the listing.
 */
import { beforeAll, describe, expect, it } from "vitest";
// Points the app's code in this process at the test database (and closes its pool afterwards).
import "../helpers/billing";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { createBookableRestaurant, createUser } from "../helpers/fixtures";
import { request } from "../helpers/http";

const { getPublishedArticleBySlug } = await import("@/lib/docs");

const LISTING = "https://play.google.com/store/apps/details?id=com.platzeo.staff";
const LINK_TEXT = "Staff-App bei Google Play";
const OLD_TEXT = "Die Datei erhalten Sie über den";
const BODY = [
  "# Staff-App installieren",
  "",
  "## Installation",
  "",
  "[[mit-google-play]]",
  "Die App installieren Sie aus Google Play: [Staff-App bei Google Play]({{google-play-url}}).",
  "[[ohne-google-play]]",
  "Die App wird als Installationsdatei (APK) auf dem Gerät installiert. Die Datei erhalten Sie über den [Support](/support).",
  "[[/google-play]]",
].join("\n");

beforeAll(async () => {
  await resetDb();
  const [category] = await db
    .insert(schema.docCategories)
    .values({ slug: "staff-app", title: "Staff-App", published: true })
    .returning();
  await db.insert(schema.docArticles).values({
    categoryId: category.id,
    slug: "staff-app-installieren",
    title: "Staff-App installieren",
    body: BODY,
    published: true,
  });
});

describe("without a listing (the test server has no STAFF_APP_PLAY_URL)", () => {
  it("the help article keeps its old text and shows no marker", async () => {
    const res = await request("/dokumentation/staff-app-installieren");
    expect(res.status).toBe(200);
    expect(res.body).toContain(OLD_TEXT);
    expect(res.body).not.toContain(LINK_TEXT);
    expect(res.body).not.toContain("google-play]]");
  });

  it("the admin's Staff App page shows no link", async () => {
    const { restaurant } = await createBookableRestaurant();
    const owner = await createUser({ role: "restaurant_owner", restaurantId: restaurant.id });
    const res = await request("/admin/staff-app", { jar: await login(owner.email, owner.password) });
    expect(res.status).toBe(200);
    expect(res.body).toContain("Ein Gerät arbeitet immer mit der Rolle");
    expect(res.body).not.toContain(LINK_TEXT);
    expect(res.body).not.toContain("play.google.com");
  });
});

describe("with a listing", () => {
  it("the help article links to it instead of the old text", async () => {
    const before = process.env.STAFF_APP_PLAY_URL;
    process.env.STAFF_APP_PLAY_URL = LISTING;
    try {
      const article = await getPublishedArticleBySlug("staff-app-installieren");
      expect(article?.body).toContain(`[${LINK_TEXT}](${LISTING})`);
      expect(article?.body).not.toContain(OLD_TEXT);
    } finally {
      if (before === undefined) delete process.env.STAFF_APP_PLAY_URL;
      else process.env.STAFF_APP_PLAY_URL = before;
    }
  });
});
