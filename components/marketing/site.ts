import type { Metadata } from "next";

/**
 * The restaurant the marketing site shows as its demo: the link "Demo
 * ansehen", the caption under the screenshots on the home page, and the
 * screenshots themselves (public/photos/booking-*.webp are taken from this
 * restaurant's booking page).
 *
 * It must exist wherever the site runs. The default is production's demo
 * restaurant, and the screenshots in public/photos are of its page. The
 * local seed has no restaurant of that name, so local and test builds set
 * NEXT_PUBLIC_DEMO_SLUG / NEXT_PUBLIC_DEMO_NAME to one the seed has
 * (LOCAL_DEMO_SLUG; .env.development.local, scripts/test-env.mjs). Never set
 * these two in .env.local: deploy builds read that file.
 */
export const LOCAL_DEMO_SLUG = "alte-muehle";
export const DEMO_SLUG = process.env.NEXT_PUBLIC_DEMO_SLUG || "bella-italia-mitte";
export const DEMO_NAME = process.env.NEXT_PUBLIC_DEMO_NAME || "Bella Italia";

export const SITE_NAME = "platzeo.de";

/** The phone number for restaurants. */
export const SUPPORT_PHONE = { text: "05121 9570705", href: "tel:+4951219570705" } as const;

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
 * Home-screen icon and web app manifest of the site: static files in
 * public/, linked from the pages that use `marketingMetadata` and from no
 * other. Next's file conventions (app/apple-icon.png, app/manifest.ts) would
 * put the links on every page, also on the restaurants' booking pages, where
 * these paths answer 404 and a manifest named platzeo would be wrong.
 */
const SITE_ICONS: Pick<Metadata, "icons" | "manifest"> = {
  icons: { apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }] },
  manifest: "/manifest.webmanifest",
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
    ...SITE_ICONS,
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
