"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "@/components/admin/settings-nav";
import { useAccess } from "@/components/access-provider";
import { accessRequest } from "@/components/admin/access/request";
import { FOCUS, InlineError, SectionTitle, formatDay, relativeDay } from "@/components/admin/access/ui";
import { CHANNEL_KINDS, CHANNEL_LABELS, type ChannelKind } from "@/lib/integrations/channels";
import { NEWSLETTER_KINDS, SERVICE_LABELS, TRACKING_KINDS, isNewsletterKind, type ServiceKind } from "@/lib/integrations/services";
import { newsletterText, statisticsText } from "@/lib/legal/service-sentences";
import { cn } from "@/lib/utils";
import { CalendarPanel } from "./calendar-panel";
import { ChannelPanel, channelError, type Channel } from "./channel-panel";
import { LinkPanel } from "./link-panel";
import { ServicePanel, type Service } from "./service-panel";
import { WebsitesPanel } from "./websites-panel";

type Application = { id: string; clientId: string; site?: string | null; host: string | null; assistant?: boolean; connectedAt: string };

type Overview = {
  calendar: { feed: { createdAt: string; lastReadAt: string | null } | null } | null;
  channels: { list: Channel[]; offered: ChannelKind[] } | null;
  webhooks: {
    active: number;
    total: number;
    failing: { name: string; lastError: string; lastStatusCode: number | null } | null;
  } | null;
  apiKeys: { active: number; lastUsedAt: string | null } | null;
  applications: Application[] | null;
  bookingPage: { active: boolean; url: string } | null;
  services: { list: Service[]; newsletterOffered: boolean; restaurantName: string; ownPrivacyNotice: boolean } | null;
};

type RowData = {
  id: string;
  name: string;
  about: string;
  /** null: not connected, which the button says already. */
  state: string | null;
  failed?: boolean;
  button: string;
  href?: string;
  external?: boolean;
  /** Neither href nor panel: a role that only looks. */
  panel?: React.ReactNode;
};

const since = (iso: string) => `Verbunden seit ${formatDay(iso)}`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const CHANNEL_ABOUT: Record<ChannelKind, string> = {
  slack: "Neue Reservierungen und Stornierungen in einem Slack-Kanal",
  teams: "Neue Reservierungen und Stornierungen in einem Teams-Kanal",
  telegram: "Neue Reservierungen und Stornierungen in einer Telegram-Gruppe",
};

const SERVICE_ABOUT: Record<ServiceKind, string> = {
  brevo: "Gäste melden sich beim Reservieren zu Ihrem Newsletter an",
  mailchimp: "Gäste melden sich beim Reservieren zu Ihrem Newsletter an",
  cleverreach: "Gäste melden sich beim Reservieren zu Ihrem Newsletter an",
  ga4: "Besuche und Reservierungen der Buchungsseite in Google Analytics",
  matomo: "Besuche und Reservierungen der Buchungsseite in Ihrem Matomo",
  meta: "Reservierungen aus Anzeigen bei Facebook und Instagram messen",
};

/** State of what several applications can be connected to. */
function appsState(apps: Application[]): string | null {
  if (apps.length === 0) return null;
  if (apps.length === 1) return since(apps[0].connectedAt);
  return `${apps.length} verbunden`;
}

export function ConnectionsPage() {
  const { can } = useAccess();
  const mayManage = can("webhooks.manage");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await accessRequest<Overview>("/api/admin/connections"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Verbindungen konnten nicht geladen werden.");
    }
  }, []);
  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  return (
    <SettingsShell active="connections" subtitle="Kalender, Website, Newsletter, Team und eigene Programme">
      <div className="max-w-4xl">
        {error && (
          <div className="mb-6">
            <InlineError message={error} />
            <Button variant="secondary" className={cn("mt-4", FOCUS)} onClick={() => void load()}>
              Erneut versuchen
            </Button>
          </div>
        )}
        {!data && !error && (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--color-outline)]" aria-label="Wird geladen" />
          </div>
        )}
        {data &&
          groupsOf(data, mayManage, load).map((group) => (
            <section key={group.title} aria-labelledby={`group-${group.title}`} className="mb-12 last:mb-0">
              <SectionTitle id={`group-${group.title}`}>{group.title}</SectionTitle>
              <ul className="mt-4 flex flex-col gap-5">
                {group.rows.map((row) => (
                  <ConnectionRow key={row.id} row={row} open={open === row.id} onToggle={() => setOpen(open === row.id ? null : row.id)} />
                ))}
              </ul>
            </section>
          ))}
      </div>
    </SettingsShell>
  );
}

