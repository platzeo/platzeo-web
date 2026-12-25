/**
 * The mails about a voucher: to the buyer with the sheet to print, to the
 * person it is for on the day the buyer chose, and about money that goes
 * back. Built when they are sent (lib/events/mail/guest-build.ts).
 */
import { and, asc, eq, isNotNull, isNull, lt, lte, ne, notInArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentRefunds, restaurants, vouchers } from "@/lib/db/schema";
import { guestOrigin } from "@/lib/custom-domain/active";
import { dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { withRestaurantBrand } from "@/lib/email/brand";
import { guestTyped } from "@/lib/email/guest-typed";
import { TEXT_PRIMARY, detailRow, detailTable, headline, layout, paragraph, restaurantContactLine } from "@/lib/email/templates";
import type { MailMessage } from "@/lib/email/transport";
import type { Tx } from "@/lib/events";
import { queueVoucherMail } from "@/lib/events/mail/guest-queue";
import type { GuestMailKind } from "@/lib/events/mail/guest-kinds";
import { formatCents } from "@/lib/payments/guarantee";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { escapeHtml as h } from "@/lib/security";
import { showCode } from "./code";
import { balanceOf, entityOf, isFrozen, type Voucher } from "./ledger";
import type { VoucherSheet } from "./pdf";
import { formatValidUntil, voucherTitle } from "./rules";

/** Nobody can redeem anything there. */
const CLOSED = ["setup", "suspended", "archived"] as const;

/** Everything on the printed sheet, as the restaurant is now. */
export async function sheetOf(voucher: Voucher): Promise<VoucherSheet> {
  const [restaurant] = voucher.restaurantId ? await db.select().from(restaurants).where(eq(restaurants.id, voucher.restaurantId)) : [];
  const others = voucher.orgId
    ? await db
        .select({ name: restaurants.name })
        .from(restaurants)
        .where(and(eq(restaurants.orgId, voucher.orgId), notInArray(restaurants.status, [...CLOSED]), restaurant ? ne(restaurants.id, restaurant.id) : undefined))
        .orderBy(asc(restaurants.name))
    : [];
  const site = restaurant ? new URL(await guestOrigin(restaurant.slug)).host : null;
  return {
    restaurant: {
      id: restaurant?.id ?? "",
      name: restaurant?.name ?? "",
      logoUrl: restaurant?.logoUrl ?? null,
      primaryColor: restaurant?.primaryColor ?? null,
      fontFamily: restaurant?.fontFamily ?? null,
    },
    where: [formatRestaurantAddress(restaurant?.address, restaurant?.city), restaurant?.phone ?? "", site ?? ""].filter(Boolean),
    alsoIn: others.map((o) => o.name),
    code: voucher.code,
    value: voucher.value,
    recipientName: voucher.recipientName,
    message: voucher.message,
    validUntil: voucher.validUntil!,
    lang: voucher.lang,
  };
}

export const sheetName = (voucher: Pick<Voucher, "lang" | "code">): string =>
  `${voucher.lang === "en" ? "voucher" : "gutschein"}-${showCode(voucher.code)}.pdf`;

export async function renderSheet(voucher: Voucher): Promise<Buffer> {
  // Loaded when somebody needs it: the library reads fonts and is not small.
  const { voucherPdf } = await import("./pdf");
  return voucherPdf(await sheetOf(voucher));
}

export type BuiltVoucherMail = { message: () => Promise<MailMessage>; label: string; to: string } | { skip: "gone" | "outdated" | "no_address" };

export async function voucherMail(kind: GuestMailKind, voucherId: string, payload: { refundId?: string }): Promise<BuiltVoucherMail> {
  const [found] = await db
    .select({ voucher: vouchers, restaurant: restaurants })
    .from(vouchers)
    .innerJoin(restaurants, eq(restaurants.id, vouchers.restaurantId))
    .where(eq(vouchers.id, voucherId));
  if (!found) return { skip: "gone" };
  const { voucher, restaurant } = found;
  const { lang } = voucher;
  const en = lang === "en";
  const to = kind === "voucher.gift" ? voucher.deliverTo : voucher.buyerEmail;
  if (!to) return { skip: "no_address" };
  const { label } = entityOf(voucher);
  const common = { restaurantName: restaurant.name, restaurantPhone: restaurant.phone, restaurantEmail: restaurant.email, lang };
  const send = async (subject: string, body: string[], attach: boolean): Promise<MailMessage> => ({
    to,
    subject,
    html: await withRestaurantBrand(
      layout(
        [...body, restaurantContactLine(common, en ? "For questions, please contact" : "Bei Fragen erreichen Sie")].join("\n"),
        "reservation",
        lang,
        en ? `This email is about a voucher from ${h(restaurant.name)}.` : `In dieser E-Mail geht es um einen Gutschein von ${h(restaurant.name)}.`,
      ),
      { restaurantId: restaurant.id },
    ),
    fromName: restaurant.name,
    replyTo: restaurant.email,
    ...(attach ? { attachments: [{ filename: sheetName(voucher), content: await renderSheet(voucher), contentType: "application/pdf" }] } : {}),
  });

  if (kind === "voucher.refund") {
    const [refund] = payload.refundId ? await db.select().from(paymentRefunds).where(eq(paymentRefunds.id, payload.refundId)) : [];
    if (!refund || !["pending", "succeeded"].includes(refund.state)) return { skip: "outdated" };
    const amount = formatCents(refund.amount, lang);
    const left = await balanceOf(db, voucher.id);
    return {
      to,
      label,
      message: () =>
        send(
          en ? `Refund from ${restaurant.name}` : `Erstattung von ${restaurant.name}`,
          [
            headline(en ? "You get money back" : "Sie erhalten Geld zurück", TEXT_PRIMARY),
            paragraph(
              en
                ? `You get ${amount} back for your voucher, usually within 5 to 10 days.`
                : `Sie erhalten ${amount} zu Ihrem Gutschein zurück, in der Regel in 5 bis 10 Tagen.`,
            ),
            ...(voucher.status === "active"
              ? [paragraph(left > 0 ? (en ? `${formatCents(left, lang)} are left on it.` : `Auf ihm sind noch ${formatCents(left, lang)}.`) : en ? "It can no longer be used." : "Er kann nicht mehr eingelöst werden.")]
              : []),
          ],
          false,
        ),
    };
  }

  if (voucher.status !== "active") return { skip: "outdated" };
  const left = await balanceOf(db, voucher.id);
  const until = formatValidUntil(voucher.validUntil!, lang);
  const facts = detailTable(
    [
      detailRow(en ? "Value" : "Wert", h(formatCents(voucher.value, lang))),
      ...(left < voucher.value ? [detailRow(en ? "Left" : "Noch darauf", h(formatCents(left, lang)))] : []),
      detailRow("Code", h(showCode(voucher.code))),
      detailRow(en ? "Valid until" : "Gültig bis", h(until), true),
    ].join("\n"),
  );
  const name = guestTyped(voucher.recipientName);
  const words = guestTyped(voucher.message);
  if (kind === "voucher.gift") {
    if (left === 0) return { skip: "outdated" };
    return {
      to,
      label,
      message: () =>
        send(
          en ? `A voucher for you from ${restaurant.name}` : `Ein Gutschein für Sie von ${restaurant.name}`,
          [
            headline(name ? (en ? `For ${h(name)}` : `Für ${h(name)}`) : en ? "A voucher for you" : "Ein Gutschein für Sie", TEXT_PRIMARY),
            ...(words ? [paragraph(h(words).replace(/\r?\n/g, "<br>"))] : []),
            facts,
            paragraph(en ? "Show the code at the restaurant. The voucher to print is attached." : "Zeigen Sie den Code im Restaurant. Zum Ausdrucken hängt der Gutschein an."),
          ],
          true,
        ),
    };
  }
  const day = voucher.deliverTo && !voucher.deliveredAt && voucher.deliverOn ? formatValidUntil(voucher.deliverOn, lang) : null;
  return {
    to,
    label,
    message: () =>
      send(
        `${voucherTitle(voucher.value, lang)} – ${restaurant.name}`,
        [
          headline(en ? "Your voucher" : "Ihr Gutschein", TEXT_PRIMARY),
          paragraph(en ? "The voucher to print is attached." : "Zum Ausdrucken hängt der Gutschein an."),
          ...(voucher.deliverTo
            ? [
                paragraph(
                  day
                    ? en
                      ? `On ${day} we also send it to ${h(voucher.deliverTo)}.`
                      : `Am ${day} schicken wir ihn auch an ${h(voucher.deliverTo)}.`
                    : en
                      ? `We also sent it to ${h(voucher.deliverTo)}.`
                      : `Wir haben ihn auch an ${h(voucher.deliverTo)} geschickt.`,
                ),
              ]
            : []),
          facts,
        ],
        true,
      ),
  };
}

// ── On the day the buyer chose ────────────────────────────────────

const FROM_MINUTE = 8 * 60;

/** To the person it is for. The voucher is locked. One the money went back for is not given away. */
export async function deliver(tx: Tx, voucher: Voucher, now: Date): Promise<void> {
  if (await isFrozen(tx, voucher.id)) return;
  if ((await balanceOf(tx, voucher.id)) > 0) await queueVoucherMail(tx, "voucher.gift", voucher, { now });
  await tx.update(vouchers).set({ deliveredAt: now, updatedAt: now }).where(eq(vouchers.id, voucher.id));
}

/** The cron: in the morning of the day, or as soon as possible after it. */
export async function deliverDue(now: Date = new Date()): Promise<number> {
  const today = dateStrInTz(now);
  const day = minuteOfDayInTz(now) >= FROM_MINUTE ? lte(vouchers.deliverOn, today) : lt(vouchers.deliverOn, today);
  const due = and(eq(vouchers.status, "active"), isNotNull(vouchers.deliverTo), isNull(vouchers.deliveredAt), day);
  const rows = await db.select({ id: vouchers.id }).from(vouchers).where(due).limit(200);
  let sent = 0;
  for (const { id } of rows) {
    await db.transaction(async (tx) => {
      const [voucher] = await tx.select().from(vouchers).where(and(eq(vouchers.id, id), due)).for("update");
      if (!voucher) return;
      await deliver(tx, voucher, now);
      sent += 1;
    });
  }
  return sent;
}
