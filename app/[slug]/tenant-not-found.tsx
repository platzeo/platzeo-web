// The 404 page of a restaurant's own address (<slug>.platzeo.de/anything).
//
// The app has one not-found page (app/not-found.tsx). On a restaurant's
// subdomain it used to be platzeo's: German also for an English restaurant,
// with a button to platzeo.de, where a guest has nothing to do. Here the
// page is the restaurant's: its language, its name, and the way back to its
// booking page. The same goes for the embed, where the page shows inside a
// frame on the restaurant's website.

import { headers } from "next/headers";
import { primaryButtonClass } from "@/components/marketing/page-shell";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { rootOrigin } from "@/lib/restaurant-url";
import { isReservedSlug } from "@/app/api/signup/reserved-slugs";
import { DocumentLang } from "./document-lang";

export interface NotFoundTenant {
  slug: string;
  name: string;
  lang: "de" | "en";
}

/** Hosts of the main site next to the configured one (see proxy.ts). */
const ROOT_DOMAINS = ["platzeo.de", "platzeo.rbm.systems", "localhost"];

/** The restaurant label of a host name, or null for a host of the main site. */
export function tenantSlugOfHost(host: string | null | undefined, configuredRoot?: string): string | null {
  const name = (host ?? "").trim().toLowerCase().replace(/:\d+$/, "");
  if (!name) return null;
  const roots = [...ROOT_DOMAINS, ...(configuredRoot ? [configuredRoot.toLowerCase().replace(/:\d+$/, "")] : [])];
  for (const root of roots) {
    if (!name.endsWith(`.${root}`)) continue;
    const label = name.slice(0, -root.length - 1);
    // One label, and not the main site's own "www".
    if (!label || label.includes(".") || label === "www") return null;
    return /^[a-z0-9-]+$/.test(label) ? label : null;
  }
  return null;
}

/** The restaurant whose address the failed request went to, if any. */
export async function notFoundTenant(): Promise<NotFoundTenant | null> {
  try {
    const host = (await headers()).get("host");
    const slug = tenantSlugOfHost(host, new URL(rootOrigin()).host);
    // A reserved name is never a restaurant's address, even if a row has it
    // (proxy.ts answers 404 for those hosts before any page is looked up).
    if (!slug || isReservedSlug(slug)) return null;
    const r = await getPublicRestaurant(slug);
    if (!r) return null;
    return { slug, name: r.name || slug, lang: r.bookingLanguage === "en" ? "en" : "de" };
  } catch {
    // Never let the error page fail: the plain one is always possible.
    return null;
  }
}

const TEXT = {
  de: {
    title: "Seite nicht gefunden",
    heading: "Diese Seite gibt es nicht",
    body: (name: string) =>
      `Unter dieser Adresse hat ${name} keine Seite. Vielleicht ist der Link veraltet, oder in der Adresse ist ein Tippfehler.`,
    back: "Zur Reservierungsseite",
  },
  en: {
    title: "Page not found",
    heading: "This page does not exist",
    body: (name: string) =>
      `${name} has no page at this address. The link may be out of date, or the address may contain a typo.`,
    back: "To the booking page",
  },
} as const;

export function tenantNotFoundTitle(tenant: NotFoundTenant): string {
  return `${TEXT[tenant.lang].title} – ${tenant.name}`;
}

export function TenantNotFound({ tenant }: { tenant: NotFoundTenant }) {
  const t = TEXT[tenant.lang];
  // A plain link with a full page load, relative so that it stays on the
  // restaurant's own address ("/" there is its booking page).
  const bookingPage = "/";
  return (
    <main
      lang={tenant.lang}
      className="marketing-gutter flex min-h-screen flex-col justify-center bg-[var(--color-surface-container-lowest)] py-16 font-display text-[1.0625rem] leading-[1.6] text-[var(--color-on-surface-variant)]"
    >
      {/* The root layout says lang="de"; an English restaurant corrects it. */}
      {tenant.lang !== "de" && <DocumentLang lang={tenant.lang} />}
      <p className="mb-6 text-lg font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{tenant.name}</p>
      <h1 className="text-[clamp(2rem,9.6vw,2.75rem)] font-extrabold leading-[1.04] tracking-[-0.032em] text-[var(--color-on-surface)] sm:text-5xl lg:text-[clamp(3.25rem,4.9vw,4.5rem)] lg:leading-none">
        {t.heading}
      </h1>
      <p className="mt-5 max-w-[640px] text-lg leading-normal lg:mt-8 lg:text-xl lg:leading-[1.55]">
        {t.body(tenant.name)}
      </p>
      <div className="mt-8 flex flex-col items-start gap-3">
        <a href={bookingPage} className={primaryButtonClass}>
          {t.back}
        </a>
      </div>
    </main>
  );
}
