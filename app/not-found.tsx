import { primaryButtonClass, textLinkClass } from "@/components/marketing/page-shell";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { rootOrigin } from "@/lib/restaurant-url";
import { TenantNotFound, notFoundTenant, tenantNotFoundTitle } from "./[slug]/tenant-not-found";

export async function generateMetadata() {
  const tenant = await notFoundTenant();
  return {
    title: tenant ? tenantNotFoundTitle(tenant) : "Seite nicht gefunden | platzeo.de",
    robots: { index: false, follow: false },
  };
}

/*
 * Also shown on a restaurant's subdomain (unknown or reserved host name), so
 * it carries no site navigation and every link names the main site in full:
 * a relative link would stay on the subdomain.
 *
 * On the address of a restaurant that exists, the page is that restaurant's
 * (its language, the way back to its booking page): a guest who mistyped
 * has nothing to do on platzeo.de.
 */
export default async function NotFound() {
  const tenant = await notFoundTenant();
  if (tenant) return <TenantNotFound tenant={tenant} />;

  const home = rootOrigin();

  return (
    <main className="marketing-gutter flex min-h-screen flex-col justify-center bg-[var(--color-surface-container-lowest)] py-16 font-display text-[1.0625rem] leading-[1.6] text-[var(--color-on-surface-variant)]">
      <a href={`${home}/`} aria-label="platzeo Startseite" className="mb-10 flex min-h-11 items-center self-start">
        <PlatzeoLogo className="h-9 w-auto" />
      </a>
      <h1 className="text-[clamp(2rem,9.6vw,2.75rem)] font-extrabold leading-[1.04] tracking-[-0.032em] text-[var(--color-on-surface)] sm:text-5xl lg:text-[clamp(3.25rem,4.9vw,4.5rem)] lg:leading-none">
        Diese Seite gibt es nicht
      </h1>
      <p className="mt-5 max-w-[640px] text-lg leading-normal lg:mt-8 lg:text-xl lg:leading-[1.55]">
        Die Adresse existiert nicht, oder das Restaurant ist auf platzeo.de
        nicht verfügbar. Vielleicht ist ein Tippfehler in der Adresse.
      </p>
      <div className="mt-8 flex flex-col items-start gap-3">
        <a href={`${home}/`} className={primaryButtonClass}>
          Zur Startseite
        </a>
        <p>
          Sie suchen Hilfe?{" "}
          <a href={`${home}/support`} className={`${textLinkClass} inline-flex min-h-11 items-center`}>
            Zum Support
          </a>
        </p>
      </div>
    </main>
  );
}
