import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getGuestSession } from "@/lib/guest-auth";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { myLang } from "../_lib/lang";
import { LoginForm } from "./_form";

type Search = Promise<{ next?: string | string[] }>;

export default async function GuestLoginPage({ searchParams }: { searchParams: Search }) {
  // Somebody who is signed in has nothing to do here: on to where the login
  // would have led (guest pages only, as in the form).
  if (await getGuestSession()) {
    const raw = (await searchParams).next;
    const next = safeRedirectTarget(Array.isArray(raw) ? raw[0] : raw, "https://platzeo.invalid", {
      pathPrefix: "/my",
    });
    // Never back to this page or the sign-up: that would go round in circles.
    redirect(next && !/^\/my\/(login|signup)(\/|\?|#|$)/.test(next) ? next : "/my");
  }
  const lang = await myLang();
  return (
    <Suspense>
      <LoginForm lang={lang} />
    </Suspense>
  );
}
