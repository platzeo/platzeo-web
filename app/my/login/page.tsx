import { Suspense } from "react";
import { myLang } from "../_lib/lang";
import { LoginForm } from "./_form";

export default async function GuestLoginPage() {
  const lang = await myLang();
  return (
    <Suspense>
      <LoginForm lang={lang} />
    </Suspense>
  );
}
