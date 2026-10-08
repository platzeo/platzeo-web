import Link from "next/link";
import { Check, ArrowRight, Gift, Plus } from "lucide-react";
import { PricingButton } from "@/components/pricing-button";
import {
  MarketingPageShell,
  PageHeader,
} from "@/components/marketing/page-shell";
import {
  LOYALTY_ADDON,
  LOYALTY_REDEEM_GRACE_DAYS,
  PAST_DUE_GRACE_DAYS,
  PLAN_LIST,
  RESERVATION_PACK,
  STAFF_ENTRY_GRACE_DAYS,
  TRIAL_DAYS,
  type PlanId,
} from "@/lib/billing/plans";
import {
  GRACE_BY_PLAN,
  LOYALTY_PRICE,
  PACK_PRICE,
  QUOTAS,
  RESTAURANT_LIMITS,
  UNLIMITED_PLAN,
  capitalise,
  euroAmount,
  quotaText,
  restaurantsText,
} from "@/lib/billing/plan-texts";

export const metadata = {
  title: "Preise - platzeo.de",
  description: `Transparente Preise für jede Restaurantgröße. ${TRIAL_DAYS} Tage kostenlos testen.`,
};

const sharedFeatures = [
  "Eigene Buchungsseite mit visuellem Editor",
  "E-Mail Bestätigungen",
  "WordPress Plugin",
  "Reserve with Google (Coming Soon)",
  "Grundriss-Editor",
  "Webhook API",
  "iFrame Embed",
];

// Names, prices, quotas and restaurant limits come from lib/billing/plans.ts.
// Only what is marketing and nothing else lives here.
const planCopy: Record<
  PlanId,
  { description: string; prioritySupport: boolean; highlighted: boolean }
> = {
  starter: {
    description: "Für kleine Restaurants mit überschaubarem Aufkommen.",
    prioritySupport: false,
    highlighted: false,
  },
  pro: {
    description: "Für wachsende Gastronomen.",
    prioritySupport: false,
    highlighted: true,
  },
  kette: {
    description: "Für stark frequentierte Betriebe.",
    prioritySupport: true,
    highlighted: false,
  },
};

const plans = PLAN_LIST.map((plan) => ({
  id: plan.id,
  name: plan.name,
  price: euroAmount(plan.priceCents),
  restaurants: restaurantsText(plan),
  reservations: capitalise(quotaText(plan, "/ Monat")),
  cta: "Kostenlos testen",
  ...planCopy[plan.id],
}));

const unlimitedName = UNLIMITED_PLAN?.name ?? "";

