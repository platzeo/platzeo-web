import { PlanFinder } from "@/components/marketing/plan-finder";
import { marketingMetadata } from "@/components/marketing/site";
import { TRIAL_DAYS } from "@/lib/billing/plans";

export const metadata = marketingMetadata({
  title: "Tarif-Finder: welcher Tarif passt zu Ihnen? | platzeo.de",
  description: `Fünf kurze Fragen zu Ihrem Restaurant, danach wissen Sie, welcher Tarif passt und was er kostet. ${TRIAL_DAYS} Tage kostenlos testen, ohne Kreditkarte.`,
  path: "/tarif-finder",
});

// The answers are in the address bar. Reading them here renders the page on
// request, so the first paint already shows the right question.
export default async function TarifFinderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await searchParams;
  return <PlanFinder />;
}
