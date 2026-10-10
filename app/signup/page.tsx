import { connection } from "next/server";
import { PLANS, isPlanId } from "@/lib/billing/plans";
import { googleSignInEnabled } from "@/lib/google-signup";
import { SignupForm } from "./signup-form";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Read at request time: the Google client is set in the server's
  // environment, not at build time.
  await connection();
  // The pricing page links here with ?plan=<id>. The plan is only noted on
  // the organisation: the trial is the same for every plan, and nothing is
  // charged until the owner books the plan on the billing page.
  const query = await searchParams;
  // The site calls the largest plan "Max"; its id is `kette`. A link written
  // by hand with the name the visitor read still names the plan.
  const planQuery = Array.isArray(query.plan) ? query.plan[0] : query.plan;
  const planParam = planQuery?.toLowerCase() === "max" ? "kette" : planQuery;
  return <SignupForm planId={isPlanId(planParam) ? PLANS[planParam].id : null} google={googleSignInEnabled()} />;
}
