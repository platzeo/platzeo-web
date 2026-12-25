"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { GateClosedReason } from "@/lib/billing/gate";
import { FOUNDING_PARTNER_DISCOUNT, RESERVATION_PACK } from "@/lib/billing/plans";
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
      <header className="px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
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

const muted = "text-[var(--color-on-surface-variant)]";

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

function RestaurantLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/platform/restaurants/${id}`} className={cn(linkClass, "font-medium break-words")}>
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
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 min-w-0">
      <h2 id={`${id}-title`} className="font-display text-base font-semibold text-[var(--color-on-surface)]">
        {title}
      </h2>
      <div className="mt-2 space-y-4">{children}</div>
    </section>
  );
}

function Lead({ children }: { children: React.ReactNode }) {
  return <p className={cn("text-sm max-w-[70ch]", muted)}>{children}</p>;
}

/** Small print under a table: definitions that the table alone does not say. */
function Note({ children }: { children: React.ReactNode }) {
  return <p className={cn("text-xs max-w-[80ch] -mt-2", muted)}>{children}</p>;
}

function Figure({
  value,
  label,
  note,
  href,
  lead,
}: {
  value: string;
  label: string;
  note?: string;
  href: string;
  /** The first figure: set larger than the rest. */
  lead?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className={cn("text-xs", muted)}>{label}</dt>
      <dd className="mt-0.5">
        <Link
          href={href}
          className={cn(
            "font-display font-semibold tabular-nums text-[var(--color-on-surface)] hover:text-[var(--color-primary)] hover:underline underline-offset-4",
            lead ? "text-3xl" : "text-2xl",
          )}
        >
          {value}
        </Link>
        {note && <span className={cn("block text-xs mt-0.5", muted)}>{note}</span>}
      </dd>
    </div>
  );
}

/** A date with how far it is from today next to it. */
function When({ at, now }: { at: string | null; now: string }) {
  if (!at) return <span className={muted}>–</span>;
  return (
    <>
      {fmtDate(at)}
      <span className={cn("text-xs", muted)}> {fmtRelativeDay(at, now)}</span>
    </>
  );
}

/** The first `cap` items, and a button that shows the rest. */
function useCapped<T>(items: T[], cap: number): [T[], React.ReactNode] {
  const [all, setAll] = useState(false);
  if (all || items.length <= cap) return [items, null];
  return [
    items.slice(0, cap),
    <button key="more" type="button" onClick={() => setAll(true)} className={cn(linkClass, "text-sm pointer-coarse:min-h-11")}>
      Alle {items.length} anzeigen
    </button>,
  ];
}

// ── Content ──────────────────────────────────────────────────────────

function Content({ data }: { data: Overview }) {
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

  const showRevenue = data.mrr.subscriptions > 0 || data.packs.purchases > 0;

  return (
    <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-[1100px] space-y-10 sm:space-y-12">
        <KeyFigures data={data} />
        <Todo data={data} />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-12 gap-y-10">
          <Signups data={data} />
          <Churn data={data} />
        </div>
        {showRevenue && <Revenue data={data} />}
        <Usage data={data} />
        <Health data={data} />
      </div>
    </main>
  );
}

function KeyFigures({ data }: { data: Overview }) {
  const { mrr, trials, signups, churn } = data;
  return (
    <dl className="flex flex-wrap items-baseline gap-x-12 gap-y-5">
      <Figure
        lead
        value={fmtEur(mrr.cents)}
        label="Monatlicher Umsatz (MRR)"
        note={`aus ${plural(mrr.subscriptions, "Abonnement", "Abonnements")}`}
        href="/platform/billing?filter=paying"
      />
      <Figure
        value={String(trials.running)}
        label="Testphasen"
        note={trials.endingSoon.length > 0 ? `${trials.endingSoon.length} enden in ${trials.windowDays} Tagen` : undefined}
        href="/platform/billing?filter=trialing"
      />
      <Figure
        value={String(signups.total)}
        label={`Neu in ${signups.weeks.length} Wochen`}
        href="#anmeldungen"
      />
      <Figure
        value={String(churn.rows.length)}
        label={`Abgänge in ${churn.months.length} Monaten`}
        href="#abgaenge"
      />
      <Figure value={String(data.exempt.length)} label="Freigestellt" href="/platform/billing?filter=exempt" />
    </dl>
  );
}

type TodoTone = "error" | "warning" | "normal";

interface TodoItem {
  key: string;
  tone: TodoTone;
  subject: React.ReactNode;
  what: React.ReactNode;
  detail?: React.ReactNode;
  when?: React.ReactNode;
}

const TONE: Record<TodoTone, string> = {
  error: "text-[var(--color-error)]",
  warning: "text-[var(--color-status-pending)]",
  normal: "text-[var(--color-on-surface)]",
};

/** Closed for a reason the restaurant or its setup explains: nothing for the platform to do. */
const EXPECTED_CLOSURE = new Set<GateClosedReason>(["archived", "setup", "restaurant_off"]);

/** Rows per group before "show more". */
const TODO_CAP = 5;

/**
 * Everything that wants a look, most urgent first: failed Stripe events,
 * open payments, booking pages closed by billing or the platform, trials
 * about to end. Restaurants over the plan limit are closed booking pages
 * with that reason.
 */
function Todo({ data }: { data: Overview }) {
  const now = data.generatedAt;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const groups: { key: string; more: string[]; items: TodoItem[] }[] = [
    {
      key: "events",
      more: ["weiteres Ereignis", "weitere Ereignisse"],
      items: data.failedEvents.map<TodoItem>((e) => ({
        key: `event-${e.id}`,
        tone: "error",
        subject:
          e.orgId && e.orgName ? <OrgLink orgId={e.orgId} name={e.orgName} /> : <span className={muted}>nicht zugeordnet</span>,
        what: "Stripe-Ereignis fehlgeschlagen",
        detail: (
          <>
            <span className="break-all">{e.type}</span>, {plural(e.attempts, "Versuch", "Versuche")}
            {e.error && <>: {e.error}</>}
            <span className="block break-all">{e.id}</span>
            <Link href="/platform/billing#stripe-ereignisse" className={linkClass}>
              Auf der Billing-Seite erneut verarbeiten
            </Link>
          </>
        ),
        when: <When at={e.receivedAt} now={now} />,
      })),
    },
    {
      key: "due",
      more: ["weitere offene Zahlung", "weitere offene Zahlungen"],
      items: data.pastDue.map<TodoItem>((p) => ({
        key: `due-${p.orgId}`,
        tone: "error",
        subject: <OrgLink orgId={p.orgId} name={p.name} />,
        what: `Zahlung offen seit ${fmtDate(p.pastDueSince)}`,
        detail: `${fmtEur(p.mrrCents)} im Monat. Online-Buchung pausiert am ${fmtDate(p.pausesAt)}.`,
        when: <When at={p.pausesAt} now={now} />,
      })),
    },
    {
      key: "closed",
      more: ["weitere Buchungsseite", "weitere Buchungsseiten"],
      items: data.health
        .filter((r) => !r.booking.open && r.booking.reasons.some((reason) => !EXPECTED_CLOSURE.has(reason)))
        .map<TodoItem>((r) => ({
          key: `closed-${r.id}`,
          tone: "warning",
          subject: (
            <>
              <RestaurantLink id={r.id} name={r.name} />
              <span className={cn("block text-xs break-words", muted)}>{r.orgName ?? "ohne Organisation"}</span>
            </>
          ),
          what: "Buchungsseite geschlossen",
          detail: r.booking.reasons.map((reason) => gateReasonText(reason, r.booking.pausedReason)).join(", "),
        })),
    },
    {
      key: "trials",
      more: ["weitere Testphase", "weitere Testphasen"],
      items: data.trials.endingSoon.map<TodoItem>((t) => ({
        key: `trial-${t.orgId}`,
        tone: "normal",
        subject: <OrgLink orgId={t.orgId} name={t.name} />,
        what: "Testphase endet",
        detail: `Tarif ${t.plan}`,
        when: <When at={t.trialEndsAt} now={now} />,
      })),
    },
  ].filter((g) => g.items.length > 0);

  return (
    <Section id="zu-tun" title="Zu tun">
      {groups.length === 0 ? (
        <Lead>
          Nichts offen: keine fehlgeschlagene Zahlung, kein fehlgeschlagenes Stripe-Ereignis, keine von der
          Abrechnung oder Plattform geschlossene Buchungsseite und keine Testphase, die in den nächsten{" "}
          {data.trials.windowDays} Tagen endet.
        </Lead>
      ) : (
        <Rows label="Zu tun" columns="minmax(0,1fr) minmax(0,1.6fr) 10rem" head={["Betrifft", "Was", "Datum"]}>
          {groups.map((group) => {
            const hidden = open[group.key] ? 0 : Math.max(0, group.items.length - TODO_CAP);
            return (
              <Fragment key={group.key}>
                {group.items.slice(0, group.items.length - hidden).map((item) => (
                  <Row key={item.key}>
                    <Cell>{item.subject}</Cell>
                    <Cell>
                      <span className={cn("font-medium", TONE[item.tone])}>{item.what}</span>
                      {item.detail && <span className={cn("block text-xs mt-0.5 break-words", muted)}>{item.detail}</span>}
                    </Cell>
                    {item.when ? <Cell label="Datum">{item.when}</Cell> : <Cell>{null}</Cell>}
                  </Row>
                ))}
                {hidden > 0 && (
                  <div className="px-2 py-2">
                    <button
                      type="button"
                      onClick={() => setOpen((o) => ({ ...o, [group.key]: true }))}
                      className={cn(linkClass, "text-sm pointer-coarse:min-h-11")}
                    >
                      {plural(hidden, group.more[0], group.more[1])} anzeigen
                    </button>
                  </div>
                )}
              </Fragment>
            );
          })}
        </Rows>
      )}
    </Section>
  );
}

function Revenue({ data }: { data: Overview }) {
  const { mrr, packs } = data;
  return (
    <Section id="umsatz" title="Umsatz nach Tarif">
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
      <Note>
        Gezählt werden laufende Abonnements, aktiv oder mit offener Zahlung; Testphasen, freigestellte, pausierte
        und gekündigte Organisationen nicht. Der Tarif eines Gründungspartners zählt mit {FOUNDING_PARTNER_DISCOUNT}{" "}
        Rabatt
        {mrr.foundingPartners > 0 ? ` (derzeit ${plural(mrr.foundingPartners, "Abonnement", "Abonnements")})` : ""}, das
        Treueprogramm zum vollen Preis; die Spalte Preis nennt den Listenpreis. Reservierungspakete sind
        Einmalumsätze und kein Teil des MRR. Im{" "}
        {data.periodLabel}:{" "}
        {packs.purchases === 0
          ? "kein Paket verkauft."
          : `${plural(packs.packs, "Paket", "Pakete")} verkauft (${packs.credits} Reservierungen, ${fmtEur(packs.cents)} zum Listenpreis von ${fmtEur(RESERVATION_PACK.priceCents)} je Paket).`}
      </Note>
    </Section>
  );
}

function Signups({ data }: { data: Overview }) {
  const { signups } = data;
  const weeks = signups.weeks;
  const [organisations, more] = useCapped(signups.organisations, 8);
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
          <ul aria-label="Neue Organisationen" className="space-y-1.5 text-sm">
            {organisations.map((o) => (
              <li key={o.orgId}>
                {o.deleted ? <span className="font-medium">{o.name}</span> : <OrgLink orgId={o.orgId} name={o.name} />}
                <span className={muted}>
                  {" "}
                  · {fmtDate(o.createdAt)} ·{" "}
                  {o.status === null
                    ? "gelöscht"
                    : statusText({
                        status: o.status,
                        exempt: o.exempt,
                        cancelAtPeriodEnd: false,
                        pausedReason: null,
                        hasLiveSubscription: true,
                      })}
                </span>
              </li>
            ))}
          </ul>
          {more}
          <Note>{signupSource(data.statusLog.since)}</Note>
        </>
      )}
    </Section>
  );
}

/** Where the sign-ups come from, in plain words (BU-016). */
function signupSource(since: string | null): string {
  if (!since) {
    return "Gezählt nach dem Tag, an dem die Organisation angelegt wurde. Organisationen, die inzwischen gelöscht sind, fehlen.";
  }
  return `Seit ${fmtDate(since)} hält ein Protokoll jede Anmeldung fest; ab da zählen auch Organisationen, die später gelöscht wurden. Für die Zeit davor zählt der Tag, an dem die Organisation angelegt wurde, und gelöschte Organisationen fehlen.`;
}

/** Where the churn comes from, in plain words (BU-016). */
function churnSource(since: string | null): string {
  const before =
    "nur der heutige Stand jeder Organisation bekannt: ihre letzte Pause oder ihr Ende. Wer gekündigt und später wieder gebucht hat, erscheint dort nicht, gelöschte Organisationen auch nicht.";
  if (!since) return `Noch ohne Protokoll: Für alle Monate ist ${before}`;
  return `Seit ${fmtDate(since)} hält ein Protokoll jede Pause und jedes Ende eines Abonnements fest, auch wenn die Organisation später wieder gebucht hat oder gelöscht wurde. Für die Zeit davor ist ${before} Kündigungen zum Ende der bezahlten Zeit kommen immer aus dem heutigen Stand.`;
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
          : `${plural(total, "Abgang", "Abgänge")} seit ${churn.months[0].label}, nach dem Monat, in dem das Abonnement oder die Testphase endet.`}
      </Lead>
      {total > 0 && (
        <>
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
          <Legend series={series} />
          <ul aria-label="Abgänge" className="space-y-1.5 text-sm">
            {churn.rows.map((r) => (
              <li key={`${r.orgId}-${r.kind}-${r.at}`}>
                {r.deleted ? <span className="font-medium">{r.name}</span> : <OrgLink orgId={r.orgId} name={r.name} />}
                <span className={muted}>
                  {" "}
                  · {churnKindText(r.kind)} am {fmtDate(r.at)}
                  {r.plan ? ` · ${r.plan}` : ""}
                </span>
              </li>
            ))}
          </ul>
          <Note>{churnSource(data.statusLog.since)}</Note>
        </>
      )}
    </Section>
  );
}

function usageText(u: OrganisationUsage, packCredits: number): { text: string; tone: MeterTone } {
  if (!u.metered || u.quota == null) {
    const why =
      u.unmeteredReason === "exempt"
        ? "freigestellt"
        : u.unmeteredReason === "trial"
          ? "Testphase"
          : u.unmeteredReason === "paused"
            ? "pausiert, Online-Buchung geschlossen"
            : "unbegrenzt";
    return { text: `${u.counted}, nicht gezählt (${why})`, tone: "normal" };
  }
  const parts = [`${u.used} von ${u.quota}`];
  if (u.packUsed > 0) parts.push(`${u.packUsed} aus Paketen`);
  if (u.phase === "pack") parts.push(`Paketguthaben ${packCredits}`);
  if (u.phase === "over" && u.monthsOver === 1) parts.push("schon im Vormonat über dem Limit");
  if (u.phase === "grace") parts.push(`noch ${u.graceLeft} aus Kulanz`);
  if (u.phase === "stopped") parts.push("Online-Buchung für diesen Monat geschlossen");
  return {
    text: parts.join(" · "),
    tone: u.phase === "stopped" ? "stopped" : u.phase === "over" || u.phase === "grace" ? "warning" : "normal",
  };
}

function Usage({ data }: { data: Overview }) {
  // Organisations with a quota first, fullest on top.
  const rows = [...data.usage].sort(
    (a, b) => Number(b.usage.metered) - Number(a.usage.metered) || b.usage.share - a.usage.share,
  );
  const [shown, more] = useCapped(rows, 10);
  return (
    <Section id="nutzung" title={`Nutzung im ${data.periodLabel}`}>
      {rows.length === 0 ? (
        <Lead>Es gibt noch keine Organisation.</Lead>
      ) : (
        <>
          <Rows
            label="Nutzung"
            columns="minmax(0,1fr) 7rem minmax(0,1.6fr)"
            head={["Organisation", "Tarif", "Online-Reservierungen"]}
          >
            {shown.map((row) => {
              const { text, tone } = usageText(row.usage, row.packCredits);
              const metered = row.usage.metered && row.usage.quota != null;
              return (
                <Row key={row.orgId}>
                  <Cell>
                    <OrgLink orgId={row.orgId} name={row.name} />
                  </Cell>
                  <Cell label="Tarif">{row.plan}</Cell>
                  <Cell label="Online-Reservierungen">
                    {metered && (
                      <span className="block my-1.5 max-w-[20rem]">
                        <UsageMeter
                          used={row.usage.used}
                          limit={row.usage.quota!}
                          tone={tone}
                          label={`${row.name}: ${row.usage.used} von ${row.usage.quota} Reservierungen`}
                        />
                      </span>
                    )}
                    <span className={metered ? undefined : muted}>{text}</span>
                    {row.restaurants.length > 1 && (
                      <span className={cn("block text-xs mt-0.5", muted)}>
                        {row.restaurants.map((r) => `${r.name} ${r.counted}`).join(" · ")}
                      </span>
                    )}
                    {row.restaurants.length === 0 && (
                      <span className={cn("block text-xs mt-0.5", muted)}>Kein Restaurant</span>
                    )}
                  </Cell>
                </Row>
              );
            })}
          </Rows>
          {more}
          <Note>Max, Testphasen und freigestellte Organisationen haben kein Kontingent; ihre Reservierungen werden nur angezeigt.</Note>
        </>
      )}
    </Section>
  );
}

function Health({ data }: { data: Overview }) {
  const now = data.generatedAt;
  const rows = data.health;
  const [shown, more] = useCapped(rows, 10);
  return (
    <Section id="restaurants" title="Restaurants">
      {rows.length === 0 ? (
        <Lead>Es gibt noch kein Restaurant.</Lead>
      ) : (
        <>
          <Rows
            label="Zustand der Restaurants"
            columns="minmax(0,1.2fr) 10.5rem 10.5rem minmax(0,1.3fr)"
            head={["Restaurant", "Letzte Reservierung", "Team zuletzt aktiv", "Buchungsseite"]}
          >
            {shown.map((r) => (
              <Row key={r.id}>
                <Cell>
                  <RestaurantLink id={r.id} name={r.name} />
                  <span className={cn("block text-xs break-words", muted)}>
                    {r.orgName ?? "ohne Organisation"}
                    {r.status !== "active" && ` · ${restaurantStatusText(r.status)}`}
                  </span>
                </Cell>
                <Cell label="Letzte Reservierung">
                  {r.lastReservationAt ? <When at={r.lastReservationAt} now={now} /> : <span className={muted}>noch keine</span>}
                </Cell>
                <Cell label="Team zuletzt aktiv">
                  <TeamActivity web={r.lastStaffLoginAt} device={r.lastDeviceSeenAt} now={now} />
                </Cell>
                <Cell label="Buchungsseite">
                  {r.booking.open ? (
                    <span className={muted}>offen</span>
                  ) : (
                    <>
                      <span className={cn("font-medium", TONE.warning)}>geschlossen</span>:{" "}
                      {r.booking.reasons.map((reason) => gateReasonText(reason, r.booking.pausedReason)).join(", ")}
                    </>
                  )}
                </Cell>
              </Row>
            ))}
          </Rows>
          {more}
          <Note>
            Team zuletzt aktiv: jüngste Web-Anmeldung eines Teammitglieds oder jüngster Kontakt eines Geräts der
            Team-App, je nachdem, was später war.
          </Note>
        </>
      )}
    </Section>
  );
}

/** The later of the last web login and the last contact of a staff-app device. */
function TeamActivity({ web, device, now }: { web: string | null; device: string | null; now: string }) {
  if (!web && !device) return <span className={muted}>noch nie</span>;
  const viaDevice = !!device && (!web || device > web);
  const at = viaDevice ? device : web;
  return (
    <>
      {fmtDate(at)}
      <span className={cn("text-xs", muted)}>
        {" "}
        {fmtRelativeDay(at, now)}, {viaDevice ? "Team-App" : "Web"}
      </span>
    </>
  );
}
