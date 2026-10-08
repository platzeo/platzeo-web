import type { Metadata } from "next";
import { resetLinkState } from "@/lib/guest-auth";
import { guestResetStrings } from "@/lib/guest-account-texts";
import { ResetPasswordForm } from "./_form";
import { resetPageLang } from "./_lang";

type Search = Promise<{ token?: string | string[] }>;

function tokenOf(params: { token?: string | string[] }): string | null {
  const raw = Array.isArray(params.token) ? params.token[0] : params.token;
  return typeof raw === "string" && raw.length >= 16 && raw.length <= 256 ? raw : null;
}

export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  const t = guestResetStrings(await resetPageLang());
  const token = tokenOf(await searchParams);
  const state = token ? await resetLinkState(token) : "dead";
  // The tab says what the page says.
  const title = state === "dead" ? t.linkInvalidTitle : state === "first" ? t.setTitle : t.resetTitle;
  return {
    title: `${title} – platzeo`,
    robots: { index: false, follow: false },
    // The address carries the token: do not hand it to other sites.
    referrer: "no-referrer",
  };
}

/**
 * Guest account: the page behind the link of the reset mail. Open without a
 * login. A link that is unknown, expired or already used is said to be dead
 * at once; the guest used to fill in the form first and learn it only then.
 * Looking does not use the link up, so a mail scanner that opens the page
 * costs the guest nothing. The form's request decides again when it is sent.
 * An account without a password is not "resetting" anything: its page says
 * that a password is being set.
 */
export default async function GuestResetPasswordPage({ searchParams }: { searchParams: Search }) {
  const wellFormed = tokenOf(await searchParams);
  const state = wellFormed ? await resetLinkState(wellFormed) : "dead";
  return (
    <ResetPasswordForm
      lang={await resetPageLang()}
      token={state === "dead" ? null : wellFormed}
      first={state === "first"}
    />
  );
}
