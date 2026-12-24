"use client";

import { useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import { TwoFactorSetup } from "@/components/account/two-factor-setup";
import { AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { goToStartPage, safeClientCallback } from "@/lib/sign-in-client";

const WHY = {
  platform: "Für Plattform-Admins ist ein zweiter Schritt bei der Anmeldung Pflicht.",
  organisation: "Ihre Organisation verlangt einen zweiten Schritt bei der Anmeldung.",
} as const;

export function RequiredSetup({
  requiredBy,
  available,
  account,
}: {
  requiredBy: keyof typeof WHY;
  available: boolean;
  account: { email: string; hasPassword: boolean };
}) {
  const searchParams = useSearchParams();
  return (
    <AuthShell title="Zwei-Faktor-Anmeldung einrichten" intro={WHY[requiredBy]}>
      {available ? (
        <TwoFactorSetup
          loginPage
          account={account}
          onDone={() => goToStartPage(safeClientCallback(searchParams.get("callbackUrl")) ?? undefined)}
        />
      ) : (
        <AuthMessage>
          Die Einrichtung ist im Moment nicht möglich
          {requiredBy === "platform"
            ? ": Auf dem Server fehlt der Schlüssel TWO_FACTOR_KEY."
            : ". Bitte schreiben Sie an support@platzeo.de."}
        </AuthMessage>
      )}
      <button
        type="button"
        onClick={() => void signOut({ callbackUrl: "/login" })}
        className={`${authLinkClass} mt-6 cursor-pointer`}
      >
        Abmelden
      </button>
    </AuthShell>
  );
}
