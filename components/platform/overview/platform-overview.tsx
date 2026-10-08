"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { RESERVATION_PACK } from "@/lib/billing/plans";
import type { OrganisationUsage, PlatformOverview as Overview } from "@/lib/platform/overview";
import {
  churnKindText,
  fmtDate,
  fmtDateTime,
  fmtDay,
  fmtEur,
  fmtRelativeDay,
  gateReasonText,
  platformRequest,
  plural,
  restaurantStatusText,
  statusText,
} from "../format";
import { Cell, Row, Rows } from "../rows";
import {
  ColumnChart,
  Legend,
  SERIES_PRIMARY,
  SERIES_SECONDARY,
  UsageMeter,
  type MeterTone,
} from "./charts";

/** Landing page of the platform area for platform staff. */
export function PlatformOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    platformRequest<Overview>("/api/platform/overview")
      .then((overview) => {
        if (!cancelled) setData(overview);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex-1 flex flex-col">
      <header className="pl-14 pr-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">Übersicht</h1>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          {data
            ? `${plural(data.totals.organisations, "Organisation", "Organisationen")}, ${plural(data.totals.restaurants, "Restaurant", "Restaurants")} · Stand ${fmtDateTime(data.generatedAt)}`
            : "Abonnements, Nutzung und Zustand der Restaurants"}
        </p>
      </header>

      {error ? (
        <div className="flex-1 flex items-center justify-center px-4">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      ) : !data ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      ) : (
        <Content data={data} />
      )}
    </div>
  );
}

// ── Building blocks ──────────────────────────────────────────────────

const linkClass =
  "text-[var(--color-primary)] underline decoration-[var(--color-outline-variant)] underline-offset-2 hover:decoration-[var(--color-primary)]";

function orgHref(orgId: string): string {
  return `/platform/billing?org=${orgId}`;
}

function OrgLink({ orgId, name }: { orgId: string; name: string }) {
  return (
    <Link href={orgHref(orgId)} className={cn(linkClass, "font-medium break-words")}>
      {name}
    </Link>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <h2 id={`${id}-title`} className="font-display text-base font-semibold text-[var(--color-on-surface)]">
        {title}
      </h2>
      <div className="mt-2 space-y-4">{children}</div>
    </section>
  );
}

