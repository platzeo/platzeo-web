import { Suspense } from "react";
import { myLang } from "../_lib/lang";
import { SignupForm } from "./_form";

export default async function GuestSignupPage() {
  const lang = await myLang();
  return (
    <Suspense>
      <SignupForm lang={lang} />
    </Suspense>
  );
}