function ConnectionRow({ row, open, onToggle }: { row: RowData; open: boolean; onToggle: () => void }) {
  const button = cn(
    "inline-flex h-9 items-center justify-center justify-self-start sm:w-full rounded-[6px] bg-[var(--color-surface-container-high)] px-4 text-sm font-medium text-[var(--color-on-surface)] transition-colors hover:bg-[var(--color-surface-container-highest)] cursor-pointer pointer-coarse:min-h-11 pointer-coarse:text-base",
    FOCUS,
  );
  const label = `${row.name}: ${row.button}`;
  return (
    <li data-testid={`connection-${row.id}`}>
      <div className="grid grid-cols-1 items-center gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_8.5rem]">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--color-on-surface)]">{row.name}</p>
          <p className="mt-0.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">{row.about}</p>
        </div>
        <p
          className={cn(
            "text-sm leading-relaxed empty:hidden sm:empty:block",
            row.failed ? "text-[var(--color-error)]" : "text-[var(--color-on-surface)]",
          )}
        >
          {row.state}
        </p>
        {row.href ? (
          <Link href={row.href} className={button} aria-label={label} {...(row.external ? { target: "_blank" } : {})}>
            {row.button}
          </Link>
        ) : (
          row.panel && <button type="button" className={button} aria-expanded={open} aria-label={open ? `${row.name}: Schließen` : label} onClick={onToggle}>
            {open ? "Schließen" : row.button}
          </button>
        )}
      </div>
      {open && row.panel}
    </li>
  );
}

