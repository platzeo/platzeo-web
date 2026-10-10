import { Suspense } from "react";
import { connection } from "next/server";
import { googleSignInEnabled } from "@/lib/google-signup";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  // Read at request time: the Google client is set in the server's
  // environment, not at build time.
  await connection();
  return (
    <Suspense>
      <LoginForm google={googleSignInEnabled()} />
    </Suspense>
  );
}
