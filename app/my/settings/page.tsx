import { redirect } from "next/navigation";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { guestAccounts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { SettingsForm } from "./_form";

export default async function SettingsPage() {
  const user = await getGuestSession();
  if (!user) redirect("/my/login?next=/my/settings");

  const [account] = await db
    .select({
      firstName: guestAccounts.firstName,
      lastName: guestAccounts.lastName,
      email: guestAccounts.email,
      phone: guestAccounts.phone,
    })
    .from(guestAccounts)
    .where(eq(guestAccounts.id, user.id))
    .limit(1);

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-8">
      <h1 className="text-2xl font-display font-semibold mb-1">Einstellungen</h1>
      <p className="text-sm text-[var(--color-outline)] mb-8">
        Verwalte deine Kontodaten.
      </p>
      <SettingsForm account={account} />
    </div>
  );
}
