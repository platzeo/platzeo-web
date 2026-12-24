import { redirect } from "next/navigation";
import { marketingMetadata } from "@/components/marketing/site";
import { checkSession } from "@/lib/permissions/identity";
import { twoFactorKey } from "@/lib/two-factor/key";
import { hasOwnPassword } from "@/lib/two-factor/own-account";
import { RequiredSetup } from "./required-setup";

export const metadata = marketingMetadata({
  title: "Zwei-Faktor-Anmeldung einrichten | platzeo.de",
  description: "Zweiten Schritt für die Anmeldung bei platzeo.de einrichten.",
  path: "/login/two-factor",
  index: false,
});

/**
 * The one page a signed-in person reaches while their account must have a
 * two-factor login and has none (lib/permissions/identity.ts). Everybody
 * else is sent to /login, which leads a session on to its start page.
 */
export default async function TwoFactorSetupPage() {
  const session = await checkSession();
  if (session.state !== "setup") redirect("/login");
  return (
    <RequiredSetup
      requiredBy={session.requiredBy}
      available={twoFactorKey() !== null}
      account={{ email: session.user.email, hasPassword: await hasOwnPassword(session.user.id) }}
    />
  );
}
