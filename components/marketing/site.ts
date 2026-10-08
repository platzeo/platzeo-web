import type { Metadata } from "next";

/**
 * The restaurant the marketing site shows as its demo: the link "Demo
 * ansehen", the caption under the screenshots on the home page, and the
 * screenshots themselves (public/photos/booking-*.webp are taken from this
 * restaurant's booking page).
 *
 * It must exist wherever the site runs. The local seed has it
 * (lib/db/seed/world.ts; tests/unit/marketing-site.test.ts checks that).
 * Production needs a restaurant with this slug that has opening hours and
 * tables, or the link leads to the 404 page.
 */
export const DEMO_SLUG = "alte-muehle";
export const DEMO_NAME = "Alte Mühle";

export const SITE_NAME = "platzeo.de";

/**
 * Share image of the site, 1200 x 630. It lives under /photos because that
 * folder is one of the paths the proxy serves on the main site as files.
 */
export const SHARE_IMAGE = {
  url: "/photos/share.jpg",
  width: 1200,
  height: 630,
  alt: "platzeo.de: Ihr Restaurant. Jederzeit buchbar.",
};

/**
 * Title, description, canonical address and share data of one marketing
 * page. `path` is the address as a visitor types it; relative addresses are
 * resolved against `metadataBase` of the root layout.
 *
 * `index: false` is for forms and one-time links (login, password reset,
 * invitation): they answer every visitor the same and have no place in a
 * search result.
 */
export function marketingMetadata({
  title,
  description,
  path,
  index = true,
}: {
  title: string;
  description: string;
  path: string;
  index?: boolean;
}): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    ...(index ? {} : { robots: { index: false, follow: false } }),
    openGraph: {
      type: "website",
      locale: "de_DE",
      siteName: SITE_NAME,
      title,
      description,
      url: path,
      images: [SHARE_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [SHARE_IMAGE.url],
    },
  };
}