const faqs = [
  {
    q: "Was sind die Unterschiede zwischen den Paketen?",
    a: `Alle Pakete enthalten jede Funktion. Sie unterscheiden sich in der Anzahl der Restaurants (${RESTAURANT_LIMITS}) und im monatlichen Kontingent an Online-Reservierungen (${QUOTAS}). Der ${unlimitedName}-Tarif enthält zusätzlich priorisierten Support.`,
  },
  {
    q: "Wie finde ich den passenden Tarif?",
    a: `In der ${TRIAL_DAYS}-tägigen Testphase gibt es keine Reservierungsgrenze - Sie können die Plattform uneingeschränkt ausprobieren und sehen am Ende, welches Kontingent zu Ihrem tatsächlichen Aufkommen passt.`,
  },
  {
    q: "Welche Reservierungen zählen zum Kontingent?",
    a: "Gezählt werden Reservierungen, die Ihre Gäste selbst online vornehmen: über Ihre Buchungsseite, das eingebettete Widget oder das WordPress Plugin. Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nie, ebenso wenig Anmeldungen zu Veranstaltungen und Buchungen von Aktivitäten. Das Kontingent gilt je Kalendermonat nach deutscher Zeit und für alle Restaurants Ihres Kontos zusammen. Maßgeblich ist der Tag, an dem die Reservierung eingeht, nicht der Tag des Besuchs. Wird eine Reservierung vor ihrem Beginn storniert, wird sie wieder gutgeschrieben. Nicht erschienene Gäste (No-Shows) zählen.",
  },
  {
    q: "Was passiert, wenn mein monatliches Kontingent erschöpft ist?",
    a: `Zuerst werden nachgekaufte Reservierungen verbraucht, falls Sie welche haben. Danach nimmt Ihre Buchungsseite weitere Online-Reservierungen aus Kulanz kostenlos an (pro Monat: ${GRACE_BY_PLAN}). Wir informieren Sie per E-Mail, wenn das Kontingent fast und wenn es ganz aufgebraucht ist. Ist auch die Kulanz verbraucht, sehen Gäste bis zum Monatsende statt des Buchungsformulars den Hinweis, dass online derzeit nicht gebucht werden kann, zusammen mit Ihrer Telefonnummer. Ihr Team kann weiterhin Reservierungen eintragen. Mit einem Reservierungspaket oder einem höheren Tarif ist die Online-Reservierung sofort wieder offen.`,
  },
  {
    q: "Wie funktionieren zusätzliche Reservierungen?",
    a: `Ein Reservierungspaket enthält ${RESERVATION_PACK.size} Online-Reservierungen und kostet einmalig ${PACK_PRICE}. Sie können bis zu ${RESERVATION_PACK.maxQuantity} Pakete auf einmal kaufen; Voraussetzung ist ein aktives Abonnement. Das monatliche Kontingent wird immer zuerst verbraucht. Nachgekaufte Reservierungen verfallen nicht und bleiben auch bei Tarifwechsel, Pause und Kündigung erhalten. Im ${unlimitedName}-Tarif und in der Testphase werden sie nicht verbraucht.`,
  },
  {
    q: "Wie funktioniert das Treueprogramm-Add-on?",
    a: `In der Testphase ist das Treueprogramm enthalten. Danach buchen Sie es für ${LOYALTY_PRICE} pro Monat zusätzlich zu Ihrem Tarif: Stempelkarten oder Punktesysteme inkl. Apple & Google Wallet, verfügbar für alle Tarife. Wenn Sie das Add-on kündigen, läuft es bis zum Ende des Abrechnungszeitraums. Danach werden keine neuen Karten, Stempel oder Punkte mehr vergeben. Bestehende Karten bleiben sichtbar, und bereits verdiente Prämien können noch ${LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden. Es wird nichts gelöscht: Wenn Sie das Add-on wieder buchen, ist alles wie zuvor.`,
  },
  {
    q: "Wie wird abgerechnet?",
    a: "Monatlich im Voraus über den Zahlungsdienstleister Stripe. Eine jährliche Abrechnung gibt es nicht. Tarif, Treueprogramm und Reservierungspakete buchen Sie nach der Anmeldung auf der Seite „Abrechnung“. Zahlungsmittel, Rechnungen und Rechnungsadresse verwalten Sie von dort aus im Kundenportal von Stripe.",
  },
  {
    q: "Kann ich jederzeit kündigen?",
    a: "Ja. Alle Pakete sind monatlich kündbar, keine Mindestlaufzeit. Die Kündigung wirkt zum Ende des laufenden Abrechnungszeitraums. Bis dahin nutzen Sie alles wie gewohnt, und eine E-Mail bestätigt Ihnen das Enddatum. Danach wird die Online-Reservierung pausiert. Ihre Daten und nachgekaufte Reservierungen bleiben erhalten, und Sie können auf der Seite „Abrechnung“ jederzeit wieder einen Tarif buchen, der sofort gilt.",
  },
  {
    q: "Gibt es eine Einrichtungsgebühr?",
    a: `Nein. Sie zahlen ausschließlich die monatliche Gebühr nach der ${TRIAL_DAYS}-tägigen Testphase.`,
  },
  {
    q: "Was passiert nach der Testphase?",
    a: `Die Testphase endet am ${TRIAL_DAYS}. Tag um 23:59 Uhr. Es wird nichts automatisch abgebucht, und wir erinnern Sie vorher per E-Mail. Ohne aktives Abonnement wird Ihre Online-Reservierung dann pausiert: Gäste sehen statt des Buchungsformulars den Hinweis, dass online derzeit nicht gebucht werden kann, zusammen mit Ihrer Telefonnummer. Bestehende Reservierungen bleiben gültig. Sie können sich weiter anmelden, alles einsehen und bestehende Reservierungen bearbeiten; neue Reservierungen kann Ihr Team noch ${STAFF_ENTRY_GRACE_DAYS} Tage lang von Hand eintragen. Ihre Daten bleiben erhalten und Sie können jederzeit aktivieren.`,
  },
  {
    q: "Was passiert, wenn eine Zahlung fehlschlägt?",
    a: `Sie behalten ${PAST_DUE_GRACE_DAYS} Tage lang den vollen Umfang. In dieser Zeit erinnern wir Sie mehrmals per E-Mail und nennen den Tag, an dem die Online-Reservierung pausiert wird. Bleibt die Zahlung bis dahin offen, wird die Online-Reservierung pausiert, wie nach einer abgelaufenen Testphase. Ihre Daten bleiben erhalten, und auf der Seite „Abrechnung“ können Sie jederzeit wieder aktivieren.`,
  },
  {
    q: "Kann ich zwischen Paketen wechseln?",
    a: "Ja, jederzeit auf der Seite „Abrechnung“. Upgrades gelten sofort und werden anteilig abgerechnet; den Betrag sehen Sie, bevor Sie bestätigen. Downgrades greifen zum nächsten Abrechnungszeitraum. Haben Sie dann mehr Restaurants, als der neue Tarif umfasst, wählen Sie, welche online bleiben; ohne Auswahl bleiben die ältesten online. Die übrigen werden pausiert, nicht gelöscht, und sind mit einem Upgrade wieder online.",
  },
];

