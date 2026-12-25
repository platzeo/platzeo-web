/**
 * "Vertrag widerrufen" (§ 356a BGB): a buyer declares it on the page
 * "/widerruf" without an account. It is kept with the moment it came in, the
 * buyer gets that by mail at once, and the owner is told. Nobody is told
 * whether the voucher exists. The money goes back when staff press the
 * button, or the voucher was used already and they have to talk.
 *
 * Anybody can fill in the form. So it only marks the voucher until staff
 * have dealt with it, and the buyer hears of one with another address.
 */
import { randomUUID } from "node:crypto";
import { and, eq, exists, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, vouchers, voucherWithdrawals } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, timeStrInTz } from "@/lib/dates";
import { withRestaurantBrand } from "@/lib/email/brand";
import { guestTyped } from "@/lib/email/guest-typed";
import { detailRow, detailTable, headline, layout, paragraph, restaurantContactLine } from "@/lib/email/templates";
import type { MailMessage } from "@/lib/email/transport";
import { recordEvent, type Tx } from "@/lib/events";
import { queueGuestMail, queueVoucherMail } from "@/lib/events/mail/guest-queue";
import type { PaymentLang } from "@/lib/payments/guarantee";
import type { Conn } from "@/lib/payments/store";
import { escapeHtml as h } from "@/lib/security";
import { maybeCodes, shortCode } from "./code";
import { entityOf, type Voucher } from "./ledger";
import { WITHDRAWAL_DAYS, withdrawalFunction } from "./legal";
import { formatValidUntil } from "./rules";

export type Withdrawal = typeof voucherWithdrawals.$inferSelect;

/** The last day of the period: the day of the purchase is not counted (§ 187 BGB). */
export const withdrawalEnds = (issuedAt: Date): string => addDaysStr(dateStrInTz(issuedAt), WITHDRAWAL_DAYS);

export const momentText = (at: Date, lang: PaymentLang): string =>
  lang === "en" ? `${formatValidUntil(dateStrInTz(at), lang)} at ${timeStrInTz(at)}` : `${formatValidUntil(dateStrInTz(at), lang)} um ${timeStrInTz(at)} Uhr`;

/**
 * The vouchers the buyer means, locked: those whose codes are in the text,
 * or without one the voucher their address bought in the last weeks.
 * `contract`: the text with every code in it shortened, and nothing else changed.
 */
async function meant(tx: Tx, restaurantId: string, text: string, email: string, now: Date): Promise<{ found: Voucher[]; contract: string }> {
  const online = and(eq(vouchers.restaurantId, restaurantId), eq(vouchers.soldBy, "online"), eq(vouchers.status, "active"));
  const maybe = maybeCodes(text);
  const codes = [...new Set(maybe.map((m) => m.code))];
  const known =
    codes.length > 0
      ? await tx
          .select()
          .from(vouchers)
          .where(or(inArray(vouchers.code, codes), and(eq(vouchers.restaurantId, restaurantId), sql`${vouchers.oldCodes} ?| ARRAY[${sql.join(codes.map((c) => sql`${c}`), sql`, `)}]::text[]`)))
      : [];
  const real = new Set(known.flatMap((v) => [v.code, ...v.oldCodes]));
  const contract = maybe
    .filter((m) => real.has(m.code))
    .reduceRight((out, m) => out.slice(0, m.at) + shortCode(m.code) + out.slice(m.at + m.typed.length), text);
  const named = known.length > 0 ? await tx.select().from(vouchers).where(and(online, inArray(vouchers.id, known.map((v) => v.id)))).for("update") : [];
  if (named.length > 0) return { found: named, contract };
  const recent = await tx
    .select()
    .from(vouchers)
    .where(and(online, eq(sql`lower(${vouchers.buyerEmail})`, email), gte(vouchers.issuedAt, new Date(now.getTime() - 30 * 86_400_000))))
    .limit(2)
    .for("update");
  return { found: recent.length === 1 ? recent : [], contract };
}

/** "a…@example.de": enough for the buyer to know their own again. */
const masked = (email: string): string => `${email.slice(0, 1)}…${email.slice(email.indexOf("@"))}`;

export async function declareWithdrawal(order: {
  restaurantId: string;
  name: string;
  contract: string;
  /** Lower case. */
  email: string;
  lang: PaymentLang;
  /** Too many mails went to this address already: it is kept and the owner is told, but no mail goes there. */
  holdMail?: boolean;
  now?: Date;
}): Promise<{ id: string; receivedAt: Date }> {
  const { restaurantId, name, email, lang, holdMail = false, now = new Date() } = order;
  return db.transaction(async (tx) => {
    const { found, contract } = await meant(tx, restaurantId, order.contract, email, now);
    const id = randomUUID();
    const common = { restaurantId, name, contract, email, lang, receivedAt: now, declarationId: id, mailHeld: holdMail };
    await tx.insert(voucherWithdrawals).values(found.length > 0 ? found.map((v) => ({ ...common, voucherId: v.id })) : [common]);
    for (const [i, voucher] of (found.length > 0 ? found : [null]).entries()) {
      await recordEvent(
        { guest: null },
        {
          action: "voucher.withdrawn",
          restaurantId,
          entity: voucher ? entityOf(voucher) : { type: "voucher", id: null, label: "Gutschein" },
          // One mail about all of them.
          mail: i === 0 ? { kind: "payment.withdrawal", entityId: id } : null,
        },
        tx,
      );
      if (voucher?.buyerEmail && voucher.buyerEmail.toLowerCase() !== email) {
        await queueVoucherMail(tx, "voucher.withdrawn", voucher, { moment: id, payload: { by: masked(email) }, now });
      }
    }
    if (!holdMail) await queueGuestMail(tx, { kind: "voucher.withdrawal", restaurantId, entityId: id, now });
    return { id, receivedAt: now };
  });
}

