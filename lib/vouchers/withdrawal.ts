/**
 * "Vertrag widerrufen" (§ 356a BGB): a buyer declares it on the page
 * "/widerruf" without an account. It is kept with the moment it came in, the
 * buyer gets that by mail at once, and the owner is told. Nobody is told
 * whether the voucher exists. The money goes back when staff press the
 * button, or the voucher was used already and they have to talk.
 */
import { and, eq, gte, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants, vouchers, voucherWithdrawals } from "@/lib/db/schema";
import { addDaysStr, dateStrInTz, timeStrInTz } from "@/lib/dates";
import { withRestaurantBrand } from "@/lib/email/brand";
import { guestTyped } from "@/lib/email/guest-typed";
import { detailRow, detailTable, headline, layout, paragraph, restaurantContactLine } from "@/lib/email/templates";
import type { MailMessage } from "@/lib/email/transport";
import { recordEvent } from "@/lib/events";
import { queueGuestMail } from "@/lib/events/mail/guest-queue";
import type { PaymentLang } from "@/lib/payments/guarantee";
import type { Conn } from "@/lib/payments/store";
import { escapeHtml as h } from "@/lib/security";
import { CODE_IN_TEXT, readCode, shortCode } from "./code";
import type { Voucher } from "./ledger";
import { WITHDRAWAL_DAYS, withdrawalFunction } from "./legal";
import { formatValidUntil } from "./rules";

export type Withdrawal = typeof voucherWithdrawals.$inferSelect;

/** The last day of the period: the day of the purchase is not counted (§ 187 BGB). */
export const withdrawalEnds = (issuedAt: Date): string => addDaysStr(dateStrInTz(issuedAt), WITHDRAWAL_DAYS);

export const momentText = (at: Date, lang: PaymentLang): string =>
  lang === "en" ? `${formatValidUntil(dateStrInTz(at), lang)} at ${timeStrInTz(at)}` : `${formatValidUntil(dateStrInTz(at), lang)} um ${timeStrInTz(at)} Uhr`;

/** The voucher the buyer means: by its code, or the one their address bought in the last weeks. */
async function meant(conn: Conn, restaurantId: string, contract: string, email: string, now: Date): Promise<Voucher | null> {
  const online = and(eq(vouchers.restaurantId, restaurantId), eq(vouchers.soldBy, "online"), eq(vouchers.status, "active"));
  const code = readCode(CODE_IN_TEXT.exec(contract)?.[0]);
  if (code) {
    const [voucher] = await conn.select().from(vouchers).where(and(online, or(eq(vouchers.code, code), sql`${vouchers.oldCodes} ? ${code}`)));
    return voucher ?? null;
  }
  const recent = await conn
    .select()
    .from(vouchers)
    .where(and(online, eq(sql`lower(${vouchers.buyerEmail})`, email), gte(vouchers.issuedAt, new Date(now.getTime() - 30 * 86_400_000))))
    .limit(2);
  return recent.length === 1 ? recent[0] : null;
}

export async function declareWithdrawal(order: {
  restaurantId: string;
  name: string;
  contract: string;
  /** Lower case. */
  email: string;
  lang: PaymentLang;
  now?: Date;
}): Promise<Withdrawal> {
  const now = order.now ?? new Date();
  return db.transaction(async (tx) => {
    const voucher = await meant(tx, order.restaurantId, order.contract, order.email, now);
    const [row] = await tx
      .insert(voucherWithdrawals)
      .values({
        restaurantId: order.restaurantId,
        voucherId: voucher?.id ?? null,
        name: order.name,
        contract: order.contract.replace(CODE_IN_TEXT, (code) => shortCode(code)),
        email: order.email,
        lang: order.lang,
        receivedAt: now,
      })
      .returning();
    await recordEvent(
      { guest: null },
      {
        action: "voucher.withdrawn",
        restaurantId: order.restaurantId,
        entity: { type: "voucher", id: voucher?.id ?? null, label: "Gutschein" },
        mail: { kind: "payment.withdrawal", entityId: row.id },
      },
      tx,
    );
    await queueGuestMail(tx, { kind: "voucher.withdrawal", restaurantId: order.restaurantId, entityId: row.id, now });
    return row;
  });
}

/** The acknowledgement of receipt: what was declared, and when it came in. */
export async function withdrawalMail(id: string): Promise<{ message: () => Promise<MailMessage>; label: string; to: string } | { skip: "gone" | "no_address" }> {
  const [found] = await db
    .select({ w: voucherWithdrawals, restaurant: restaurants })
    .from(voucherWithdrawals)
    .innerJoin(restaurants, eq(restaurants.id, voucherWithdrawals.restaurantId))
    .where(eq(voucherWithdrawals.id, id));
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

/** What was declared about a voucher, the first one counts. */
export async function withdrawalOf(conn: Conn, voucherId: string): Promise<Withdrawal | null> {
  const [row] = await conn.select().from(voucherWithdrawals).where(eq(voucherWithdrawals.voucherId, voucherId)).orderBy(voucherWithdrawals.receivedAt).limit(1);
  return row ?? null;
}