function Lead({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-[var(--color-on-surface-variant)] max-w-[70ch]">{children}</p>;
}

function Figure({
  value,
  label,
  note,
  href,
}: {
  value: string;
  label: string;
  note?: string;
  href: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd className="mt-0.5">
        <a
          href={href}
          className="font-display text-2xl font-semibold text-[var(--color-on-surface)] hover:text-[var(--color-primary)] hover:underline underline-offset-4"
        >
          {value}
        </a>
        {note && <span className="block text-xs text-[var(--color-on-surface-variant)] mt-0.5">{note}</span>}
      </dd>
    </div>
  );
}

// ── Content ──────────────────────────────────────────────────────────

function Content({ data }: { data: Overview }) {
  const now = data.generatedAt;
  const thisMonth = data.period.slice(0, 7);
  const churnThisMonth = data.churn.rows.filter((r) => r.month === thisMonth).length;
  const closed = data.health.filter((r) => !r.booking.open);

  if (data.totals.organisations === 0 && data.totals.restaurants === 0) {
    return (
      <main className="flex-1 px-4 sm:px-8 py-10">
        <div className="max-w-[60ch]">
          <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
            Noch keine Organisationen
          </h2>
          <p className="mt-2 text-sm text-[var(--color-on-surface-variant)]">
            Sobald sich das erste Restaurant registriert, stehen hier Umsatz, Testphasen, Nutzung und der
            Zustand der Buchungsseiten. Ein Restaurant können Sie auch selbst anlegen.
          </p>
          <p className="mt-4 text-sm">
            <Link href="/platform/restaurants" className={linkClass}>
              Zu den Restaurants
            </Link>
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-[1100px] space-y-10 sm:space-y-12">
        {/* Key figures: every one leads to the rows behind it. */}
        <div>
          <p className="text-xs text-[var(--color-on-surface-variant)]">Monatlich wiederkehrender Umsatz (MRR)</p>
          <p className="mt-1">
            <a
              href="#umsatz"
              className="font-display text-4xl sm:text-5xl font-semibold text-[var(--color-on-surface)] hover:text-[var(--color-primary)]"
            >
              {fmtEur(data.mrr.cents)}
            </a>
          </p>
          <p className="mt-1 text-sm text-[var(--color-on-surface-variant)]">
            aus {plural(data.mrr.subscriptions, "laufendem Abonnement", "laufenden Abonnements")}
          </p>

          <dl className="mt-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-5">
            <Figure
              value={String(data.trials.endingSoon.length)}
              label={`Testphasen enden in ${data.trials.windowDays} Tagen`}
              note={`${data.trials.running} laufen insgesamt`}
              href="#testphasen"
            />
            <Figure value={String(data.pastDue.length)} label="Zahlungen offen" href="#zahlungen" />
            <Figure
              value={String(data.signups.total)}
              label={`Neue Organisationen in ${data.signups.weeks.length} Wochen`}
              href="#anmeldungen"
            />
            <Figure
              value={String(churnThisMonth)}
              label={`Abgänge im ${data.periodLabel.split(" ")[0]}`}
              href="#abgaenge"
            />
            <Figure
              value={String(closed.length)}
              label="Buchungsseiten geschlossen"
              note={`von ${data.health.length}`}
              href="#restaurants"
            />
            <Figure value={String(data.overLimit.length)} label="Restaurants über dem Tariflimit" href="#tariflimit" />
            <Figure
              value={String(data.failedEvents.length)}
              label="Stripe-Ereignisse fehlgeschlagen"
              href="#stripe-ereignisse"
            />
            <Figure value={String(data.exempt.length)} label="Organisationen freigestellt" href="#freigestellt" />
          </dl>
        </div>

        <Revenue data={data} />
        <Trials data={data} now={now} />
        <PastDue data={data} now={now} />
        <Signups data={data} />
        <Churn data={data} />
        <Usage data={data} />
        <Health data={data} now={now} />
        <OverLimit data={data} />
        <FailedEvents data={data} />
        <Exempt data={data} />
      </div>
    </main>
  );
}

function Revenue({ data }: { data: Overview }) {
  const { mrr, packs } = data;
  return (
    <Section id="umsatz" title="Umsatz">
      <Lead>
        {mrr.subscriptions === 0 ? (
          <>Noch kein laufendes Abonnement.</>
        ) : (
          <>
            {fmtEur(mrr.cents)} im Monat: Tarife {fmtEur(mrr.planCents)}, Treueprogramm {fmtEur(mrr.addonCents)}
            {mrr.addonSubscriptions > 0 && <> ({plural(mrr.addonSubscriptions, "Abonnement", "Abonnements")})</>}.
          </>
        )}{" "}
        Gezählt werden Organisationen mit laufendem Abonnement, die aktiv sind oder deren Zahlung offen ist.
        Testphasen, freigestellte, pausierte und gekündigte Organisationen zählen nicht.
      </Lead>

      {mrr.subscriptions > 0 && (
        <Rows label="Umsatz nach Tarif" columns="minmax(0,1fr) 9rem 7rem 7rem" head={["Tarif", "Abonnements", "Preis", "Summe"]}>
          {mrr.byPlan.map((plan) => (
            <Row key={plan.id}>
              <Cell className="font-medium">{plan.name}</Cell>
              <Cell label="Abonnements">
                <Link href={`/platform/billing?filter=paying&plan=${plan.id}`} className={linkClass}>
                  {plan.subscriptions}
                </Link>
              </Cell>
              <Cell label="Preis">{fmtEur(plan.priceCents)}</Cell>
              <Cell label="Summe">{fmtEur(plan.cents)}</Cell>
            </Row>
          ))}
          <Row>
            <Cell className="font-medium">Treueprogramm</Cell>
            <Cell label="Abonnements">{mrr.addonSubscriptions}</Cell>
            <Cell label="Preis">{fmtEur(mrr.addonSubscriptions > 0 ? mrr.addonCents / mrr.addonSubscriptions : 0)}</Cell>
            <Cell label="Summe">{fmtEur(mrr.addonCents)}</Cell>
          </Row>
        </Rows>
      )}

      <Lead>
        Reservierungspakete sind Einmalumsätze und kein Teil des MRR. Im {data.periodLabel}:{" "}
        {packs.purchases === 0
          ? "kein Paket verkauft."
          : `${plural(packs.packs, "Paket", "Pakete")} verkauft (${packs.credits} Reservierungen, ${fmtEur(packs.cents)} zum Listenpreis von ${fmtEur(RESERVATION_PACK.priceCents)} je Paket).`}
      </Lead>
      <p className="text-sm">
        <Link href="/platform/billing?filter=paying" className={linkClass}>
          Alle zahlenden Organisationen
        </Link>
      </p>
    </Section>
  );
}

function Trials({ data, now }: { data: Overview; now: string }) {
  const { trials } = data;
  return (
    <Section id="testphasen" title="Testphasen">
      <Lead>
        {trials.endingSoon.length === 0
          ? `In den nächsten ${trials.windowDays} Tagen endet keine Testphase.`
          : `${plural(trials.endingSoon.length, "Testphase endet", "Testphasen enden")} in den nächsten ${trials.windowDays} Tagen.`}{" "}
        {trials.running === 0
          ? "Zurzeit läuft keine Testphase."
          : `Insgesamt ${trials.running === 1 ? "läuft 1 Testphase" : `laufen ${trials.running} Testphasen`}.`}{" "}
        <Link href="/platform/billing?filter=trialing" className={linkClass}>
          Alle Testphasen
        </Link>
      </Lead>
      {trials.endingSoon.length > 0 && (
        <Rows label="Testphasen, die bald enden" columns="minmax(0,1fr) 7rem 8rem 8rem" head={["Organisation", "Tarif", "Endet am", ""]}>
          {trials.endingSoon.map((t) => (
            <Row key={t.orgId}>
              <Cell>
                <OrgLink orgId={t.orgId} name={t.name} />
              </Cell>
              <Cell label="Tarif">{t.plan}</Cell>
              <Cell label="Endet am">{fmtDate(t.trialEndsAt)}</Cell>
              <Cell className="text-[var(--color-on-surface-variant)]">{fmtRelativeDay(t.trialEndsAt, now)}</Cell>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}

function PastDue({ data, now }: { data: Overview; now: string }) {
  return (
    <Section id="zahlungen" title="Offene Zahlungen">
      <Lead>
        {data.pastDue.length === 0
          ? "Keine Zahlung ist offen."
          : `Bei ${plural(data.pastDue.length, "Organisation", "Organisationen")} ist die letzte Abbuchung fehlgeschlagen. Der Betrieb läuft 14 Tage weiter, danach pausiert die Online-Buchung.`}
      </Lead>
      {data.pastDue.length > 0 && (
        <Rows
          label="Organisationen mit offener Zahlung"
          columns="minmax(0,1fr) 8rem minmax(0,14rem) 6rem"
          head={["Organisation", "Offen seit", "Online-Buchung pausiert am", "MRR"]}
        >
          {data.pastDue.map((p) => (
            <Row key={p.orgId}>
              <Cell>
                <OrgLink orgId={p.orgId} name={p.name} />
              </Cell>
              <Cell label="Offen seit">{fmtDate(p.pastDueSince)}</Cell>
              <Cell label="Online-Buchung pausiert am">
                {fmtDate(p.pausesAt)}{" "}
                <span className="text-[var(--color-on-surface-variant)]">({fmtRelativeDay(p.pausesAt, now)})</span>
              </Cell>
              <Cell label="MRR">{fmtEur(p.mrrCents)}</Cell>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}

function Signups({ data }: { data: Overview }) {
  const { signups } = data;
  const weeks = signups.weeks;
  return (
    <Section id="anmeldungen" title="Neue Organisationen">
      <Lead>
        {signups.total === 0
          ? `In den letzten ${weeks.length} Wochen ist keine Organisation dazugekommen.`
          : `${plural(signups.total, "neue Organisation", "neue Organisationen")} in den letzten ${weeks.length} Wochen, nach Kalenderwoche.`}
      </Lead>
      {signups.total > 0 && (
        <>
          <ColumnChart
            label="Neue Organisationen pro Kalenderwoche"
            unit={["neue Organisation", "neue Organisationen"]}
            series={[{ name: "Neue Organisationen", color: SERIES_PRIMARY }]}
            data={weeks.map((w) => ({
              key: w.weekStart,
              tick: String(w.isoWeek),
              title: `KW ${w.isoWeek}, ab ${fmtDay(w.weekStart)}`,
              values: [w.count],
            }))}
          />
          <p className="text-xs text-[var(--color-on-surface-variant)] -mt-2">Kalenderwoche</p>
          <Rows
            label="Neue Organisationen"
            columns="minmax(0,1fr) 8rem 5rem minmax(0,12rem)"
            head={["Organisation", "Angelegt am", "Woche", "Status"]}
          >
            {signups.organisations.map((o) => (
              <Row key={o.orgId}>
                <Cell>
                  <OrgLink orgId={o.orgId} name={o.name} />
                </Cell>
                <Cell label="Angelegt am">{fmtDate(o.createdAt)}</Cell>
                <Cell label="Woche">KW {weeks.find((w) => w.weekStart === o.weekStart)?.isoWeek}</Cell>
                <Cell label="Status">
                  {statusText({
                    status: o.status,
                    exempt: o.exempt,
                    cancelAtPeriodEnd: false,
                    pausedReason: null,
                    hasLiveSubscription: true,
                  })}
                </Cell>
              </Row>
            ))}
          </Rows>
        </>
      )}
    </Section>
  );
}

const MONTHS_SHORT = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

function Churn({ data }: { data: Overview }) {
  const { churn } = data;
  const total = churn.rows.length;
  const series = [
    { name: "Abonnement beendet oder gekündigt", color: SERIES_PRIMARY },
    { name: "Testphase ohne Abonnement beendet", color: SERIES_SECONDARY },
  ];
  return (
    <Section id="abgaenge" title="Abgänge">
      <Lead>
        {total === 0
          ? `In den letzten ${churn.months.length} Monaten gab es keine Kündigung und keine Testphase, die ohne Abonnement endete.`
          : `${plural(total, "Abgang", "Abgänge")} seit ${churn.months[0].label}, nach dem Monat, in dem das Abonnement oder die Testphase endet.`}{" "}
        Abgeleitet aus dem heutigen Stand der Organisationen: Wer gekündigt und später wieder gebucht hat,
        erscheint hier nicht.
      </Lead>
      {total > 0 && (
        <>
          <Legend series={series} />
          <ColumnChart
            label="Abgänge pro Monat"
            unit={["Abgang", "Abgänge"]}
            series={series}
            data={churn.months.map((m) => ({
              key: m.month,
              tick: MONTHS_SHORT[Number(m.month.slice(5, 7)) - 1],
              title: m.label,
              values: [m.cancelled, m.trialExpired],
            }))}
          />
          <Rows
            label="Abgänge"
            columns="minmax(0,1fr) 6rem minmax(0,16rem) 7rem"
            head={["Organisation", "Tarif", "Was", "Datum"]}
          >
            {churn.rows.map((r) => (
              <Row key={r.orgId}>
                <Cell>
                  <OrgLink orgId={r.orgId} name={r.name} />
                </Cell>
                <Cell label="Tarif">{r.plan}</Cell>
                <Cell>{churnKindText(r.kind)}</Cell>
                <Cell label="Datum">{fmtDate(r.at)}</Cell>
              </Row>
            ))}
          </Rows>
        </>
      )}
    </Section>
  );
}

function usageText(u: OrganisationUsage, packCredits: number): { text: string; tone: MeterTone } {
  if (!u.metered || u.quota == null) {
    const why =
      u.unmeteredReason === "exempt"
        ? "freigestellt, kein Kontingent"
        : u.unmeteredReason === "trial"
          ? "Testphase, kein Kontingent"
          : u.unmeteredReason === "paused"
            ? "pausiert, Online-Buchung geschlossen"
            : "unbegrenzt";
    return { text: `${plural(u.counted, "Online-Reservierung", "Online-Reservierungen")}, nicht gezählt (${why})`, tone: "normal" };
  }
  const parts = [`${u.used} von ${u.quota}`];
  if (u.packUsed > 0) parts.push(`${u.packUsed} aus Paketen`);
  if (u.graceUsed > 0) parts.push(`${u.graceUsed} von ${u.grace} Kulanz`);
  if (u.phase === "pack") parts.push(`Paketguthaben ${packCredits}`);
  if (u.phase === "grace" && u.graceUsed === 0) parts.push("Kontingent aufgebraucht, Kulanz beginnt");
  if (u.phase === "stopped") parts.push("Online-Buchung für diesen Monat geschlossen");
  return {
    text: parts.join(" · "),
    tone: u.phase === "stopped" ? "stopped" : u.phase === "grace" ? "warning" : "normal",
  };
}

function Usage({ data }: { data: Overview }) {
  const metered = data.usage.filter((u) => u.usage.metered).length;
  return (
    <Section id="nutzung" title={`Nutzung im ${data.periodLabel}`}>
      <Lead>
        Online-Reservierungen gegen das Monatskontingent, je Organisation.{" "}
        {data.usage.length === 0
          ? "Es gibt noch keine Organisation."
          : `${metered} von ${data.usage.length} Organisationen haben ein Kontingent; Max, Testphasen und freigestellte Organisationen werden nicht gezählt.`}
      </Lead>
      {data.usage.length > 0 && (
        <ul className="space-y-4">
          {data.usage.map((row) => {
            const { text, tone } = usageText(row.usage, row.packCredits);
            return (
              <li key={row.orgId} className="grid grid-cols-1 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] gap-x-6 gap-y-1 text-sm">
                <div className="min-w-0">
                  <OrgLink orgId={row.orgId} name={row.name} />
                  <span className="text-[var(--color-on-surface-variant)]"> · {row.plan}</span>
                </div>
                <div className="min-w-0">
                  {row.usage.metered && row.usage.quota != null && (
                    <div className="mb-1.5 max-w-[28rem]">
                      <UsageMeter
                        used={row.usage.used}
                        limit={row.usage.quota}
                        tone={tone}
                        label={`${row.name}: ${row.usage.used} von ${row.usage.quota} Reservierungen`}
                      />
                    </div>
                  )}
                  <p className="text-[var(--color-on-surface)]">{text}</p>
                  {row.restaurants.length > 1 && (
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
                      {row.restaurants.map((r) => `${r.name} ${r.counted}`).join(" · ")}
                    </p>
                  )}
                  {row.restaurants.length === 0 && (
                    <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">Kein Restaurant</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function Health({ data, now }: { data: Overview; now: string }) {
  const rows = [...data.health].sort((a, b) => Number(a.booking.open) - Number(b.booking.open));
  const closed = rows.filter((r) => !r.booking.open).length;
  return (
    <Section id="restaurants" title="Restaurants">
      <Lead>
        {rows.length === 0
          ? "Es gibt noch kein Restaurant."
          : closed === 0
            ? rows.length === 1
              ? "Die Buchungsseite ist offen."
              : `Alle ${rows.length} Buchungsseiten sind offen.`
            : `${closed} von ${rows.length} Buchungsseiten ${closed === 1 ? "ist" : "sind"} geschlossen. Geschlossene stehen oben.`}{" "}
        Aktiv heißt: jüngste Web-Anmeldung eines Teammitglieds oder jüngster Kontakt eines Geräts der Staff
        App, je nachdem, was später war.
      </Lead>
      {rows.length > 0 && (
        <Rows
          label="Zustand der Restaurants"
          columns="minmax(0,1.2fr) 10.5rem 10.5rem minmax(0,1.3fr)"
          head={["Restaurant", "Letzte Reservierung", "Team zuletzt aktiv", "Buchungsseite"]}
        >
          {rows.map((r) => (
            <Row key={r.id}>
              <Cell>
                <Link href={`/platform/restaurants/${r.id}`} className={cn(linkClass, "font-medium break-words")}>
                  {r.name}
                </Link>
                <span className="block text-xs text-[var(--color-on-surface-variant)] break-words">
                  {r.orgName ?? "ohne Organisation"}
                  {r.status !== "active" && ` · ${restaurantStatusText(r.status)}`}
                </span>
              </Cell>
              <Cell label="Letzte Reservierung">
                {r.lastReservationAt ? (
                  <>
                    {fmtDate(r.lastReservationAt)}
                    <span className="text-xs text-[var(--color-on-surface-variant)]">
                      {" "}
                      {fmtRelativeDay(r.lastReservationAt, now)}
                    </span>
                  </>
                ) : (
                  <span className="text-[var(--color-on-surface-variant)]">noch keine</span>
                )}
              </Cell>
              <Cell label="Team zuletzt aktiv">
                <TeamActivity web={r.lastStaffLoginAt} device={r.lastDeviceSeenAt} now={now} />
              </Cell>
              <Cell label="Buchungsseite">
                {r.booking.open ? (
                  "offen"
                ) : (
                  <>
                    <span className="font-medium">geschlossen</span>:{" "}
                    {r.booking.reasons.map((reason) => gateReasonText(reason, r.booking.pausedReason)).join(", ")}
                  </>
                )}
              </Cell>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}

/** The later of the last web login and the last contact of a staff-app device. */
function TeamActivity({ web, device, now }: { web: string | null; device: string | null; now: string }) {
  if (!web && !device) return <span className="text-[var(--color-on-surface-variant)]">noch nie</span>;
  const viaDevice = !!device && (!web || device > web);
  const at = viaDevice ? device : web;
  return (
    <>
      {fmtDate(at)}
      <span className="text-xs text-[var(--color-on-surface-variant)]">
        {" "}
        {fmtRelativeDay(at, now)}, {viaDevice ? "Staff App" : "Web"}
      </span>
    </>
  );
}

function OverLimit({ data }: { data: Overview }) {
  return (
    <Section id="tariflimit" title="Über dem Tariflimit">
      <Lead>
        {data.overLimit.length === 0
          ? "Kein Restaurant liegt über der Zahl, die der Tarif seiner Organisation erlaubt."
          : `${plural(data.overLimit.length, "Restaurant liegt", "Restaurants liegen")} über der Zahl, die der Tarif der Organisation erlaubt. Die Buchungsseite bleibt geschlossen, bis die Organisation in einen höheren Tarif wechselt.`}
      </Lead>
      {data.overLimit.length > 0 && (
        <Rows label="Restaurants über dem Tariflimit" columns="minmax(0,1fr) minmax(0,1fr)" head={["Restaurant", "Organisation"]}>
          {data.overLimit.map((r) => (
            <Row key={r.id}>
              <Cell>
                <Link href={`/platform/restaurants/${r.id}`} className={cn(linkClass, "font-medium")}>
                  {r.name}
                </Link>
              </Cell>
              <Cell label="Organisation">
                {r.orgId && r.orgName ? <OrgLink orgId={r.orgId} name={r.orgName} /> : "ohne Organisation"}
              </Cell>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}

function FailedEvents({ data }: { data: Overview }) {
  return (
    <Section id="stripe-ereignisse" title="Fehlgeschlagene Stripe-Ereignisse">
      <Lead>
        {data.failedEvents.length === 0 ? (
          "Alle Stripe-Ereignisse wurden verarbeitet."
        ) : (
          <>
            {plural(data.failedEvents.length, "Ereignis konnte", "Ereignisse konnten")} nicht verarbeitet werden.
            Erneut verarbeiten lassen sie sich auf der{" "}
            <Link href="/platform/billing#stripe-ereignisse" className={linkClass}>
              Billing-Seite
            </Link>
            .
          </>
        )}
      </Lead>
      {data.failedEvents.length > 0 && (
        <Rows
          label="Fehlgeschlagene Stripe-Ereignisse"
          columns="minmax(0,1.2fr) minmax(0,1fr) 9rem minmax(0,1.4fr)"
          head={["Ereignis", "Organisation", "Empfangen", "Fehler"]}
        >
          {data.failedEvents.map((e) => (
            <Row key={e.id}>
              <Cell>
                <span className="font-medium break-all">{e.type}</span>
                <span className="block text-xs text-[var(--color-on-surface-variant)] break-all">{e.id}</span>
              </Cell>
              <Cell label="Organisation">
                {e.orgId && e.orgName ? <OrgLink orgId={e.orgId} name={e.orgName} /> : "nicht zugeordnet"}
              </Cell>
              <Cell label="Empfangen">
                {fmtDateTime(e.receivedAt)}
                <span className="block text-xs text-[var(--color-on-surface-variant)]">
                  {plural(e.attempts, "Versuch", "Versuche")}
                </span>
              </Cell>
              <Cell label="Fehler" className="break-words">
                {e.error ?? "–"}
              </Cell>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}

function Exempt({ data }: { data: Overview }) {
  return (
    <Section id="freigestellt" title="Freigestellte Organisationen">
      <Lead>
        {data.exempt.length === 0
          ? "Keine Organisation ist von der Abrechnung freigestellt."
          : `${plural(data.exempt.length, "Organisation ist", "Organisationen sind")} freigestellt: keine Abbuchung, kein Kontingent, nie pausiert.`}
      </Lead>
      {data.exempt.length > 0 && (
        <Rows
          label="Freigestellte Organisationen"
          columns="minmax(0,1fr) 7rem 8rem minmax(0,10rem)"
          head={["Organisation", "Tarif", "Restaurants", ""]}
        >
          {data.exempt.map((o) => (
            <Row key={o.orgId}>
              <Cell>
                <OrgLink orgId={o.orgId} name={o.name} />
              </Cell>
              <Cell label="Tarif">{o.plan}</Cell>
              <Cell label="Restaurants">{o.restaurantCount}</Cell>
              <Cell className="text-[var(--color-on-surface-variant)]">
                {o.foundingPartner ? "Gründungspartner" : ""}
              </Cell>
            </Row>
          ))}
        </Rows>
      )}
    </Section>
  );
}
