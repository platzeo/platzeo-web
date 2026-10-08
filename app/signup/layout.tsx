import { marketingMetadata } from "@/components/marketing/site";
import { TRIAL_DAYS } from "@/lib/billing/plans";

// The page is a client component, so its title and description live here.
export const metadata = marketingMetadata({
  title: `${TRIAL_DAYS} Tage kostenlos testen | platzeo.de`,
  description: `Konto für Ihr Restaurant anlegen und platzeo.de ${TRIAL_DAYS} Tage kostenlos testen, ohne Kreditkarte und ohne Reservierungslimit.`,
  path: "/signup",
});

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children;
}
