import {
  ArrowLink,
  MarketingPageShell,
  PageHeader,
  Section,
  textLinkClass,
} from "@/components/marketing/page-shell";
import { marketingMetadata } from "@/components/marketing/site";
import { StatusCheck } from "@/components/marketing/status-check";

export const metadata = marketingMetadata({
  title: "Status: ist platzeo.de erreichbar?",
  description:
    "Diese Seite fragt bei jedem Aufruf ab, ob der Server und die Datenbank von platzeo.de antworten.",
  path: "/status",
});

export default function StatusPage() {
  return (
    <MarketingPageShell>
      <PageHeader
        title="Systemstatus"
        subtitle="Diese Seite fragt bei jedem Aufruf ab, ob der Server und die Datenbank von platzeo.de antworten, und wiederholt die Abfrage jede Minute."
      />

      <section className="marketing-gutter pb-[72px] lg:pb-32">
        <StatusCheck />
      </section>

      <Section tinted title="Was diese Seite nicht zeigt">
        <div className="flex max-w-[720px] flex-col items-start gap-4 lg:text-lg">
          <p>
            Eine Chronik vergangener Störungen und eine Übersicht einzelner
            Dienste gibt es hier nicht. Bei Störungen informieren wir
            betroffene Kunden direkt per E-Mail.
          </p>
          <p>
            Etwas funktioniert nicht, obwohl diese Seite keine Störung meldet?
            Schreiben Sie uns an{" "}
            <a href="mailto:support@platzeo.de" className={textLinkClass}>
              support@platzeo.de
            </a>
            .
          </p>
          <ArrowLink href="/support">Zum Support</ArrowLink>
        </div>
      </Section>
    </MarketingPageShell>
  );
}
