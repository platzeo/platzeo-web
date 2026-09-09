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
  Gift,
  Palette,
  Wallet,
  Smartphone,
} from "lucide-react";
import { PricingButton } from "@/components/pricing-button";
import { MarketingNav } from "@/components/marketing/nav";
import { MarketingFooter } from "@/components/marketing/footer";
import { BetaBanner } from "@/components/beta-banner";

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
          14 Tage kostenlos · Einrichtung in unter 10 Minuten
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

              <div className="flex-1 bg-[var(--color-surface)] p-4 md:p-6 space-y-3 md:space-y-4 min-w-0">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-display text-sm md:text-base font-semibold text-[var(--color-on-surface)]">
                      Belegungsübersicht
                    </p>
                    <p className="text-[9px] md:text-[10px] text-[var(--color-on-surface-variant)]">
                      Heute · 24 Reservierungen · 82% ausgelastet
                    </p>
                  </div>
                  <div className="hidden md:flex items-center gap-3 text-[9px] text-[var(--color-on-surface-variant)]">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-sm bg-[var(--color-status-confirmed)]" />
                      Bestätigt
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-sm bg-[var(--color-status-seated)]" />
                      Besetzt
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-sm bg-[var(--color-status-pending)]" />
                      Anfrage
                    </span>
                  </div>
                </div>

                {/* Table × time grid */}
                <div className="bg-[var(--color-surface-container-low)] rounded-sm p-2 md:p-3">
                  <div className="grid grid-cols-[1.5rem_repeat(8,_1fr)] md:grid-cols-[2rem_repeat(8,_1fr)] gap-0.5 md:gap-1 text-[8px] md:text-[9px] text-[var(--color-on-surface-variant)] mb-1">
                    <span />
                    {["17", "18", "19", "20", "21", "22", "23", "24"].map(
                      (h) => (
                        <span
                          key={h}
                          className="text-center font-display font-bold tabular-nums"
                        >
                          {h}
                        </span>
                      ),
                    )}
                  </div>
                  {(() => {
                    const statusBg: Record<string, string> = {
                      confirmed: "bg-[var(--color-status-confirmed)]",
                      seated: "bg-[var(--color-status-seated)]",
                      pending: "bg-[var(--color-status-pending)]",
                    };
                    const rows: {
                      t: string;
                      blocks: { s: number; w: number; c: keyof typeof statusBg }[];
                    }[] = [
                      { t: "T1", blocks: [{ s: 1, w: 2, c: "confirmed" }, { s: 5, w: 2, c: "pending" }] },
                      { t: "T2", blocks: [{ s: 0, w: 3, c: "seated" }, { s: 4, w: 2, c: "confirmed" }] },
                      { t: "T3", blocks: [{ s: 2, w: 2, c: "confirmed" }] },
                      { t: "T4", blocks: [{ s: 1, w: 3, c: "seated" }, { s: 6, w: 2, c: "confirmed" }] },
                      { t: "T5", blocks: [{ s: 3, w: 2, c: "pending" }] },
                    ];
                    return rows.map(({ t, blocks }) => (
                    <div
                      key={t}
                      className="grid grid-cols-[1.5rem_repeat(8,_1fr)] md:grid-cols-[2rem_repeat(8,_1fr)] gap-0.5 md:gap-1 items-center py-0.5"
                    >
                      <span className="text-[8px] md:text-[9px] font-display font-bold text-[var(--color-on-surface-variant)]">
                        {t}
                      </span>
                      <div className="col-span-8 relative h-3.5 md:h-4 bg-[var(--color-surface-container)] rounded-[2px]">
                        {blocks.map(({ s, w, c }, i) => (
                          <div
                            key={i}
                            className={`absolute top-0 bottom-0 rounded-[2px] ${statusBg[c]}`}
                            style={{
                              left: `${(s / 8) * 100}%`,
                              width: `calc(${(w / 8) * 100}% - 2px)`,
                            }}
                          />
                        ))}
                      </div>
                    </div>
                    ));
                  })()}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Beta Banner ──────────────────────────────────────────────── */
