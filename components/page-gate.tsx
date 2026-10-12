"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAccess } from "@/components/access-provider";
import { entryForPath, firstAdminPage, mayOpen } from "@/lib/permissions/navigation";

/**
 * Wraps the page area of the admin and platform shells. A page the signed-in
 * person may not use is replaced by a short notice, so nobody looks at a
 * screen whose every request is refused.
 */
export function PageGate({
  area,
  children,
}: {
  area: "admin" | "platform";
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { overview } = useAccess();

  const held = area === "admin" ? overview.permissions : overview.accountPermissions;
  const entry = entryForPath(pathname);
  const allowed = !entry || mayOpen(entry, held);
  const home = area === "admin" ? firstAdminPage(overview.permissions) : "/platform/settings";

  // Everybody lands on the dashboard after login. Somebody who may not see it
  // (accounting, for example) is taken to their first page instead.
  const redirectFromLanding = !allowed && pathname === "/admin/dashboard" && home !== pathname;
  useEffect(() => {
    if (redirectFromLanding) router.replace(home);
  }, [redirectFromLanding, home, router]);

  if (allowed) return <>{children}</>;
  if (redirectFromLanding) return null;

  return (
    <main className="flex-1 px-6 py-16 md:px-10">
      <div className="max-w-lg">
        <h1 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
          Kein Zugriff auf {entry?.label ?? "diese Seite"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          {area !== "admin"
            ? "Ihr Konto hat für diesen Bereich keine Berechtigung."
            : overview.via === "support" || overview.via === "impersonation"
              ? `Der Zugang als ${overview.roleLabel ?? "Plattform-Konto"} umfasst diesen Bereich in ${overview.restaurant?.name ?? "diesem Restaurant"} nicht.`
              : `Ihre Rolle${overview.roleLabel ? ` (${overview.roleLabel})` : ""} in ${overview.restaurant?.name ?? "diesem Restaurant"} umfasst diesen Bereich nicht. Wenn Sie ihn für Ihre Arbeit brauchen, kann die Inhaberin oder der Inhaber Ihre Rolle anpassen.`}
        </p>
        <Link
          href={home}
          className="mt-8 inline-flex h-10 pointer-coarse:h-11 items-center rounded-md gradient-primary px-4 text-sm font-medium text-white"
        >
          {area === "admin" ? "Zu meinem Bereich" : "Zu den Einstellungen"}
        </Link>
      </div>
    </main>
  );
}
