import { redirect } from "next/navigation";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getGuestSession } from "@/lib/guest-auth";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { DEFAULT_PRIMARY_COLOR, isValidHex, primaryFillColors } from "@/lib/booking-styling";
import { cardProgress, effectiveCardStatus } from "@/lib/loyalty/card-state";
import { getLoyaltyStrings, guestUnitNames } from "@/lib/loyalty/guest-i18n";
import { claimGuestRecords } from "@/app/api/my/_lib/link-records";
import { ownImagePath } from "@/lib/own-image";
import { myLang } from "./_lib/lang";
import { PASSWORD_DROPPED_KEY, PASSWORD_DROPPED_VALUE } from "./_lib/password-dropped";
import { MyReservations } from "./_components/reservations";
import { PasswordDroppedNotice } from "./_components/password-dropped-notice";

export default async function MyDashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getGuestSession();
  if (!user) redirect("/my/login?next=/my");
  const lang = await myLang(user.id);
  const strings = getLoyaltyStrings(lang);
  const t = strings.my;
  // A confirmation link dropped the password chosen at sign-up (S2LO-2).
  const passwordDropped = (await searchParams)[PASSWORD_DROPPED_KEY] === PASSWORD_DROPPED_VALUE;

  // A card issued since the last sign-in is on the list at once.
  await claimGuestRecords(user.id);

  const rows = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms, restaurant: restaurants })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(eq(loyaltyCards.accountId, user.id))
    .orderBy(desc(loyaltyCards.issuedAt));

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
      {passwordDropped && <PasswordDroppedNotice text={t.passwordDropped} linkText={t.passwordDroppedLink} />}
      <h1 className="text-2xl font-display font-semibold mb-6 break-words">{t.hello(user.firstName)}</h1>
      <MyReservations accountId={user.id} lang={lang} />
      <h2 className="text-lg font-display font-semibold mb-3">
        {rows.length === 0 ? t.noCardsTitle : t.cardCount(rows.length)}
      </h2>

      {rows.length === 0 ? (
        <p className="text-sm text-[var(--color-on-surface-variant)] max-w-md">{t.noCardsBody}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {rows.map(({ card, program, restaurant }) => {
            const raw = program.primaryColor || restaurant.primaryColor;
            const color = primaryFillColors(isValidHex(raw) ? raw : DEFAULT_PRIMARY_COLOR);
            const units = guestUnitNames(program, lang);
            const progress = cardProgress(card, program);
            const status = effectiveCardStatus(card);
            const logo = ownImagePath(program.logoUrl) ?? ownImagePath(restaurant.logoUrl);
            return (
              <li key={card.id}>
                <Link
                  href={`/my/cards/${card.id}`}
                  className={`block rounded-2xl p-5 transition-transform duration-150 hover:-translate-y-0.5 ${
                    status === "active" ? "" : "opacity-70"
                  }`}
                  style={{
                    background: `linear-gradient(135deg, ${color.fill}, ${color.container})`,
                    color: color.on,
                  }}
                >
                  <div className="flex items-center gap-2 mb-4 text-sm font-medium">
                    {logo && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={logo} alt="" className="w-5 h-5 rounded object-cover" />
                    )}
                    <span className="break-words min-w-0">{restaurant.name}</span>
                  </div>

                  <p className="text-2xl font-bold tabular-nums">
                    {progress.target > 0
                      ? strings.ofTarget(progress.current, progress.target, units)
                      : strings.balance(progress.current, units)}
                  </p>
                  {program.rewardTitle && <p className="mt-1 text-sm break-words">{program.rewardTitle}</p>}
                  {status !== "active" && (
                    <p className="mt-2 text-sm font-semibold">{status === "blocked" ? t.blocked : t.expired}</p>
                  )}

                  <p className="mt-3 text-xs font-mono">{card.cardNumber}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
