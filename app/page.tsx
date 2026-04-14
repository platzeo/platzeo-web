import Link from "next/link";
import {
  CalendarDays,
  Armchair,
  Globe,
  Code2,
  LayoutTemplate,
  ArrowRight,
  Check,
  Puzzle,
  ShieldCheck,
  Zap,
  Users,
  ChevronRight,
} from "lucide-react";
import { PricingButton } from "@/components/pricing-button";

/* ─── Nav ─────────────────────────────────────────────────────── */
function Nav() {
  return (
    <header className="sticky top-0 z-50 bg-[var(--color-surface-container-lowest)]/90 backdrop-blur-md border-b border-[var(--color-surface-container)]">
      <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
        <div className="flex items-center">
          <img
            src="/logos/platzeo-header.svg"
            alt="platzeo"
            className="h-10 w-auto"
          />
        </div>

        <nav className="hidden md:flex items-center gap-6">
          {["Features", "Integrationen", "Preise", "Blog"].map((item) => (
            <a
              key={item}
              href="#"
              className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
            >
              {item}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <Link
            href="/admin"
            className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors hidden sm:block"
          >
            Anmelden
          </Link>
          <Link
            href="/signup"
            className="gradient-primary text-white text-sm font-medium px-4 h-9 rounded-md flex items-center gap-1.5 hover:opacity-90 transition-opacity"
          >
            Kostenlos starten
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </header>
  );
}

/* ─── Hero ─────────────────────────────────────────────────────── */
function Hero() {
  return (
    <section className="relative overflow-hidden bg-[var(--color-surface-container-lowest)] pt-20 pb-28">
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[500px] opacity-[0.06] rounded-full pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse, var(--color-primary), transparent 70%)",
        }}
      />

      <div className="relative max-w-6xl mx-auto px-6 text-center space-y-8">
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
          Reservierungsplattform für Restaurants
        </p>

        <h1 className="font-display text-5xl md:text-6xl lg:text-7xl font-bold text-[var(--color-on-surface)] leading-[1.05] max-w-4xl mx-auto">
          Ihr Restaurant.
          <br />
          <span className="text-[var(--color-primary)]">
            Jederzeit buchbar.
          </span>
        </h1>

        <p className="text-lg text-[var(--color-on-surface-variant)] max-w-xl mx-auto leading-relaxed">
          Die vollständige Reservierungslösung für Gastronomen - mit eigener
          Buchungsseite, intelligenter Tischlogik, WordPress&nbsp;Plugin
          und mehr.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <Link
            href="/signup"
            className="gradient-primary text-white font-medium px-7 h-12 rounded-md flex items-center gap-2 hover:opacity-90 transition-opacity text-base"
          >
            14 Tage kostenlos testen
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/bella-italia-mitte"
            className="bg-[var(--color-surface-container)] text-[var(--color-on-surface)] font-medium px-7 h-12 rounded-md flex items-center gap-2 hover:bg-[var(--color-surface-container-high)] transition-colors text-base"
          >
            Demo ansehen
          </Link>
        </div>

        <p className="text-xs text-[var(--color-outline)]">
          Keine Kreditkarte erforderlich · Einrichtung in unter 10 Minuten
        </p>

        {/* Dashboard mockup - no fake browser chrome */}
        <div className="mt-12 max-w-4xl mx-auto">
          <div
            className="bg-[var(--color-surface)] overflow-hidden rounded-xl"
            style={{ boxShadow: "0px 32px 80px rgba(25,28,30,0.10)" }}
          >
            <div className="flex h-56 md:h-72">
              <div className="w-12 md:w-44 bg-[var(--color-inverse-surface)] flex-shrink-0 p-3 space-y-1">
                {[
                  "Dashboard",
                  "Reservierungen",
                  "Tische",
                  "Gäste",
                  "Einstellungen",
                ].map((item, i) => (
                  <div
                    key={item}
                    className={`h-7 rounded-sm ${i === 1 ? "bg-white/10" : ""} hidden md:flex items-center px-3`}
                  >
                    <span className="text-[10px] text-white/50">{item}</span>
                  </div>
                ))}
                <div className="md:hidden flex flex-col gap-1 pt-2">
                  {[...Array(5)].map((_, i) => (
                    <div
                      key={i}
                      className="h-6 w-6 rounded-sm bg-white/10 mx-auto"
                    />
                  ))}
                </div>
              </div>

              <div className="flex-1 bg-[var(--color-surface)] p-4 md:p-6 space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: "Reservierungen", value: "24" },
                    { label: "Gäste heute", value: "78" },
                    { label: "Freie Tische", value: "6" },
                  ].map(({ label, value }) => (
                    <div
                      key={label}
                      className="bg-[var(--color-surface-container-low)] p-3 rounded-sm"
                    >
                      <p className="text-[9px] uppercase tracking-wide text-[var(--color-on-surface-variant)] font-bold hidden md:block">
                        {label}
                      </p>
                      <p className="font-display text-xl md:text-2xl font-bold text-[var(--color-on-surface)]">
                        {value}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="bg-[var(--color-surface-container-low)] rounded-sm overflow-hidden">
                  {[
                    {
                      time: "18:00",
                      name: "Schmidt, T.",
                      size: 4,
                      dot: "bg-[var(--color-status-confirmed)]",
                    },
                    {
                      time: "18:30",
                      name: "Müller, S.",
                      size: 2,
                      dot: "bg-[var(--color-status-seated)]",
                    },
                    {
                      time: "19:00",
                      name: "Garcia, M.",
                      size: 6,
                      dot: "bg-[var(--color-status-pending)]",
                    },
                  ].map(({ time, name, size, dot }) => (
                    <div
                      key={time}
                      className="flex items-center gap-3 px-4 py-2.5 border-b border-[var(--color-outline-variant)]/10 last:border-0"
                    >
                      <span className="text-[10px] font-display font-bold text-[var(--color-on-surface)] w-10 flex-shrink-0">
                        {time}
                      </span>
                      <span className="text-[10px] text-[var(--color-on-surface)] flex-1 hidden md:block">
                        {name}
                      </span>
                      <span className="text-[10px] text-[var(--color-on-surface-variant)]">
                        {size}P
                      </span>
                      <span
                        className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${dot}`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Social Proof ─────────────────────────────────────────────── */
function SocialProof() {
  return (
    <section className="bg-[var(--color-surface-container-low)] py-10">
      <div className="max-w-6xl mx-auto px-6">
        <p className="text-center text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-outline)] mb-8">
          Vertraut von Restaurants in ganz Deutschland
        </p>
        <div className="flex flex-wrap items-center justify-center gap-8 md:gap-16">
          {[
            "Bella Italia",
            "Sushi Zen",
            "La Brasserie",
            "Zum Goldenen Löwen",
            "Tapas & Co",
            "The Rooftop",
          ].map((name) => (
            <span
              key={name}
              className="font-display text-sm font-semibold text-[var(--color-surface-container-highest)] uppercase tracking-[0.06em]"
            >
              {name}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ─── Features ─────────────────────────────────────────────────── */
const features = [
  {
    icon: CalendarDays,
    title: "Intelligente Reservierungslogik",
    description:
      "Schichten, Zeitslots, Kapazitäten und Turnover-Zeiten nach Personenanzahl - alles in einer übersichtlichen Oberfläche konfigurierbar.",
  },
  {
    icon: Armchair,
    title: "Tischmanagement & Grundriss",
    description:
      "Tische nach Bereichen organisieren, kombinieren und im interaktiven Grundriss-Editor positionieren. Echtzeit-Belegungsstatus auf einen Blick.",
  },
  {
    icon: LayoutTemplate,
    title: "Eigene Buchungsseite",
    description:
      "Jedes Restaurant erhält eine eigene Subdomain oder Custom Domain - vollständig mit Logo, Farbe und Texten anpassbar.",
  },
  {
    icon: Globe,
    title: "Reserve with Google",
    description:
      "Demnächst verfügbar - Gäste buchen direkt aus Google Maps und Search. Echtzeit-Verfügbarkeit und bidirektionale Synchronisation.",
  },
  {
    icon: Code2,
    title: "Embed & WordPress Plugin",
    description:
      "iFrame, JavaScript Widget oder Buchungs-Button - lässt sich auf jeder Website einbetten. Offizielles WordPress Plugin mit Gutenberg Block.",
  },
  {
    icon: Users,
    title: "Rollen & Organisationen",
    description:
      "Von Einzelrestaurant bis Kette: Nutzer mit unterschiedlichen Rollen einladen und über mehrere Standorte hinweg verwalten.",
  },
];

function Features() {
  return (
    <section className="py-24 bg-[var(--color-surface-container-lowest)]">
      <div className="max-w-6xl mx-auto px-6">
        {/* Section header - left-aligned, 2-col */}
        <div className="grid md:grid-cols-2 gap-12 mb-16 pb-14 border-b border-[var(--color-outline-variant)]/15">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)] mb-5">
              Alles, was Sie brauchen
            </p>
            <h2 className="font-display text-4xl md:text-5xl font-bold text-[var(--color-on-surface)] leading-tight">
              Eine Plattform.
              <br />
              Alle Werkzeuge.
            </h2>
          </div>
          <div className="flex items-end">
            <p className="text-[var(--color-on-surface-variant)] leading-relaxed">
              Kein Flickenteppich aus verschiedenen Tools. platzeo.de deckt den
              gesamten Reservierungsworkflow von der Buchung bis zum Tisch ab.
            </p>
          </div>
        </div>

        {/* Editorial feature rows */}
        {features.map(({ icon: Icon, title, description }, index) => (
          <div
            key={title}
            className="group grid grid-cols-[2.5rem_1fr] md:grid-cols-[2.5rem_1fr_1.5fr] gap-x-8 md:gap-x-14 py-8 border-b border-[var(--color-outline-variant)]/15 hover:bg-[var(--color-surface-container-low)] -mx-6 px-6 transition-colors"
          >
            <span className="font-display text-xs font-bold text-[var(--color-outline)] tabular-nums pt-1 select-none">
              {String(index + 1).padStart(2, "0")}
            </span>

            <div className="flex items-start gap-3">
              <Icon className="w-4 h-4 text-[var(--color-primary)] flex-shrink-0 mt-0.5" />
              <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">
                {title}
              </h3>
            </div>

            <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed col-start-2 md:col-start-3 mt-2 md:mt-0 pl-7 md:pl-0">
              {description}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ─── How it works ──────────────────────────────────────────────── */
function HowItWorks() {
  const steps = [
    {
      number: "01",
      title: "Restaurant einrichten",
      description:
        "Profil anlegen, Öffnungszeiten und Tische konfigurieren. In weniger als 10 Minuten einsatzbereit.",
    },
    {
      number: "02",
      title: "Buchungsseite teilen",
      description:
        "Subdomain oder eigene Domain aktivieren. Widget auf Ihrer Website einbetten oder WordPress Plugin nutzen.",
    },
    {
      number: "03",
      title: "Reservierungen verwalten",
      description:
        "Alle Buchungen aus allen Kanälen in einem Dashboard. Tische zuweisen, Status pflegen, Gäste kennenlernen.",
    },
  ];

  return (
    <section className="py-24 bg-[var(--color-surface-container-low)]">
      <div className="max-w-6xl mx-auto px-6">
        <div className="text-center mb-16 space-y-4">
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
            So einfach geht's
          </p>
          <h2 className="font-display text-4xl font-bold text-[var(--color-on-surface)]">
            In drei Schritten live
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {steps.map(({ number, title, description }, i) => (
            <div key={number} className="relative">
              {i < 2 && (
                <div className="hidden md:block absolute top-6 left-[calc(100%+8px)] w-[calc(100%-16px)] h-px bg-[var(--color-outline-variant)]/20" />
              )}
              <div className="space-y-4">
                <div className="font-display text-4xl font-bold text-[var(--color-surface-container-highest)]">
                  {number}
                </div>
                <h3 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                  {title}
                </h3>
                <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                  {description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ─── Integrations ──────────────────────────────────────────────── */
const integrations = [
  {
    icon: Globe,
    name: "Reserve with Google",
    description: "Direkte Buchung aus Google Maps & Search",
    tag: "Coming Soon",
  },
  {
    icon: Puzzle,
    name: "WordPress Plugin",
    description: "Gutenberg Block & Shortcode, 1-Klick-Setup",
    tag: "Plugin",
  },
  {
    icon: Code2,
    name: "JavaScript Widget",
    description: "Einbettbar auf jeder Website per Script-Tag",
    tag: "Embed",
  },
  {
    icon: Zap,
    name: "REST API",
    description: "Vollständige API für eigene Integrationen & POS",
    tag: "API",
  },
  {
    icon: ShieldCheck,
    name: "Webhooks",
    description: "Echtzeit-Events bei Buchung, Änderung, Stornierung",
    tag: "Events",
  },
  {
    icon: LayoutTemplate,
    name: "iFrame Embed",
    description: "Universell einsetzbar, vollständig konfigurierbar",
    tag: "Embed",
  },
];

function Integrations() {
  return (
    <section className="py-24 bg-[var(--color-surface-container-lowest)]">
      <div className="max-w-6xl mx-auto px-6">
        {/* Section header */}
        <div className="grid md:grid-cols-2 gap-12 mb-16 pb-14 border-b border-[var(--color-outline-variant)]/15">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)] mb-5">
              Überall erreichbar
            </p>
            <h2 className="font-display text-4xl font-bold text-[var(--color-on-surface)] leading-tight">
              Integrationen &
              <br />
              Buchungskanäle
            </h2>
          </div>
        </div>

        {/* Integration rows - 2-column editorial list */}
        <div className="grid md:grid-cols-2 md:gap-x-16">
          {integrations.map(({ icon: Icon, name, description, tag }) => (
            <div
              key={name}
              className="group flex items-start gap-4 py-7 border-b border-[var(--color-outline-variant)]/15"
            >
              <Icon className="w-4 h-4 text-[var(--color-primary)] flex-shrink-0 mt-0.5" />
              <div>
                <div className="flex items-baseline gap-2.5 mb-1">
                  <span className="text-sm font-semibold text-[var(--color-on-surface)]">
                    {name}
                  </span>
                  <span className="text-[9px] font-bold uppercase tracking-[0.07em] text-[var(--color-outline)]">
                    {tag}
                  </span>
                </div>
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  {description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ─── Pricing ───────────────────────────────────────────────────── */
const plans: {
  id: string;
  name: string;
  price: string | null;
  description: string;
  features: string[];
  cta: string;
  highlighted: boolean;
}[] = [
  {
    id: "starter",
    name: "Starter",
    price: "29",
    description: "Für das einzelne Restaurant.",
    features: [
      "1 Restaurant",
      "Unbegrenzte Reservierungen",
      "Eigene Buchungsseite",
      "E-Mail Bestätigungen",
      "Basis Tischverwaltung",
      "iFrame Embed",
    ],
    cta: "Kostenlos testen",
    highlighted: false,
  },
  {
    id: "pro",
    name: "Pro",
    price: "79",
    description: "Für wachsende Gastronomen.",
    features: [
      "Bis zu 3 Restaurants",
      "WordPress Plugin",
      "Reserve with Google (Coming Soon)",
      "SMS Benachrichtigungen",
      "Grundriss-Editor",
      "Webhook API",
      "Priorisierter Support",
    ],
    cta: "Kostenlos testen",
    highlighted: true,
  },
  {
    id: "kette",
    name: "Kette",
    price: null,
    description: "Für Restaurantketten & Gruppen.",
    features: [
      "Unbegrenzte Restaurants",
      "Organisations-Account",
      "Rollen & Berechtigungen",
      "White-Label Option",
      "Dedizierter Account Manager",
      "SLA Garantie",
      "Custom Integrationen",
    ],
    cta: "Kontakt aufnehmen",
    highlighted: false,
  },
];

function Pricing() {
  return (
    <section className="py-24 bg-[var(--color-surface-container-low)]">
      <div className="max-w-6xl mx-auto px-6">
        <div className="text-center mb-16 space-y-4">
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
            Transparente Preise
          </p>
          <h2 className="font-display text-4xl font-bold text-[var(--color-on-surface)]">
            Einfache, faire Preisgestaltung
          </h2>
          <p className="text-[var(--color-on-surface-variant)]">
            14 Tage kostenlos testen. Keine Einrichtungsgebühr. Monatlich
            kündbar.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
          {plans.map(
            ({ id, name, price, description, features, cta, highlighted }) => (
              <div
                key={name}
                className={`rounded-md p-8 space-y-6 relative ${
                  highlighted
                    ? "gradient-primary text-white"
                    : "bg-[var(--color-surface-container-lowest)]"
                }`}
              >
                {highlighted && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[var(--color-tertiary)] text-white text-[10px] font-bold uppercase tracking-[0.08em] px-3 py-1 rounded-full">
                    Beliebteste Wahl
                  </div>
                )}
                <div>
                  <p
                    className={`text-xs font-bold uppercase tracking-[0.08em] ${
                      highlighted
                        ? "text-white/70"
                        : "text-[var(--color-on-surface-variant)]"
                    }`}
                  >
                    {name}
                  </p>
                  <div className="flex items-baseline gap-1 mt-2">
                    {price ? (
                      <>
                        <span
                          className={`font-display text-4xl font-bold ${
                            highlighted
                              ? "text-white"
                              : "text-[var(--color-on-surface)]"
                          }`}
                        >
                          €{price}
                        </span>
                        <span
                          className={`text-sm ${highlighted ? "text-white/70" : "text-[var(--color-on-surface-variant)]"}`}
                        >
                          / Monat
                        </span>
                      </>
                    ) : (
                      <span
                        className={`font-display text-2xl font-bold ${
                          highlighted
                            ? "text-white"
                            : "text-[var(--color-on-surface)]"
                        }`}
                      >
                        Auf Anfrage
                      </span>
                    )}
                  </div>
                  <p
                    className={`text-sm mt-1 ${
                      highlighted
                        ? "text-white/70"
                        : "text-[var(--color-on-surface-variant)]"
                    }`}
                  >
                    {description}
                  </p>
                </div>

                <ul className="space-y-2.5">
                  {features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 text-sm">
                      <Check
                        className={`w-4 h-4 flex-shrink-0 mt-0.5 ${
                          highlighted
                            ? "text-white/80"
                            : "text-[var(--color-primary)]"
                        }`}
                      />
                      <span
                        className={
                          highlighted
                            ? "text-white/90"
                            : "text-[var(--color-on-surface-variant)]"
                        }
                      >
                        {f}
                      </span>
                    </li>
                  ))}
                </ul>

                <PricingButton plan={id} highlighted={highlighted}>
                  {cta}
                </PricingButton>
              </div>
            ),
          )}
        </div>
      </div>
    </section>
  );
}

/* ─── CTA Banner ────────────────────────────────────────────────── */
function CTABanner() {
  return (
    <section className="relative overflow-hidden">
      {/* Restaurant photo background */}
      <div className="absolute inset-0">
        <img
          src="/photos/pexels-boris-ivas-28180462-18823970.jpg"
          alt=""
          className="w-full h-full object-cover"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(135deg, rgba(20,66,43,0.93) 0%, rgba(45,90,65,0.88) 100%)",
          }}
        />
      </div>

      <div className="relative py-24 max-w-3xl mx-auto px-6 text-center space-y-6">
        <h2 className="font-display text-4xl md:text-5xl font-bold text-white leading-tight">
          Bereit, loszulegen?
        </h2>
        <p className="text-white/75 text-lg">
          Richten Sie Ihr Restaurant in weniger als 10 Minuten ein. Keine
          Kreditkarte erforderlich.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            href="/signup"
            className="bg-white text-[var(--color-primary)] font-semibold px-8 h-12 rounded-md flex items-center justify-center gap-2 hover:bg-white/90 transition-colors"
          >
            Jetzt kostenlos starten
            <ChevronRight className="w-4 h-4" />
          </Link>
          <Link
            href="/bella-italia-mitte"
            className="border border-white/25 text-white font-medium px-8 h-12 rounded-md flex items-center justify-center gap-2 hover:bg-white/10 transition-colors"
          >
            Demo Restaurant ansehen
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ─── Footer ────────────────────────────────────────────────────── */
function Footer() {
  return (
    <footer className="bg-[var(--color-inverse-surface)] py-14">
      <div className="max-w-6xl mx-auto px-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-12">
          <div className="col-span-2 md:col-span-1 space-y-4">
            <div className="flex items-center gap-2.5">
              <img
                src="/logos/platzeo-icon-white.svg"
                alt="platzeo"
                className="h-18 w-auto"
              />
              <span className="font-display text-xl font-semibold text-[var(--color-inverse-on-surface)]">
                platzeo.de
              </span>
            </div>
            <p className="text-xs text-[var(--color-inverse-on-surface-muted)] leading-relaxed">
              Die moderne Reservierungsplattform für anspruchsvolle Gastronomen.
            </p>
          </div>

          {[
            {
              heading: "Produkt",
              links: [
                "Features",
                "Integrationen",
                "Preise",
                "Changelog",
                "Status",
              ],
            },
            {
              heading: "Ressourcen",
              links: [
                "Dokumentation",
                "API Referenz",
                "WordPress Plugin",
                "Blog",
                "Support",
              ],
            },
            {
              heading: "Unternehmen",
              links: [
                "Über uns",
                "Karriere",
                "Datenschutz",
                "AGB",
                "Impressum",
              ],
            },
          ].map(({ heading, links }) => (
            <div key={heading}>
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-inverse-on-surface-muted)] mb-4">
                {heading}
              </p>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link}>
                    <a
                      href="#"
                      className="text-sm text-[var(--color-inverse-on-surface-muted)] hover:text-[var(--color-inverse-on-surface)] transition-colors"
                    >
                      {link}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="border-t border-white/5 pt-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-[var(--color-inverse-on-surface-muted)]">
            © 2026 platzeo.de - Alle Rechte vorbehalten.
          </p>
          <div className="flex items-center gap-2 text-xs text-[var(--color-inverse-on-surface-muted)]">
            <span>Entwickelt mit</span>
            <Link
              href="/admin"
              className="hover:text-[var(--color-inverse-on-surface)] transition-colors underline underline-offset-2"
            >
              platzeo.de Admin →
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

/* ─── Page ──────────────────────────────────────────────────────── */
export default function HomePage() {
  return (
    <div className="min-h-screen">
      <Nav />
      <Hero />
      <SocialProof />
      <Features />
      <HowItWorks />
      <Integrations />
      <Pricing />
      <CTABanner />
      <Footer />
    </div>
  );
}
