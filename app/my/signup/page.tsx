import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getGuestSession } from "@/lib/guest-auth";
import { myLang } from "../_lib/lang";
import { SignupForm } from "./_form";

export default async function GuestSignupPage() {
  // A signed-in guest has an account already.
  if (await getGuestSession()) redirect("/my");
  const lang = await myLang();
  return (
    <Suspense>
      <SignupForm lang={lang} />
    </Suspense>
  );
}
