import { Suspense } from "react";
import { myLang } from "../../_lib/lang";
import { MagicRunner } from "./_runner";

interface PageProps {
  params: Promise<{ token: string }>;
}

export default async function MagicLinkPage({ params }: PageProps) {
  const { token } = await params;
  const lang = await myLang();
  return (
    <Suspense>
      <MagicRunner token={token} lang={lang} />
    </Suspense>
  );
}