function groupsOf(data: Overview, mayManage: boolean, reload: () => Promise<void>): { title: string; rows: RowData[] }[] {
  const groups: { title: string; rows: RowData[] }[] = [];
  const add = (title: string, rows: (RowData | null)[]) => {
    const present = rows.filter((r): r is RowData => r !== null);
    if (present.length > 0) groups.push({ title, rows: present });
  };

  const feed = data.calendar?.feed;
  add("Kalender", [
    data.calendar && {
      id: "calendar",
      name: "Kalender-Abo",
      about: "Reservierungen in Google Kalender, Outlook oder Apple Kalender",
      state: feed ? (feed.lastReadAt ? since(feed.createdAt) : "Eingerichtet, noch nicht abgerufen") : null,
      button: feed ? "Verwalten" : "Einrichten",
      panel: <CalendarPanel onChanged={reload} />,
    },
  ]);

  const wordpress = data.applications?.filter((a) => a.clientId === "wordpress-plugin") ?? [];
  add("Website", [
    data.bookingPage && {
      id: "widget",
      name: "Buchungs-Widget",
      about: "Das Reservierungsformular auf Ihrer eigenen Website",
      state: data.bookingPage.active ? null : "Die Buchungsseite ist ausgeschaltet",
      button: "Einbinden",
      href: "/admin/booking-page",
    },
    data.applications && {
      id: "wordpress",
      name: "WordPress",
      about: "Reservierungen und freie Zeiten auf Ihrer WordPress-Seite",
      state: appsState(wordpress),
      button: wordpress.length > 0 ? "Verwalten" : "Einrichten",
      href: wordpress.length > 0 ? "/admin/settings/connected-apps" : "/wordpress-plugin",
      external: wordpress.length === 0,
    },
    data.bookingPage && {
      id: "websites",
      name: "Andere Websites",
      about: "Wix, Squarespace, Jimdo, Webflow, Shopify, IONOS, Joomla und TYPO3",
      state: null,
      button: "Anleitungen",
      panel: <WebsitesPanel />,
    },
  ]);

  const url = data.bookingPage?.url;
  add("Google und Instagram", [
    url
      ? {
          id: "google-profile",
          name: "Google Unternehmensprofil",
          about: "Reservieren direkt aus der Google-Suche und Google Maps",
          state: null,
          button: "Link anzeigen",
          panel: (
            <LinkPanel
              title="Link für Google"
              url={url}
              steps="Suchen Sie bei Google nach Ihrem Restaurant, angemeldet mit dem Konto, das es verwaltet. Öffnen Sie „Buchung“, dann „Link hinzufügen“, und fügen Sie den Link ein. Mit „Bevorzugten Link festlegen“ steht er vor den Links anderer Anbieter."
            />
          ),
        }
      : null,
    url
      ? {
          id: "instagram",
          name: "Instagram",
          about: "Der Link zur Buchungsseite in Ihrem Profil",
          state: null,
          button: "Link anzeigen",
          panel: (
            <LinkPanel
              title="Link für Instagram"
              url={url}
              steps="Öffnen Sie in der Instagram-App Ihr Profil, dann „Profil bearbeiten“, „Links“, „Externen Link hinzufügen“. Als Titel passt „Tisch reservieren“."
            />
          ),
        }
      : null,
  ]);

  const serviceRow = (kind: ServiceKind): RowData | null => {
    const service = data.services?.list.find((s) => s.kind === kind) ?? null;
    if (!mayManage && !service) return null;
    const name = data.services?.restaurantName ?? "";
    const privacyText = isNewsletterKind(kind) ? newsletterText(kind, name) : statisticsText([kind], name, "de");
    return {
      id: kind,
      name: SERVICE_LABELS[kind],
      about: SERVICE_ABOUT[kind],
      state: service ? (service.lastError ? `Letzter Fehler: ${service.lastError}` : since(service.createdAt)) : null,
      failed: !!service?.lastError,
      button: service ? "Verwalten" : "Einrichten",
      panel: mayManage ? (
        <ServicePanel
          key={service?.createdAt ?? "new"}
          kind={kind}
          service={service}
          privacyText={data.services?.ownPrivacyNotice ? privacyText : null}
          onChanged={reload}
        />
      ) : undefined,
    };
  };
  if (data.services) {
    // One newsletter service at a time: the others are gone once one is connected.
    const connected = NEWSLETTER_KINDS.filter((kind) => data.services?.list.some((s) => s.kind === kind));
    if (data.services.newsletterOffered) add("Newsletter", (connected.length > 0 ? connected : NEWSLETTER_KINDS).map(serviceRow));
    add("Statistik", TRACKING_KINDS.map(serviceRow));
  }

  add(
    "Team",
    CHANNEL_KINDS.map((kind) => {
      if (!data.channels) return null;
      const list = data.channels.list.filter((c) => c.kind === kind);
      if (!data.channels.offered.includes(kind) && list.length === 0) return null;
      if (list.length === 0 && !mayManage) return null;
      const failing = list.find((c) => c.lastError);
      const error = failing ? channelError(failing) : null;
      return {
        id: kind,
        name: CHANNEL_LABELS[kind],
        about: CHANNEL_ABOUT[kind],
        state: error
          ? `Letzter Fehler: ${error}`
          : list.length === 0
            ? null
            : list.length > 1
              ? `${list.length} Kanäle verbunden`
              : list[0].waiting
                ? "Wartet auf die Gruppe"
                : since(list[0].createdAt),
        failed: error !== null,
        button: list.length > 0 ? "Verwalten" : "Einrichten",
        panel: (
          <ChannelPanel key={list.map((c) => c.id).join()} kind={kind} channels={list} mayManage={mayManage} onChanged={reload} />
        ),
      };
    }),
  );

  const assistants = data.applications?.filter((a) => a.assistant) ?? [];
  add("Automatisierung", [
    data.applications && {
      id: "assistant",
      name: "KI-Assistent",
      about: "Restaurant und Reservierungen in Claude, ChatGPT und anderen verwalten",
      state: appsState(assistants),
      button: assistants.length > 0 ? "Verwalten" : "Einrichten",
      href: "/admin/settings/connected-apps",
    },
  ]);

  const failing = data.webhooks?.failing;
  const reason = failing ? channelError(failing) : null;
  add("Für Entwickler", [
    data.apiKeys && {
      id: "api-keys",
      name: "API-Schlüssel",
      about: "Zugang für eigene Programme",
      state:
        data.apiKeys.active > 0
          ? `${count(data.apiKeys.active, "Schlüssel", "Schlüssel")}, zuletzt verwendet: ${relativeDay(data.apiKeys.lastUsedAt)}`
          : null,
      button: "Verwalten",
      href: "/admin/settings/api-keys",
    },
    data.webhooks && {
      id: "webhooks",
      name: "Webhooks",
      about: "Ereignisse an eigene Adressen senden",
      state: failing && reason ? `Letzter Fehler: ${reason}` : data.webhooks.active > 0 ? `${data.webhooks.active} aktiv` : null,
      failed: !!failing,
      button: "Verwalten",
      href: "/admin/webhooks",
    },
    data.applications && {
      id: "applications",
      name: "Verbundene Anwendungen",
      about: "Websites und Programme, denen jemand aus dem Team Zugriff gegeben hat",
      state: data.applications.length > 0 ? count(data.applications.length, "Anwendung", "Anwendungen") : null,
      button: "Ansehen",
      href: "/admin/settings/connected-apps",
    },
  ]);
  return groups;
}
