import type { Metadata } from "next";
import { headers } from "next/headers";
import { guestAccountLangFromHeader, guestResetStrings } from "@/lib/guest-account-texts";
import { ForgotPasswordForm } from "./_form";

export async function generateMetadata(): Promise<Metadata> {
  const lang = guestAccountLangFromHeader((await headers()).get("accept-language"));
  return { title: `${guestResetStrings(lang).forgotTitle} – platzeo`, robots: { index: false, follow: false } };
}

/** Guest account: ask for a link to set a new password. Open without a login. */
export default async function GuestForgotPasswordPage() {
  const lang = guestAccountLangFromHeader((await headers()).get("accept-language"));
  return <ForgotPasswordForm lang={lang} />;
}
