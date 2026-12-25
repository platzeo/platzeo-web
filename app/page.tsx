import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { MarketingNav } from "@/components/marketing/nav";
import { MarketingFooter } from "@/components/marketing/footer";
import { SkipLink } from "@/components/marketing/page-shell";
import { DEMO_NAME, DEMO_SLUG, marketingMetadata } from "@/components/marketing/site";
import { contactHref } from "@/lib/contact/rules";
import { restaurantOrigin, rootOrigin } from "@/lib/restaurant-url";
import {
  FOUNDING_PARTNER_DISCOUNT,
  PLAN_LIST,
  PRIORITY_SUPPORT_PLAN,
  RESERVATION_PACK,
  SUPPORT_REPLY_PRIORITY,
  TRIAL_DAYS,
  VAT_INCLUDED,
} from "@/lib/billing/plans";
import {
  FOUNDING_PARTNER_OFFER,
  LOYALTY_PRICE,
  MAX_RESTAURANTS,
  PACK_PRICE,
  euroAmount,
  quotaText,
  restaurantsText,
} from "@/lib/billing/plan-texts";

/*
 * Layout: every section uses `marketing-gutter` (one 1200px content width)
 * and a three-column grid, so content starts on one of three vertical lines.
 * A section is either 1/3 + 2/3 or three thirds. See globals.css.
 */

export const metadata = marketingMetadata({
  title: "platzeo.de: Online-Reservierungen für Restaurants",
  description: `Die Reservierungslösung für Gastronomen: eigene Buchungsseite, Tischlogik nach Schichten und Personenzahl, WordPress-Plugin und Treueprogramm. ${TRIAL_DAYS} Tage kostenlos testen.`,
  path: "/",
});

// The address of the demo restaurant (its subdomain), as guests reach it.
const DEMO_URL = restaurantOrigin(DEMO_SLUG);

// Who runs the site, for search engines. Nothing here that the Impressum
// does not say.
const organisationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "platzeo.de",
  legalName: "Rath & Blume GbR",
  url: rootOrigin(),
  logo: `${rootOrigin()}/logos/platzeo-header.svg`,
  email: "hallo@platzeo.de",
};

/** The smallest price, which stands in the first screen. */
const FROM_PRICE = euroAmount(Math.min(...PLAN_LIST.map((plan) => plan.priceCents)));

const terraceSrcSet =
  "/photos/terrace-900.webp 900w, /photos/terrace-1600.webp 1600w, /photos/terrace-2400.webp 2400w";

/** A picture of the product: whole width, its top edge, a thin line around it. */
const screenClass =
  "w-full border border-[var(--color-surface-container-high)] object-cover object-left-top sm:object-top";

const headingClass =
  "text-[clamp(1.875rem,3.3vw,2.875rem)] font-extrabold leading-[1.08] tracking-[-0.028em] text-[var(--color-on-surface)]";

