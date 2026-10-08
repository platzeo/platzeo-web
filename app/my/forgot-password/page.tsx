import type { Metadata } from "next";
import { guestResetStrings } from "@/lib/guest-account-texts";
import { resetPageLang } from "../reset-password/_lang";
import { ForgotPasswordForm } from "./_form";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: `${guestResetStrings(await resetPageLang()).forgotTitle} – platzeo`,
    robots: { index: false, follow: false },
  };
}

/** Guest account: ask for a link to set a new password. Open without a login. */
export default async function GuestForgotPasswordPage() {
  return <ForgotPasswordForm lang={await resetPageLang()} />;
}
