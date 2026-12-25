// <slug>.platzeo.de/widerruf: the notice on the right of withdrawal for a
// voucher bought online, the model form, and "Vertrag widerrufen" (§ 356a
// BGB). The texts are in lib/vouchers/legal.ts.

import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { WithdrawalForm } from "@/components/booking/withdrawal-form";
import { TenantLegalPage } from "@/components/legal/tenant-legal-page";
import { resolveBookingLang } from "@/lib/booking-errors";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { storedGuestLang } from "@/lib/guest-language";
import { redirectOldSlugOrNotFound } from "@/lib/slug-redirects";
import { sellerParts } from "@/lib/tickets/seller";
import { withdrawalFunction, withdrawalNotice } from "@/lib/vouchers/legal";
import { mayWithdraw } from "@/lib/vouchers/settings";

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}

async function load({ params, searchParams }: Props) {
  const { slug } = await params;
  const [r] = await db.select().from(restaurants).where(eq(restaurants.slug, slug)).limit(1);
  if (!r) return null;
  const lang = storedGuestLang((await searchParams).lang) ?? resolveBookingLang(r.bookingLanguage);
  const origin = await guestOrigin(slug);
  return { r, lang, origin, notice: withdrawalNotice(sellerParts(r), `${origin}/widerruf`, lang) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const found = await load(props);
  if (!found) return {};
  return { title: `${found.notice.title} | ${found.r.name}`, alternates: { canonical: `${found.origin}/widerruf` } };
}

export default async function WithdrawalPage(props: Props) {
  const found = await load(props);
  const { slug } = await props.params;
  if (!found) return redirectOldSlugOrNotFound(slug, "/widerruf", await props.searchParams);
  const { r, lang, origin, notice } = found;
  if (!(await mayWithdraw(r.id))) notFound();
  const { form } = notice;
  return (
    <TenantLegalPage
      lang={lang}
      restaurantName={r.name}
      bookingPageHref={`${origin}/?lang=${lang}`}
      title={notice.title}
      sections={[
        { title: withdrawalFunction(lang).start, body: <WithdrawalForm slug={slug} lang={lang} /> },
        ...notice.sections.map((s) => ({
          title: s.title,
          body: (
            <div className="space-y-4">
              {s.paragraphs.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
          ),
        })),
        {
          title: form.title,
          body: (
            <div className="space-y-4">
              <p>{form.intro}</p>
              <ul className="list-disc space-y-2 pl-5">
                {form.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p>{form.footnote}</p>
            </div>
          ),
        },
      ]}
    />
  );
}