function ArrowLink({
  href,
  className = "",
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`group inline-flex min-h-12 items-center gap-2.5 whitespace-nowrap text-lg font-bold text-[var(--color-primary)] xl:text-[1.1875rem] ${className}`}
    >
      {children}
      <ArrowRight className="w-5 h-5 flex-shrink-0 transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

/* ─── Hero ─────────────────────────────────────────────────────── */
function Hero() {
  return (
    <section className="relative flex min-h-[600px] flex-col justify-end bg-[var(--color-primary-hover)] pt-16 text-white lg:min-h-[680px] lg:pt-20">
      {/* eslint-disable-next-line @next/next/no-img-element -- sized WebP files with their own srcSet */}
      <img
        src="/photos/terrace-1600.webp"
        srcSet={terraceSrcSet}
        sizes="100vw"
        alt=""
        fetchPriority="high"
        className="absolute inset-0 h-full w-full object-cover object-[42%_60%] lg:object-[50%_58%]"
      />
      {/* White text keeps 4.5:1 on the lightest part of the photo. */}
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" />

      <div className="marketing-gutter relative pb-10 pt-24 lg:pb-[72px] lg:pt-[120px]">
        <h1 className="max-w-[900px] text-[clamp(2rem,10vw,2.5rem)] font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-5xl lg:text-[clamp(3.5rem,5vw,4.5rem)]">
          Online-Reservierung für Ihr Restaurant
        </h1>

        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-7 lg:mt-9 lg:grid-cols-3 lg:items-end">
          <p className="max-w-[560px] text-lg font-medium leading-normal lg:col-span-2 lg:text-xl">
            Eigene Buchungsseite, Raumplan und Gästeliste. Ab {FROM_PRICE}&nbsp;€ im
            Monat, keine Provision.
          </p>
          <div className="flex flex-col gap-1 lg:items-start">
            <Link
              href="/signup"
              className="flex min-h-14 items-center justify-center rounded-md bg-white px-6 text-lg font-bold text-[var(--color-primary)] transition-colors hover:bg-white/90"
            >
              {TRIAL_DAYS} Tage kostenlos testen
            </Link>
            <a
              href={DEMO_URL}
              className="flex min-h-12 items-center self-center text-lg font-medium underline underline-offset-[6px] transition-opacity hover:opacity-75 lg:self-auto"
            >
              Demo ansehen
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Founding partners ────────────────────────────────────────── */
// The offer for new restaurants is the founding-partner discount (owner's
// decision W-020 / M-019). The wording lives in lib/billing/plan-texts.ts.
function FoundingPartners() {
  return (
    <section className="marketing-gutter grid grid-cols-1 items-start gap-x-8 gap-y-3.5 pb-[72px] pt-16 lg:grid-cols-3 lg:pb-[120px] lg:pt-[104px]">
      <h2 className={headingClass}>Gründungspartner zahlen {FOUNDING_PARTNER_DISCOUNT} weniger</h2>
      <div className="flex flex-col items-start gap-3 lg:col-span-2 lg:gap-5">
        <p className="max-w-[640px] lg:text-xl lg:leading-[1.55]">
          platzeo.de ist neu, und wir suchen Restaurants, die es als Erste
          einsetzen und mitgestalten, was als Nächstes gebaut wird.{" "}
          {FOUNDING_PARTNER_OFFER}
        </p>
        <ArrowLink href={contactHref("gruendungspartner")}>Gründungspartner werden</ArrowLink>
      </div>
    </section>
  );
}

/* ─── Booking page ─────────────────────────────────────────────── */
function BookingPage() {
  const demoHost = new URL(DEMO_URL).host;

  return (
    <section className="marketing-gutter grid grid-cols-1 items-center gap-x-8 gap-y-8 pb-[72px] lg:grid-cols-3 lg:pb-32">
      <div className="flex flex-col gap-3.5 lg:gap-[18px]">
        <h2 className={headingClass}>
          Eine Buchungsseite, die nach Ihrem Restaurant aussieht
        </h2>
        <p>
          Unter eigener Adresse, mit Ihrem Logo, Ihren Farben, Bildern und
          Texten.
        </p>
      </div>

      <div className="lg:col-span-2">
        {/* Real screenshots of the demo restaurant, not a mockup */}
        <picture className="bleed-right block">
          <source
            media="(min-width: 640px)"
            srcSet="/photos/booking-desktop.webp"
          />
          <img
            src="/photos/booking-mobile.webp"
            alt={`Buchungsseite des Demo-Restaurants ${DEMO_NAME} mit Personenwahl und Kalender`}
            loading="lazy"
            className={`${screenClass} rounded-l-[10px] border-r-0 max-sm:h-[560px] lg:h-[560px]`}
          />
        </picture>
        <p className="mt-4 text-[0.9375rem]">
          Die Seite unseres Demo-Restaurants unter{" "}
          <a
            href={DEMO_URL}
            className="inline-flex min-h-11 items-center underline underline-offset-4 transition-opacity hover:opacity-75"
          >
            {demoHost}
          </a>
          .
        </p>
      </div>
    </section>
  );
}

/* ─── Admin ────────────────────────────────────────────────────── */
function Admin() {
  return (
    <section className="marketing-gutter grid grid-cols-1 items-center gap-x-8 gap-y-8 pb-[72px] lg:grid-cols-3 lg:pb-32">
      <div className="flex flex-col gap-3.5 lg:order-last lg:gap-[18px]">
        <h2 className={headingClass}>Der Abend auf einen Blick</h2>
        <p>
          Wer kommt, wer sitzt schon, welcher Tisch ist frei. Telefon-Reservierungen
          und Gäste ohne Reservierung tragen Sie an derselben Stelle ein.
        </p>
      </div>
      <picture className="bleed-left block lg:col-span-2">
        <source media="(min-width: 640px)" srcSet="/photos/admin-desktop.webp" />
        <img
          src="/photos/admin-mobile.webp"
          alt="Verwaltung von platzeo.de mit den Reservierungen des Tages und dem Status der Tische"
          loading="lazy"
          className={`${screenClass} rounded-r-[10px] border-l-0 max-sm:h-[560px] lg:h-[560px]`}
        />
      </picture>
    </section>
  );
}

/* ─── Features ─────────────────────────────────────────────────── */
const features = [
  {
    title: "Intelligente Reservierungslogik",
    description:
      "Schichten, Zeitslots, Kapazitäten und Turnover-Zeiten nach Personenanzahl, in einer übersichtlichen Oberfläche konfigurierbar.",
  },
  {
    title: "Tischmanagement und Grundriss",
    description:
      "Tische nach Bereichen organisieren, kombinieren und im Grundriss-Editor positionieren. Den Belegungsstatus sehen Sie in Echtzeit.",
  },
  {
    title: "Treueprogramm mit Wallet-Pässen",
    description:
      "Stempelkarten oder Punktesystem pro Restaurant, mit digitalen Pässen für Apple Wallet und Google Wallet.",
  },
  {
    title: "Veranstaltungen und Aktivitäten",
    description:
      "Veranstaltungen mit Anmeldung und buchbare Aktivitäten, direkt auf Ihrer Buchungsseite.",
  },
  {
    title: "Embed und WordPress-Plugin",
    description:
      "iFrame, JavaScript-Widget oder Buchungs-Button für jede Website. Dazu das offizielle WordPress-Plugin mit Gutenberg-Blöcken.",
  },
  {
    title: "Rollen und Organisationen",
    description:
      `Vom Einzelrestaurant bis zu ${MAX_RESTAURANTS} Standorten: Nutzer mit unterschiedlichen Rollen einladen und über mehrere Standorte hinweg verwalten.`,
  },
];

function Features() {
  return (
    <section className="marketing-gutter grid grid-cols-1 items-start gap-x-8 gap-y-9 pb-[72px] lg:grid-cols-3 lg:pb-32">
      <div className="flex flex-col gap-3.5 lg:sticky lg:top-8 lg:gap-[18px]">
        <h2 className={headingClass}>Was alles dabei ist</h2>
      </div>

      <div className="grid grid-cols-1 gap-x-8 gap-y-9 sm:grid-cols-2 lg:col-span-2 lg:gap-y-[52px]">
        {features.map(({ title, description }) => (
          <div key={title} className="flex flex-col gap-1.5 lg:gap-2">
            <h3 className="text-xl font-bold leading-tight tracking-[-0.01em] text-[var(--color-primary)] lg:text-[1.375rem]">
              {title}
            </h3>
            <p>{description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ─── How it works ──────────────────────────────────────────────── */
const steps = [
  {
    title: "Restaurant einrichten",
    description:
      "Profil anlegen, Öffnungszeiten und Tische konfigurieren. In weniger als 10 Minuten einsatzbereit.",
  },
  {
    title: "Buchungsseite teilen",
    description:
      "Ihre Buchungsseite ist unter Ihrer Subdomain sofort erreichbar. Widget auf Ihrer Website einbetten oder das WordPress-Plugin nutzen.",
  },
  {
    title: "Reservierungen verwalten",
    description:
      "Alle Buchungen aus allen Kanälen in einem Dashboard. Tische zuweisen, Status pflegen, Gäste kennenlernen.",
  },
];

function HowItWorks() {
  return (
    <section className="marketing-gutter flex flex-col gap-9 pb-[72px] lg:gap-12 lg:pb-32">
      <h2 className={headingClass}>In drei Schritten online</h2>
      <div className="grid grid-cols-1 gap-x-8 gap-y-7 lg:grid-cols-3">
        {steps.map(({ title, description }) => (
          <div key={title} className="flex flex-col gap-1.5">
            <h3 className="text-xl font-bold leading-tight tracking-[-0.01em] text-[var(--color-primary)] lg:text-[1.375rem]">
              {title}
            </h3>
            <p>{description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ─── Integrations ──────────────────────────────────────────────── */
const integrations = [
  {
    name: "Eigene Subdomain",
    description: "Eine eigene Adresse für jedes Restaurant unter platzeo.de",
  },
  {
    name: "WordPress-Plugin",
    description: "Gutenberg-Blöcke und Shortcodes, per Login verbunden",
  },
  {
    name: "JavaScript-Widget",
    description: "Per Script-Tag auf jeder Website einbettbar",
  },
  {
    name: "iFrame-Embed",
    description: "Universell einsetzbar und vollständig konfigurierbar",
  },
  {
    name: "Apple Wallet",
    description: "Signierte Treuekarten direkt aufs iPhone",
  },
  {
    name: "Google Wallet",
    description: "Treuekarten per Save-Link für Android-Geräte",
  },
  {
    name: "REST-API",
    description: "Restaurantdaten und freie Zeiten für eigene Integrationen",
  },
  {
    name: "Webhooks",
    description: "Echtzeit-Events bei Buchung, Änderung und Stornierung",
  },
  {
    name: "Staff-App für Android",
    description: "Reservierungen, Tische und Treuekarten auf Handy und Tablet",
  },
];

function Integrations() {
  return (
    <section className="marketing-gutter grid grid-cols-1 items-end gap-x-8 gap-y-6 pb-[72px] lg:grid-cols-3 lg:gap-y-14 lg:pb-32">
      <h2 className={`${headingClass} lg:col-span-2`}>Anbindungen</h2>
      <ArrowLink
        href="/integrationen"
        className="order-last justify-self-start lg:order-none"
      >
        Alle Integrationen ansehen
      </ArrowLink>

      {/* Phones show the names only; descriptions appear from `sm` up */}
      <div className="grid grid-cols-2 gap-x-5 gap-y-3.5 sm:gap-x-8 sm:gap-y-10 lg:col-span-3 lg:grid-cols-3">
        {integrations.map(({ name, description }) => (
          <div key={name} className="flex flex-col gap-1">
            <h3 className="font-bold leading-snug tracking-[-0.01em] text-[var(--color-on-surface)] sm:text-xl">
              {name}
            </h3>
            <p className="hidden sm:block">{description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ─── Pricing ───────────────────────────────────────────────────── */
// Names, prices, quotas and limits come from lib/billing/plans.ts.
const plans = PLAN_LIST.map((plan) => ({
  name: plan.name,
  price: euroAmount(plan.priceCents),
  restaurants: restaurantsText(plan),
  reservations: quotaText(plan),
  // Prioritised support: an answer within one working day (BU-020).
  support:
    plan.id === PRIORITY_SUPPORT_PLAN
      ? `priorisierter Support, Antwort ${SUPPORT_REPLY_PRIORITY}`
      : null,
}));

function Pricing() {
  return (
    <section className="marketing-gutter flex flex-col gap-10 bg-[var(--color-surface-container-low)] pb-[72px] pt-16 lg:gap-16 lg:py-28">
      <div className="flex flex-col gap-3 lg:gap-3.5">
        <h2 className={headingClass}>Preise</h2>
        <p className="lg:text-lg">
          Alle Funktionen in jedem Tarif, keine Provision, monatlich kündbar.
        </p>
        <ArrowLink href="/tarif-finder" className="self-start">
          Welcher Tarif passt zu mir?
        </ArrowLink>
      </div>

      <div className="grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-3">
        {plans.map(({ name, price, restaurants, reservations, support }) => (
          <div key={name} className="flex flex-col gap-1 lg:gap-1.5">
            <h3 className="text-[1.1875rem] font-bold text-[var(--color-primary)] lg:text-xl">
              {name}
            </h3>
            <p className="text-[4rem] font-extrabold leading-none tracking-[-0.045em] text-[var(--color-on-surface)] lg:text-[5.25rem]">
              {price}&nbsp;€
            </p>
            <p className="mt-1.5">
              pro Monat, {VAT_INCLUDED}
              <br />
              {restaurants}
              <br />
              {reservations}
              {support && (
                <>
                  <br />
                  {support}
                </>
              )}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 lg:grid-cols-3">
        <div className="flex flex-col gap-3 lg:col-span-2">
          <p className="max-w-[640px]">
            Immer dabei: eigene Buchungsseite mit visuellem Editor,
            E-Mail-Bestätigungen, WordPress-Plugin, Grundriss-Editor, Webhooks
            und REST-API.
          </p>
          <p className="max-w-[640px]">
            Dazu buchbar: das Treueprogramm für {LOYALTY_PRICE} im Monat und
            zusätzliche Reservierungen für {PACK_PRICE} pro{" "}
            {RESERVATION_PACK.size}, einmalig und ohne Ablauf. Alle Preise{" "}
            {VAT_INCLUDED}
          </p>
        </div>
        <div className="flex flex-col gap-3 lg:items-start">
          <Link
            href="/signup"
            className="flex min-h-14 items-center justify-center rounded-md bg-[var(--color-primary)] px-6 text-lg font-bold text-white transition-colors hover:bg-[var(--color-primary-hover)]"
          >
            {TRIAL_DAYS} Tage kostenlos testen
          </Link>
          <p className="text-center text-[0.9375rem] lg:text-left">
            Die Testphase hat kein Reservierungslimit.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ─── Page ──────────────────────────────────────────────────────── */
export default function HomePage() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-[var(--color-surface-container-lowest)] font-display text-[1.0625rem] leading-[1.6] text-[var(--color-on-surface-variant)]">
      <script
        type="application/ld+json"
        // Static data from this file, serialised by JSON.stringify.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organisationJsonLd) }}
      />
      <SkipLink />
      {/* The nav lies over the hero photo but stands before <main>, so the
          skip link lands on the hero with its heading and main button. */}
      <MarketingNav overlay />
      <main id="inhalt" tabIndex={-1} className="outline-none">
        <Hero />
        <FoundingPartners />
        <BookingPage />
        <Admin />
        <Features />
        <HowItWorks />
        <Integrations />
        <Pricing />
      </main>
      <MarketingFooter />
    </div>
  );
}