/** The rows of one statement. */
export const ofDeclaration = (id: string) => or(eq(voucherWithdrawals.declarationId, id), eq(voucherWithdrawals.id, id));

/** The acknowledgement of receipt: what was declared, and when it came in. */
export async function withdrawalMail(id: string): Promise<{ message: () => Promise<MailMessage>; label: string; to: string } | { skip: "gone" | "no_address" }> {
  const [found] = await db
    .select({ w: voucherWithdrawals, restaurant: restaurants })
    .from(voucherWithdrawals)
    .innerJoin(restaurants, eq(restaurants.id, voucherWithdrawals.restaurantId))
    .where(ofDeclaration(id))
    .limit(1);
  if (!found) return { skip: "gone" };
  const { w, restaurant } = found;
  const { email: to } = w;
  if (!to) return { skip: "no_address" };
  const t = withdrawalFunction(w.lang);
  const en = w.lang === "en";
  return {
    to,
    label: "Widerruf",
    message: async () => ({
      to,
      subject: t.subject(restaurant.name),
      html: await withRestaurantBrand(
        layout(
          [
            headline(t.received),
            detailTable(
              [
                detailRow(t.labels.declaration, h(t.declaration)),
                detailRow(t.labels.name, h(guestTyped(w.name))),
                detailRow(t.labels.contract, h(guestTyped(w.contract))),
                detailRow(t.labels.email, h(to)),
                detailRow(t.labels.at, h(momentText(w.receivedAt, w.lang)), true),
              ].join("\n"),
            ),
            paragraph(en ? "If you did not send this, please tell the restaurant." : "Haben Sie das nicht abgeschickt, sagen Sie bitte dem Restaurant Bescheid."),
            restaurantContactLine(
              { restaurantName: restaurant.name, restaurantPhone: restaurant.phone, restaurantEmail: restaurant.email, lang: w.lang },
              en ? "For questions, please contact" : "Bei Fragen erreichen Sie",
            ),
          ].join("\n"),
          "reservation",
          w.lang,
          en ? `This email is about a voucher from ${h(restaurant.name)}.` : `In dieser E-Mail geht es um einen Gutschein von ${h(restaurant.name)}.`,
        ),
        { restaurantId: restaurant.id },
      ),
      fromName: restaurant.name,
      replyTo: restaurant.email,
    }),
  };
}

/** Declared with the address the voucher was bought with. Another one also counts, it knew the code. */
const byBuyer = sql<boolean>`coalesce(lower(${voucherWithdrawals.email}) = lower(${vouchers.buyerEmail}), false)`;

/** What was declared about a voucher and nobody has dealt with yet: the buyer's own first, then the oldest. */
export async function openWithdrawal(conn: Conn, voucherId: string): Promise<(Withdrawal & { byBuyer: boolean }) | null> {
  const [row] = await conn
    .select({ w: voucherWithdrawals, byBuyer })
    .from(voucherWithdrawals)
    .innerJoin(vouchers, eq(vouchers.id, voucherWithdrawals.voucherId))
    .where(and(eq(voucherWithdrawals.voucherId, voucherId), isNull(voucherWithdrawals.settledAt)))
    .orderBy(sql`${byBuyer} DESC`, voucherWithdrawals.receivedAt)
    .limit(1);
  return row ? { ...row.w, byBuyer: row.byBuyer } : null;
}

/** For a WHERE on `vouchers`: the buyer wants the money back, so it is not given away. */
export const withdrawnByBuyer = () =>
  exists(
    db
      .select({ id: voucherWithdrawals.id })
      .from(voucherWithdrawals)
      .where(and(eq(voucherWithdrawals.voucherId, vouchers.id), isNull(voucherWithdrawals.settledAt), eq(sql`lower(${voucherWithdrawals.email})`, sql`lower(${vouchers.buyerEmail})`))),
  );

/** "Widerruf erledigt": the voucher counts as before. False: there was none. */
export async function settleWithdrawal(tx: Tx, voucherId: string, userId: string | null): Promise<boolean> {
  const rows = await tx
    .update(voucherWithdrawals)
    .set({ settledAt: new Date(), settledBy: userId })
    .where(and(eq(voucherWithdrawals.voucherId, voucherId), isNull(voucherWithdrawals.settledAt)))
    .returning({ id: voucherWithdrawals.id });
  return rows.length > 0;
}