function SocialProof() {
  return (
    <section className="bg-[var(--color-surface-container-low)] py-12">
      <div className="max-w-3xl mx-auto px-6 text-center space-y-4">
        <span className="inline-block text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--color-primary)] bg-[var(--color-primary)]/10 px-3 py-1 rounded-full">
          Beta
        </span>
        <h2 className="font-display text-2xl md:text-3xl font-semibold text-[var(--color-on-surface)] leading-tight">
          platzeo.de ist aktuell in der Beta-Phase
        </h2>
        <p className="text-[var(--color-on-surface-variant)] leading-relaxed">
          Wir suchen Restaurants, die platzeo.de als Erste einsetzen möchten.
          Beta-Tester nutzen die gesamte Software dauerhaft kostenlos und
          gestalten mit uns, was als Nächstes gebaut wird.
        </p>
        <div className="pt-2">
          <Link
            href="/signup"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
          >
            Als Beta-Tester bewerben
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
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
    icon: Palette,
    title: "Buchungsseite mit visuellem Editor",
    description:
      "Jedes Restaurant erhält eine eigene Subdomain oder Custom Domain. Mit dem visuellen Editor lassen sich Logo, Farben, Hero-Bild und Texte per Klick anpassen - ganz ohne Code. Aktivieren und deaktivieren Sie die Buchung jederzeit.",
  },
  {
    icon: Gift,
    title: "Treueprogramm mit Wallet-Pässen",
    description:
      "Stempelkarten oder Punktesystem pro Restaurant - mit digitalen Pässen für Apple Wallet und Google Wallet. Gäste erhalten ihre Karte per E-Mail oder QR-Code, Sie drucken bei Bedarf eine physische Karte.",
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
                <div className="hidden md:block absolute top-6 left-[calc(100%+8px)] w-[calc(2rem-16px)] h-px bg-[var(--color-outline-variant)]/20" />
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
    icon: Wallet,
    name: "Apple Wallet",
    description: "Signierte .pkpass-Treuekarten direkt aufs iPhone",
    tag: "Wallet",
  },
  {
    icon: Smartphone,
    name: "Google Wallet",
    description: "Treuekarten per Save-Link für Android-Geräte",
    tag: "Wallet",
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
const sharedPlanFeatures = [
  "Eigene Buchungsseite mit visuellem Editor",
  "E-Mail Bestätigungen",
  "WordPress Plugin",
  "Reserve with Google (Coming Soon)",
  "SMS Benachrichtigungen",
  "Grundriss-Editor",
  "Webhook API",
];

const plans: {
  id: string;
  name: string;
  price: string;
  restaurants: string;
  reservations: string;
  description: string;
  prioritySupport: boolean;
  cta: string;
  highlighted: boolean;
}[] = [
  {
    id: "starter",
    name: "Starter",
    price: "8",
    restaurants: "1 Restaurant",
    reservations: "Bis zu 50 Reservierungen / Monat",
    description: "Für kleine Restaurants mit überschaubarem Aufkommen.",
    prioritySupport: false,
    cta: "Kostenlos testen",
    highlighted: false,
  },
  {
    id: "pro",
    name: "Pro",
    price: "28",
    restaurants: "2 Restaurants",
    reservations: "Bis zu 200 Reservierungen / Monat",
    description: "Für wachsende Gastronomen.",
    prioritySupport: false,
    cta: "Kostenlos testen",
    highlighted: true,
  },
  {
    id: "kette",
    name: "Max",
    price: "58",
    restaurants: "3 Restaurants",
    reservations: "Unbegrenzte Reservierungen",
    description: "Für stark frequentierte Betriebe.",
    prioritySupport: true,
    cta: "Kostenlos testen",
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
            Alle Funktionen in jedem Tarif. Sie wählen nur, wie viele
            Reservierungen Sie pro Monat benötigen.
          </p>
        </div>

        <div className="mx-auto mb-10 max-w-3xl rounded-md border border-[var(--color-primary)]/20 bg-[var(--color-primary)]/5 px-5 py-4 text-center">
          <p className="text-sm text-[var(--color-on-surface)]">
            <span className="font-semibold">
              14 Tage kostenlos testen - ohne Reservierungslimit.
            </span>{" "}
            <span className="text-[var(--color-on-surface-variant)]">
              Probieren Sie die Plattform uneingeschränkt aus und finden Sie
              heraus, welcher Tarif am besten zu Ihnen passt.
            </span>
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
          {plans.map(
            ({
              id,
              name,
              price,
              restaurants,
              reservations,
              description,
              prioritySupport,
              cta,
              highlighted,
            }) => (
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

                <div
                  className={`rounded-md px-3 py-2 space-y-1 text-sm font-semibold ${
                    highlighted
                      ? "bg-white/15 text-white"
                      : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)]"
                  }`}
                >
                  <div>{restaurants}</div>
                  <div
                    className={
                      highlighted
                        ? "text-white/80 font-medium"
                        : "text-[var(--color-on-surface-variant)] font-medium"
                    }
                  >
                    {reservations}
                  </div>
                </div>

                <ul className="space-y-2.5">
                  {sharedPlanFeatures.map((f) => (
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
                  {prioritySupport && (
                    <li className="flex items-start gap-2.5 text-sm">
                      <Check
                        className={`w-4 h-4 flex-shrink-0 mt-0.5 ${
                          highlighted
                            ? "text-white/80"
                            : "text-[var(--color-primary)]"
                        }`}
                      />
                      <span
                        className={`font-semibold ${
                          highlighted
                            ? "text-white"
                            : "text-[var(--color-on-surface)]"
                        }`}
                      >
                        Priorisierter Support
                      </span>
                    </li>
                  )}
                </ul>

                <PricingButton plan={id} highlighted={highlighted}>
                  {cta}
                </PricingButton>
              </div>
            ),
          )}
        </div>

        <div className="mt-10 max-w-3xl mx-auto text-center space-y-2">
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            <span className="font-semibold text-[var(--color-on-surface)]">
              Add-ons:
            </span>{" "}
            Treueprogramm für +5€ / Monat · Zusätzliche Reservierungen 10€ pro
            50 (einmalig, ohne Ablauf)
          </p>
          <Link
            href="/preise"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
          >
            Alle Details ansehen
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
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

/* ─── Page ──────────────────────────────────────────────────────── */
export default function HomePage() {
  return (
    <div className="min-h-screen">
      <BetaBanner />
      <MarketingNav />
      <Hero />
      <SocialProof />
      <Features />
      <HowItWorks />
      <Integrations />
      <Pricing />
      <CTABanner />
      <MarketingFooter />
    </div>
  );
}