export default function PreisePage() {
  return (
    <MarketingPageShell>
      <PageHeader
        eyebrow="Preise"
        title="Einfache, faire Preisgestaltung"
        subtitle="Alle Funktionen in jedem Tarif. Sie wählen nur, wie viele Reservierungen Sie pro Monat benötigen."
      />

      <section className="bg-[var(--color-surface-container-lowest)] py-16">
        <div className="marketing-gutter">
          <div className="mb-10 rounded-md border border-[var(--color-primary)]/20 bg-[var(--color-primary)]/5 px-5 py-4 text-center">
            <p className="text-sm text-[var(--color-on-surface)]">
              <span className="font-semibold">
                {TRIAL_DAYS} Tage kostenlos testen - ohne Reservierungslimit.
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
                  key={id}
                  className={`rounded-md p-8 space-y-6 relative ${
                    highlighted
                      ? "gradient-primary text-white"
                      : "bg-[var(--color-surface-container-low)]"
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
                        className={`text-sm ${
                          highlighted
                            ? "text-white/70"
                            : "text-[var(--color-on-surface-variant)]"
                        }`}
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
                    {sharedFeatures.map((f) => (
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
        </div>
      </section>

      {/* ── Add-ons ─────────────────────────────────────────────── */}
      <section className="bg-[var(--color-surface-container-lowest)] pb-20">
        <div className="marketing-gutter">
          <div className="text-center mb-10 space-y-2">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
              Add-ons
            </p>
            <h2 className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
              Erweitern Sie Ihren Tarif
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-[var(--color-surface-container-low)] rounded-md p-8 space-y-4">
              <div className="flex items-start gap-3">
                <Gift className="w-5 h-5 text-[var(--color-primary)] mt-1" />
                <div>
                  <h3 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    {LOYALTY_ADDON.name}
                  </h3>
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                    Stempelkarten oder Punktesystem mit Apple & Google Wallet.
                    Verfügbar für alle Tarife, in der Testphase enthalten.
                  </p>
                </div>
              </div>
              <div className="flex items-baseline gap-1 pl-8">
                <span className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
                  +€{euroAmount(LOYALTY_ADDON.priceCents)}
                </span>
                <span className="text-sm text-[var(--color-on-surface-variant)]">
                  / Monat
                </span>
              </div>
            </div>

            <div className="bg-[var(--color-surface-container-low)] rounded-md p-8 space-y-4">
              <div className="flex items-start gap-3">
                <Plus className="w-5 h-5 text-[var(--color-primary)] mt-1" />
                <div>
                  <h3 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
                    Zusätzliche Reservierungen
                  </h3>
                  <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
                    Einmalkauf, ohne Ablauf, bis zu{" "}
                    {RESERVATION_PACK.maxQuantity} Pakete pro Kauf. Ihr
                    monatliches Kontingent wird immer zuerst verbraucht -
                    nachgekaufte Reservierungen bleiben erhalten.
                  </p>
                </div>
              </div>
              <div className="flex items-baseline gap-1 pl-8">
                <span className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
                  €{euroAmount(RESERVATION_PACK.priceCents)}
                </span>
                <span className="text-sm text-[var(--color-on-surface-variant)]">
                  / {RESERVATION_PACK.size} Reservierungen
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[var(--color-surface-container-low)] py-20">
        <div className="max-w-3xl mx-auto px-6">
          <h2 className="font-display text-3xl font-bold text-[var(--color-on-surface)] mb-10 text-center">
            Häufige Fragen
          </h2>
          <div className="space-y-6">
            {faqs.map(({ q, a }) => (
              <div
                key={q}
                className="pb-6 border-b border-[var(--color-outline-variant)]/20"
              >
                <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-2">
                  {q}
                </h3>
                <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                  {a}
                </p>
              </div>
            ))}
          </div>
          <div className="text-center mt-10">
            <Link
              href="/support"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
            >
              Weitere Frage stellen
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>
    </MarketingPageShell>
  );
}
