import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { MarketingNav } from "@/components/marketing/nav";
import { MarketingFooter } from "@/components/marketing/footer";
import { SkipLink } from "@/components/marketing/page-shell";
import { DEMO_NAME, DEMO_SLUG, marketingMetadata } from "@/components/marketing/site";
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
  FOUNDING_PARTNER_EMAIL,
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

const terraceSrcSet =
  "/photos/terrace-900.webp 900w, /photos/terrace-1600.webp 1600w, /photos/terrace-2400.webp 2400w";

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
    <section className="relative flex min-h-[680px] flex-col justify-end bg-[var(--color-primary-hover)] pt-16 text-white lg:min-h-[780px] lg:pt-20">
      {/* eslint-disable-next-line @next/next/no-img-element -- sized WebP files with their own srcSet */}
      <img
        src="/photos/terrace-1600.webp"
        srcSet={terraceSrcSet}
        sizes="100vw"
        alt=""
        fetchPriority="high"
        className="absolute inset-0 h-full w-full object-cover object-[42%_60%] lg:object-[50%_58%]"
      />
      {/* Scrim so the nav and headline stay readable on the photo */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(8,22,15,0.62) 0%, rgba(8,22,15,0.12) 32%, rgba(8,22,15,0.84) 82%, rgba(8,22,15,0.9) 100%)",
        }}
      />

      <div className="marketing-gutter relative pb-10 pt-24 lg:pb-[72px] lg:pt-[120px]">
        <h1 className="text-[clamp(2rem,10.4vw,2.5rem)] font-extrabold leading-[1.02] tracking-[-0.035em] sm:text-6xl lg:text-[clamp(4rem,6.2vw,5.75rem)] lg:leading-none">
          Ihr Restaurant.
          <br />
          Jederzeit buchbar.
        </h1>

        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-7 lg:mt-9 lg:grid-cols-3 lg:items-end">
          <p className="max-w-[560px] text-lg font-medium leading-normal lg:col-span-2 lg:text-xl">
            Die Reservierungslösung für Gastronomen: eigene Buchungsseite,
            Tischlogik nach Schichten und Personenzahl, WordPress-Plugin.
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
      <h2 className={headingClass}>Gründungspartner zahlen {FOUNDING_PARTNER_DISCOUNT} weniger.</h2>
      <div className="flex flex-col items-start gap-3 lg:col-span-2 lg:gap-5">
        <p className="max-w-[640px] lg:text-xl lg:leading-[1.55]">
          platzeo.de ist neu, und wir suchen Restaurants, die es als Erste
          einsetzen und mitgestalten, was als Nächstes gebaut wird.{" "}
          {FOUNDING_PARTNER_OFFER}
        </p>
        <ArrowLink href={`mailto:${FOUNDING_PARTNER_EMAIL}?subject=Gr%C3%BCndungspartner`}>
          Als Gründungspartner bewerben
        </ArrowLink>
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
          Eine Buchungsseite, die nach Ihrem Restaurant aussieht.
        </h2>
        <p>
          Jedes Restaurant erhält eine eigene Subdomain. Logo, Farben,
          Titelbild und Texte passen Sie im visuellen Editor per Klick an,
          ganz ohne Code.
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
            className="h-[500px] w-full rounded-l-[10px] object-cover object-left-top sm:object-top lg:h-[620px]"
            style={{ boxShadow: "0px 32px 80px rgba(25,28,30,0.14)" }}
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
        <h2 className={headingClass}>Eine Plattform. Alle Werkzeuge.</h2>
        <p>
          Kein Flickenteppich aus verschiedenen Tools. platzeo.de deckt den
          gesamten Weg ab, von der Buchung bis zum Tisch.
        </p>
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
    <section className="marketing-gutter grid grid-cols-1 items-center gap-x-8 gap-y-10 pb-[72px] lg:grid-cols-3 lg:pb-32">
      <div className="bleed-left">
        {/* eslint-disable-next-line @next/next/no-img-element -- sized WebP files with their own srcSet */}
        <img
          src="/photos/terrace-900.webp"
          srcSet={terraceSrcSet}
          sizes="(min-width: 1024px) 34vw, 100vw"
          alt=""
          loading="lazy"
          className="h-[300px] w-full rounded-r-[10px] object-cover object-[30%_72%] lg:h-[620px]"
        />
      </div>

      <div className="flex flex-col gap-7 lg:col-span-2 lg:gap-10">
        <h2 className={headingClass}>In drei Schritten live</h2>
        {steps.map(({ title, description }) => (
          <div key={title} className="flex flex-col gap-1.5">
            <h3 className="text-[1.375rem] font-bold leading-tight tracking-[-0.015em] text-[var(--color-primary)] lg:text-[1.625rem]">
              {title}
            </h3>
            <p className="max-w-[640px]">{description}</p>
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
      <h2 className={`${headingClass} lg:col-span-2`}>Überall erreichbar.</h2>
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
        <h2 className={headingClass}>Alle Funktionen in jedem Tarif.</h2>
        <p className="lg:text-lg">
          Sie wählen nur, wie viele Reservierungen Sie pro Monat benötigen.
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

/* ─── Closing ───────────────────────────────────────────────────── */
function Closing() {
  return (
    <section className="marketing-gutter grid grid-cols-1 gap-x-8 bg-[var(--color-primary)] text-white lg:grid-cols-3">
      <div className="order-last flex flex-col gap-4 pb-16 pt-14 lg:order-none lg:items-start lg:gap-5 lg:py-[120px]">
        <h2 className="text-[2.5rem] font-extrabold leading-[1.02] tracking-[-0.035em] lg:text-[clamp(2.75rem,4.5vw,3.875rem)] lg:leading-none">
          Bereit,
          <br />
          loszulegen?
        </h2>
        <p className="text-lg leading-normal text-white/85 lg:text-xl">
          Richten Sie Ihr Restaurant in weniger als 10 Minuten ein. Keine
          Kreditkarte erforderlich.
        </p>
        <Link
          href="/signup"
          className="mt-3 flex min-h-14 items-center justify-center rounded-md bg-white px-6 text-lg font-bold text-[var(--color-primary)] transition-colors hover:bg-white/90 lg:mt-4"
        >
          {TRIAL_DAYS} Tage kostenlos testen
        </Link>
      </div>

      <div className="bleed-right relative min-h-[280px] max-lg:bleed-left lg:col-span-2 lg:min-h-[440px]">
        {/* eslint-disable-next-line @next/next/no-img-element -- sized WebP files with their own srcSet */}
        <img
          src="/photos/terrace-1600.webp"
          srcSet={terraceSrcSet}
          sizes="(min-width: 1024px) 67vw, 100vw"
          alt=""
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover object-[80%_42%]"
        />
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
        <Features />
        <HowItWorks />
        <Integrations />
        <Pricing />
        <Closing />
      </main>
      <MarketingFooter />
    </div>
  );
}
