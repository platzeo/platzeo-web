"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * Brings the header and the bottom bar back in step when a session ended
 * while the guest pages were open (signed out or password changed on another
 * device, session expired). The next tap makes the page redirect to the
 * sign-in form, but that is a navigation inside /my, which keeps the layout
 * as it was rendered for the signed-in guest. Asking the server again renders
 * it for what the cookie is worth now.
 */
export function ShellSync({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (signedIn && pathname === "/my/login") router.refresh();
  }, [signedIn, pathname, router]);
  return null;
}
