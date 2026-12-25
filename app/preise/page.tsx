import { ArrowRight } from "lucide-react";
import { PricingButton } from "@/components/pricing-button";
import { MarketingPageShell } from "@/components/marketing/marketing-page";
import {
  ArrowLink,
  Item,
  ItemGrid,
  PageHeader,
  Section,
  TrialButton,
  itemHeadingClass,
} from "@/components/marketing/page-shell";
import { SUPPORT_PHONE, marketingMetadata } from "@/components/marketing/site";
import { siteFacts } from "@/components/marketing/site-facts";
import { contactHref } from "@/lib/contact/rules";
import {
  LOYALTY_ADDON,
  LOYALTY_REDEEM_GRACE_DAYS,
  PAST_DUE_GRACE_DAYS,
  PLAN_LIST,
  PRIORITY_SUPPORT_PLAN,
  RESERVATION_PACK,
  STAFF_ENTRY_GRACE_DAYS,
  SUPPORT_REPLY_PRIORITY,
  SUPPORT_REPLY_STANDARD,
  TRIAL_DAYS,
  VAT_INCLUDED,
  VAT_INCLUDED_SHORT,
  VAT_PERCENT,
  type PlanId,
} from "@/lib/billing/plans";
import {
  FOUNDING_PARTNER_OFFER,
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

export const metadata = marketingMetadata({
  title: "Preise: drei Tarife, alle Funktionen | platzeo.de",
  description: `Starter, Pro und Max: alle Funktionen in jedem Tarif, monatlich kündbar. ${TRIAL_DAYS} Tage kostenlos testen, ohne Kreditkarte.`,
  path: "/preise",
});

// What every plan includes, and what decides for a restaurant. Only things that
// exist; the rest is on /features.
const sharedFeatures = [
  "Eigene Buchungsseite, auf Wunsch unter Ihrer Domain",
  "Formular für Ihre Website",
  "Gäste ändern und sagen selbst ab",
  "Warteliste und Anfragen von Gruppen",
  "Raumplan, Gästeliste und Team-App",
  "Umzug aus einem anderen System",
];

// Names, prices, quotas and restaurant limits come from lib/billing/plans.ts.
// Only what is marketing and nothing else lives here.
const planCopy: Record<PlanId, { description: string }> = {
  starter: {
    description: "Für kleine Restaurants mit überschaubarem Aufkommen.",
  },
  pro: {
    description: "Für wachsende Gastronomen.",
  },
  kette: {
    description: "Für stark frequentierte Betriebe.",
  },
};

// Support reply times per plan (owner's decision BU-020).
const supportLine = (id: PlanId) =>
  id === PRIORITY_SUPPORT_PLAN
    ? `Priorisierter Support: Antwort ${SUPPORT_REPLY_PRIORITY}`
    : `Support: Antwort ${SUPPORT_REPLY_STANDARD}`;

const plans = PLAN_LIST.map((plan) => ({
  id: plan.id,
  name: plan.name,
  price: euroAmount(plan.priceCents),
  restaurants: restaurantsText(plan),
  reservations: capitalise(quotaText(plan, "/ Monat")),
  support: supportLine(plan.id),
  ...planCopy[plan.id],
}));

const unlimitedName = UNLIMITED_PLAN?.name ?? "";

const faqs = [
  {
    q: "Was sind die Unterschiede zwischen den Tarifen?",
    a: `Alle Tarife enthalten jede Funktion. Sie unterscheiden sich in der Anzahl der Restaurants (${RESTAURANT_LIMITS}) und im monatlichen Kontingent an Online-Reservierungen (${QUOTAS}). Der ${unlimitedName}-Tarif enthält zusätzlich priorisierten Support: Wir antworten ${SUPPORT_REPLY_PRIORITY}, in den anderen Tarifen ${SUPPORT_REPLY_STANDARD}.`,
  },
  {
    q: "Wie finde ich den passenden Tarif?",
    a: `In der ${TRIAL_DAYS}-tägigen Testphase gibt es keine Reservierungsgrenze. Sie können die Plattform uneingeschränkt ausprobieren und sehen am Ende, welches Kontingent zu Ihrem tatsächlichen Aufkommen passt. Eine erste Einschätzung gibt Ihnen der Tarif-Finder mit fünf kurzen Fragen.`,
  },
  {
    q: "Welche Reservierungen zählen zum Kontingent?",
    a: "Gezählt werden Reservierungen, die Ihre Gäste selbst online vornehmen: über Ihre Buchungsseite, das Verzeichnis auf platzeo.de und das Formular auf Ihrer Website. Dazu kommen Reservierungen über die API und Tische, die Sie einem Gast von der Warteliste anbieten; nimmt er den Tisch nicht, wird er wieder gutgeschrieben. Reservierungen, die Ihr Team einträgt (Telefon, Walk-in), zählen nie, ebenso wenig Anmeldungen zu Veranstaltungen und Buchungen von Aktivitäten. Das Kontingent gilt je Kalendermonat nach deutscher Zeit und für alle Restaurants Ihres Kontos zusammen. Maßgeblich ist der Tag, an dem die Reservierung eingeht, nicht der Tag des Besuchs. Wird eine Reservierung vor ihrem Beginn storniert, wird sie wieder gutgeschrieben. Nicht erschienene Gäste (No-Shows) zählen.",
  },
  {
    q: "Was passiert, wenn mein monatliches Kontingent erschöpft ist?",
    a: `Zuerst werden nachgekaufte Reservierungen verbraucht, falls Sie welche haben. Danach nimmt Ihre Buchungsseite weitere Online-Reservierungen aus Kulanz kostenlos an (pro Monat: ${GRACE_BY_PLAN}). Wir informieren Sie per E-Mail, wenn das Kontingent fast und wenn es ganz aufgebraucht ist. Ist auch die Kulanz verbraucht, sehen Gäste bis zum Monatsende statt des Buchungsformulars den Hinweis, dass online derzeit nicht gebucht werden kann, zusammen mit Ihrer Telefonnummer. Ihr Team kann weiterhin Reservierungen eintragen. Mit einem Reservierungspaket oder einem höheren Tarif ist die Online-Reservierung sofort wieder offen.`,
  },
  {
    q: "Wie funktionieren zusätzliche Reservierungen?",
    a: `Ein Reservierungspaket enthält ${RESERVATION_PACK.size} Online-Reservierungen und kostet einmalig ${PACK_PRICE} ${VAT_INCLUDED_SHORT} Sie können bis zu ${RESERVATION_PACK.maxQuantity} Pakete auf einmal kaufen; Voraussetzung ist ein aktives Abonnement. Das monatliche Kontingent wird immer zuerst verbraucht. Nachgekaufte Reservierungen verfallen nicht und bleiben auch bei Tarifwechsel, Pause und Kündigung erhalten. Im ${unlimitedName}-Tarif und in der Testphase werden sie nicht verbraucht.`,
  },
  {
    q: "Wie funktioniert das Treueprogramm-Add-on?",
    a: `In der Testphase ist das Treueprogramm enthalten. Danach buchen Sie es für ${LOYALTY_PRICE} pro Monat ${VAT_INCLUDED_SHORT} zusätzlich zu Ihrem Tarif: Stempelkarten oder Punktesysteme inkl. Apple & Google Wallet, verfügbar für alle Tarife. Wenn Sie das Add-on kündigen, läuft es bis zum Ende des Abrechnungszeitraums. Danach werden keine neuen Karten, Stempel oder Punkte mehr vergeben. Bestehende Karten bleiben sichtbar, und bereits verdiente Belohnungen können noch ${LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden. Es wird nichts gelöscht: Wenn Sie das Add-on wieder buchen, ist alles wie zuvor.`,
  },
  {
    q: "Wie wird abgerechnet?",
    a: `Monatlich im Voraus über den Zahlungsdienstleister Stripe. Alle Preise sind Bruttopreise und enthalten ${VAT_PERCENT} % Umsatzsteuer. Eine jährliche Abrechnung gibt es nicht. Tarif, Treueprogramm und Reservierungspakete buchen Sie nach der Anmeldung auf der Seite „Abrechnung“. Zahlungsmittel, Rechnungen und Rechnungsadresse verwalten Sie von dort aus im Kundenportal von Stripe.`,
  },
  {
    q: "Kann ich jederzeit kündigen?",
    a: "Ja. Alle Tarife sind monatlich kündbar, keine Mindestlaufzeit. Die Kündigung wirkt zum Ende des laufenden Abrechnungszeitraums. Bis dahin nutzen Sie alles wie gewohnt, und eine E-Mail bestätigt Ihnen das Enddatum. Danach wird die Online-Reservierung pausiert. Ihre Daten und nachgekaufte Reservierungen bleiben erhalten, und Sie können auf der Seite „Abrechnung“ jederzeit wieder einen Tarif buchen, der sofort gilt.",
  },
  {
    q: "Gibt es eine Einrichtungsgebühr?",
    a: `Nein. Sie zahlen ausschließlich die monatliche Gebühr nach der ${TRIAL_DAYS}-tägigen Testphase.`,
  },
  {
    q: "Was passiert nach der Testphase?",
    a: `Die Testphase dauert mindestens ${TRIAL_DAYS} Tage, und bevor sie endet, erinnern wir Sie per E-Mail. Es wird nichts automatisch abgebucht. Ohne aktives Abonnement wird Ihre Online-Reservierung danach pausiert: Gäste sehen statt des Buchungsformulars den Hinweis, dass online derzeit nicht gebucht werden kann, zusammen mit Ihrer Telefonnummer. Bestehende Reservierungen bleiben gültig. Sie können sich weiter anmelden, alles einsehen und bestehende Reservierungen bearbeiten; neue Reservierungen kann Ihr Team noch ${STAFF_ENTRY_GRACE_DAYS} Tage lang von Hand eintragen. Ihre Daten bleiben erhalten und Sie können jederzeit aktivieren.`,
  },
  {
    q: "Was passiert, wenn eine Zahlung fehlschlägt?",
    a: `Sie behalten ${PAST_DUE_GRACE_DAYS} Tage lang den vollen Umfang. In dieser Zeit erinnern wir Sie mehrmals per E-Mail und nennen den Tag, an dem die Online-Reservierung pausiert wird. Bleibt die Zahlung bis dahin offen, wird die Online-Reservierung pausiert, wie nach einer abgelaufenen Testphase. Ihre Daten bleiben erhalten, und auf der Seite „Abrechnung“ können Sie jederzeit wieder aktivieren.`,
  },
  {
    q: "Kann ich zwischen Tarifen wechseln?",
    a: "Ja, jederzeit auf der Seite „Abrechnung“. Upgrades gelten sofort und werden anteilig abgerechnet; den Betrag sehen Sie, bevor Sie bestätigen. Downgrades greifen zum nächsten Abrechnungszeitraum. Haben Sie dann mehr Restaurants, als der neue Tarif umfasst, wählen Sie, welche online bleiben; ohne Auswahl bleiben die ältesten online. Die übrigen werden pausiert, nicht gelöscht, und sind mit einem Upgrade wieder online.",
  },
];

export default async function PreisePage() {
  const { noShowProtection: guestsCanPay } = await siteFacts();
  return (
    <MarketingPageShell>
      <PageHeader
        title="Preise"
        subtitle={
          <>
            Alle Funktionen in jedem Tarif, keine Provision auf Reservierungen, monatlich kündbar. Fragen beantworten wir unter{" "}
            <a href={SUPPORT_PHONE.href} className="whitespace-nowrap underline underline-offset-4">
              {SUPPORT_PHONE.text}
            </a>
            .
          </>
        }
        action={<ArrowLink href="/tarif-finder">Welcher Tarif passt zu mir?</ArrowLink>}
      />

      {/* Plans: three thirds, no cards */}
      <section className="marketing-gutter flex flex-col gap-12 pb-[72px] lg:gap-16 lg:pb-32">
        <div className="grid grid-cols-1 gap-x-8 gap-y-12 sm:grid-cols-3">
          {plans.map(
            ({ id, name, price, restaurants, reservations, support, description }) => (
              <div key={id} className="flex flex-col items-start gap-1 lg:gap-1.5">
                <h2 className="text-[1.1875rem] font-bold text-[var(--color-primary)] lg:text-xl">
                  {name}
                </h2>
                <p className="text-[4rem] font-extrabold leading-none tracking-[-0.045em] text-[var(--color-on-surface)] lg:text-[5.25rem]">
                  {price}&nbsp;€
                </p>
                <p className="mt-1.5">
                  pro Monat, {VAT_INCLUDED}
                  <br />
                  {restaurants}
                  <br />
                  {reservations}
                  <br />
                  {support}
                </p>
                <p className="mt-2 max-w-[320px]">{description}</p>
                <PricingButton
                  plan={id}
                  highlighted={false}
                  className="group mt-1 inline-flex min-h-12 items-center gap-2.5 text-left text-lg font-bold text-[var(--color-primary)]"
                >
                  {name} wählen
                  <ArrowRight
                    className="h-5 w-5 flex-shrink-0 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </PricingButton>
              </div>
            ),
          )}
        </div>

        <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 lg:grid-cols-3">
          <div className="flex flex-col gap-3 lg:col-span-2">
            <h2 className={itemHeadingClass}>In jedem Tarif enthalten</h2>
            <ul className="grid max-w-[720px] grid-cols-1 gap-x-8 gap-y-1.5 sm:grid-cols-2">
              {sharedFeatures.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-3 lg:items-start">
            <TrialButton />
            <p className="text-center text-[0.9375rem] lg:text-left">
              Die Testphase hat kein Reservierungslimit.
            </p>
          </div>
        </div>
      </section>

      {/* Add-ons */}
      <Section title="Dazu buchbar">
        <ItemGrid>
          <Item title={LOYALTY_ADDON.name}>
            <p className="text-[2.5rem] font-extrabold leading-none tracking-[-0.035em] text-[var(--color-on-surface)]">
              {euroAmount(LOYALTY_ADDON.priceCents)}&nbsp;€
            </p>
            <p>
              pro Monat zusätzlich zum Tarif, {VAT_INCLUDED}{" "}
              Stempelkarten oder Punktesystem
              mit Apple Wallet und Google Wallet. Verfügbar für alle Tarife, in
              der Testphase enthalten.
            </p>
          </Item>
          <Item title="Zusätzliche Reservierungen">
            <p className="text-[2.5rem] font-extrabold leading-none tracking-[-0.035em] text-[var(--color-on-surface)]">
              {euroAmount(RESERVATION_PACK.priceCents)}&nbsp;€
            </p>
            <p>
              pro {RESERVATION_PACK.size} Reservierungen, {VAT_INCLUDED}{" "}
              Einmalkauf, ohne
              Ablauf, bis zu {RESERVATION_PACK.maxQuantity} Pakete pro Kauf.
              Ihr monatliches Kontingent wird immer zuerst verbraucht,
              nachgekaufte Reservierungen bleiben erhalten.
            </p>
          </Item>
          {guestsCanPay && (
            <Item title="Zahlungen Ihrer Gäste">
              <p>
                Zahlen Gäste online, etwa eine Anzahlung, einen Gutschein oder den Platz bei einer Veranstaltung, kostet das
                1,5 % vom bezahlten Betrag, dazu die Gebühren von Stripe. Eine hinterlegte Karte, kostenlose Veranstaltungen
                und Zahlung vor Ort kosten nichts extra. Bei einer Erstattung geben wir unseren Anteil zurück.
              </p>
            </Item>
          )}
        </ItemGrid>
      </Section>

      {/* Founding partners: the offer for new restaurants (W-020, M-019) */}
      <Section id="gruendungspartner" title="Gründungspartner">
        <div className="flex max-w-[720px] flex-col items-start gap-3">
          <p className="lg:text-lg">
            platzeo.de ist neu, und wir suchen Restaurants, die es als Erste
            einsetzen. {FOUNDING_PARTNER_OFFER}
          </p>
          <ArrowLink href={contactHref("gruendungspartner")}>Gründungspartner werden</ArrowLink>
        </div>
      </Section>

      {/* Questions */}
      <Section
        tinted
        sticky
        title="Häufige Fragen"
        intro={<ArrowLink href="/support">Weitere Frage stellen</ArrowLink>}
      >
        <div className="flex max-w-[720px] flex-col gap-9">
          {faqs.map(({ q, a }) => (
            <div key={q} className="flex flex-col gap-2">
              <h3 className="text-xl font-bold leading-snug tracking-[-0.01em] text-[var(--color-on-surface)]">
                {q}
              </h3>
              <p>{a}</p>
            </div>
          ))}
        </div>
      </Section>
    </MarketingPageShell>
  );
}
