/**
 * The mails about a voucher: to the buyer with the sheet to print, to the
 * person it is for on the day the buyer chose, and about money that goes
 * back. Built when they are sent (lib/events/mail/guest-build.ts).
 */
import { and, asc, eq, isNotNull, isNull, lt, lte, ne, not, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentRefunds, restaurants, vouchers } from "@/lib/db/schema";
import { guestOrigin } from "@/lib/custom-domain/active";
import { dateStrInTz, minuteOfDayInTz, todayStr } from "@/lib/dates";
import { withRestaurantBrand } from "@/lib/email/brand";
import { guestTyped } from "@/lib/email/guest-typed";
import { detailRow, detailTable, headline, layout, paragraph, restaurantContactLine } from "@/lib/email/templates";
import type { MailMessage } from "@/lib/email/transport";
import type { Tx } from "@/lib/events";
import { queueVoucherMail } from "@/lib/events/mail/guest-queue";
import type { GuestMailKind } from "@/lib/events/mail/guest-kinds";
import { formatCents } from "@/lib/payments/guarantee";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { escapeHtml as h } from "@/lib/security";
import { sellerParts } from "@/lib/tickets/seller";
import { shortCode, showCode } from "./code";
import { CLOSED, balanceOf, entityOf, isFrozen, type Voucher } from "./ledger";
import { noticeAsText, noticeLinkText, withdrawalFunction, withdrawalNotice } from "./legal";
import type { VoucherSheet } from "./pdf";
import { withdrawnByBuyer } from "./withdrawal";
import { formatValidUntil, voucherTitle } from "./rules";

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
  const closed = !!restaurant && (CLOSED as readonly string[]).includes(restaurant.status);
  const left = await balanceOf(db, voucher.id);
  return {
    restaurant: {
      id: restaurant?.id ?? "",
      name: restaurant?.name ?? "",
      logoUrl: restaurant?.logoUrl ?? null,
      primaryColor: restaurant?.primaryColor ?? null,
      fontFamily: restaurant?.fontFamily ?? null,
    },
    where: closed ? [] : [formatRestaurantAddress(restaurant?.address, restaurant?.city), restaurant?.phone ?? "", site ?? ""].filter(Boolean),
    closed,
    alsoIn: others.map((o) => o.name),
    code: voucher.code,
    value: voucher.value,
    left: left < voucher.value ? { cents: left, day: todayStr() } : null,
    recipientName: guestTyped(voucher.recipientName).normalize("NFC"),
    message: guestTyped(voucher.message).normalize("NFC"),
    smallBusiness: voucher.smallBusiness,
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

export type VoucherMailPayload = {
  refundId?: string;
  /** The voucher has a new code. */
  newCode?: boolean;
  /** It goes to another address from now on; the one so far is in `snapshot`. */
  moved?: boolean;
  snapshot?: { email?: string };
  /** Who withdrew from the purchase, shortened. */
  by?: string;
};

export async function voucherMail(kind: GuestMailKind, voucherId: string, payload: VoucherMailPayload): Promise<BuiltVoucherMail> {
  const [found] = await db
    .select({ voucher: vouchers, restaurant: restaurants })
    .from(vouchers)
    .innerJoin(restaurants, eq(restaurants.id, vouchers.restaurantId))
    .where(eq(vouchers.id, voucherId));
  if (!found) return { skip: "gone" };
  const { voucher, restaurant } = found;
  const { lang } = voucher;
  const en = lang === "en";
  const to = kind === "voucher.gift" ? voucher.deliverTo : kind === "voucher.changed" ? payload.snapshot?.email : voucher.buyerEmail;
  if (!to) return { skip: "no_address" };
  const { label } = entityOf(voucher);
  const common = { restaurantName: restaurant.name, restaurantPhone: restaurant.phone, restaurantEmail: restaurant.email, lang };
  const send = async (subject: string, body: string[], attach: false | "sheet" | "sheet and notice"): Promise<MailMessage> => ({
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
    ...(attach
      ? {
          attachments: [
            { filename: sheetName(voucher), content: await renderSheet(voucher), contentType: "application/pdf" },
            ...(attach === "sheet and notice"
              ? [{ filename: `${noticeLinkText(lang)}.txt`, content: Buffer.from(noticeAsText(withdrawalNotice(sellerParts(restaurant), await withdrawalUrl(), lang)), "utf8"), contentType: "text/plain; charset=utf-8" }]
              : []),
          ],
        }
      : {}),
  });

  const withdrawalUrl = async () => `${await guestOrigin(restaurant.slug)}/widerruf${en ? "?lang=en" : ""}`;

  if (kind === "voucher.changed") {
    const amount = formatCents(voucher.value, lang);
    return {
      to,
      label,
      message: () =>
        send(
          en ? `Your voucher from ${restaurant.name} was changed` : `Ihr Gutschein von ${restaurant.name} wurde geändert`,
          [
            headline(en ? "Your voucher was changed" : "Ihr Gutschein wurde geändert"),
            paragraph(
              [
                en ? `This is about the voucher for ${amount}.` : `Es geht um den Gutschein über ${amount}.`,
                ...(payload.newCode ? [en ? `It has a new code, which ends in ${h(shortCode(voucher.code).slice(1))}. The old one no longer counts.` : `Er hat einen neuen Code, der auf ${h(shortCode(voucher.code).slice(1))} endet. Der alte gilt nicht mehr.`] : []),
                ...(payload.moved ? [en ? "It was sent to another address." : "Er wurde an eine andere Adresse geschickt."] : []),
              ].join(" "),
            ),
            paragraph(en ? "If you did not ask for this, please tell the restaurant." : "Haben Sie nicht darum gebeten, sagen Sie bitte dem Restaurant Bescheid."),
          ],
          false,
        ),
    };
  }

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
            headline(en ? "You get money back" : "Sie erhalten Geld zurück"),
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
  if (kind === "voucher.withdrawn") {
    const by = h(payload.by ?? "");
    const amount = formatCents(voucher.value, lang);
    return {
      to,
      label,
      message: () =>
        send(
          en ? `Withdrawal for your voucher from ${restaurant.name}` : `Widerruf zu Ihrem Gutschein von ${restaurant.name}`,
          [
            headline(en ? "Somebody withdrew from the purchase of your voucher" : "Der Kauf Ihres Gutscheins wurde widerrufen"),
            paragraph(
              en
                ? `This is about your voucher for ${amount}. The withdrawal came with the address ${by}, which is not yours.`
                : `Es geht um Ihren Gutschein über ${amount}. Der Widerruf kam mit der Adresse ${by}, das ist nicht Ihre.`,
            ),
            paragraph(en ? "If that was not you, please tell the restaurant. The voucher still counts until then." : "Waren Sie das nicht, sagen Sie bitte dem Restaurant Bescheid. Der Gutschein gilt bis dahin weiter."),
          ],
          false,
        ),
    };
  }
  if (kind === "voucher.unaddressed") {
    if (left === 0) return { skip: "outdated" };
    return {
      to,
      label,
      message: () =>
        send(
          en ? `Your voucher from ${restaurant.name} needs you` : `Bitte geben Sie Ihren Gutschein von ${restaurant.name} selbst weiter`,
          [
            headline(en ? "Please pass on your voucher yourself" : "Bitte geben Sie Ihren Gutschein selbst weiter"),
            paragraph(
              en
                ? "We were to send it on the day you chose. The address for that was deleted, so it does not go out by itself any more. The voucher is valid and attached."
                : "Wir sollten ihn an dem Tag verschicken, den Sie gewählt haben. Die Adresse dafür wurde gelöscht, deshalb geht er nicht mehr von selbst hinaus. Der Gutschein gilt und hängt an.",
            ),
            facts,
          ],
          "sheet",
        ),
    };
  }
  if (kind === "voucher.waiting" || kind === "voucher.undelivered") {
    if (left === 0 || !voucher.deliverTo || (kind === "voucher.waiting" && voucher.deliveredAt)) return { skip: "outdated" };
    const whom = h(voucher.deliverTo);
    const waits = kind === "voucher.waiting";
    return {
      to,
      label,
      message: () =>
        send(
          waits
            ? en ? `Your voucher from ${restaurant.name} has to wait` : `Ihr Gutschein von ${restaurant.name} wartet noch`
            : en ? `Your voucher from ${restaurant.name} did not arrive` : `Ihr Gutschein von ${restaurant.name} kam nicht an`,
          waits
            ? [
                headline(en ? "Your voucher has to wait" : "Ihr Gutschein wartet noch"),
                paragraph(
                  en
                    ? `${h(restaurant.name)} is closed right now, so we have not sent the voucher to ${whom} yet. It goes out as soon as the restaurant is open again.`
                    : `${h(restaurant.name)} ist gerade geschlossen, deshalb haben wir den Gutschein noch nicht an ${whom} geschickt. Er geht hinaus, sobald wieder geöffnet ist.`,
                ),
                facts,
              ]
            : [
                headline(en ? "Your voucher did not arrive" : "Ihr Gutschein kam nicht an"),
                paragraph(
                  en
                    ? `The email with the voucher could not be delivered to ${whom}. The voucher is valid and attached: please print it or pass it on yourself.`
                    : `Die E-Mail mit dem Gutschein konnte an ${whom} nicht zugestellt werden. Der Gutschein gilt und hängt an: Bitte drucken Sie ihn oder geben Sie ihn selbst weiter.`,
                ),
                facts,
              ],
          waits ? false : "sheet",
        ),
    };
  }
  if (kind === "voucher.gift") {
    if (left === 0) return { skip: "outdated" };
    return {
      to,
      label,
      message: () =>
        send(
          en ? `A voucher for you from ${restaurant.name}` : `Ein Gutschein für Sie von ${restaurant.name}`,
          [
            headline(name ? (en ? `For ${h(name)}` : `Für ${h(name)}`) : en ? "A voucher for you" : "Ein Gutschein für Sie"),
            ...(words ? [paragraph(h(words).replace(/\r?\n/g, "<br>"))] : []),
            facts,
            paragraph(en ? "Show the code at the restaurant. The voucher to print is attached." : "Zeigen Sie den Code im Restaurant. Zum Ausdrucken hängt der Gutschein an."),
          ],
          "sheet",
        ),
    };
  }
  // Sold over the counter there is no right of withdrawal.
  const online = voucher.soldBy === "online";
  const url = await withdrawalUrl();
  const day = voucher.deliverTo && !voucher.deliveredAt && voucher.deliverOn ? formatValidUntil(voucher.deliverOn, lang) : null;
  return {
    to,
    label,
    message: () =>
      send(
        `${voucherTitle(voucher.value, lang)} – ${restaurant.name}`,
        [
          headline(en ? "Your voucher" : "Ihr Gutschein"),
          ...(payload.newCode ? [paragraph(en ? "It has a new code. The old one no longer counts." : "Er hat einen neuen Code. Der alte gilt nicht mehr.")] : []),
          paragraph(en ? "The voucher to print is attached." : "Zum Ausdrucken hängt der Gutschein an."),
          ...(voucher.deliverTo && !voucher.giftFailedAt
            ? [
                paragraph(
                  day
                    ? en
                      ? `On ${day} we also send it to ${h(voucher.deliverTo)}.`
                      : `Am ${day} schicken wir ihn auch an ${h(voucher.deliverTo)}.`
                    : voucher.giftSentAt
                      ? en
                        ? `We also sent it to ${h(voucher.deliverTo)}.`
                        : `Wir haben ihn auch an ${h(voucher.deliverTo)} geschickt.`
                      : en
                        ? `We also send it to ${h(voucher.deliverTo)}.`
                        : `Wir schicken ihn auch an ${h(voucher.deliverTo)}.`,
                ),
              ]
            : []),
          facts,
          ...(online
            ? [
                paragraph(
                  `${en ? "The notice on your right of withdrawal is attached as text." : "Die Widerrufsbelehrung hängt als Text an."} <a href="${h(url)}">${withdrawalFunction(lang).start}</a>`,
                ),
              ]
            : []),
        ],
        online ? "sheet and notice" : "sheet",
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

/** The mail server took it. A buyer who was erased meanwhile leaves nobody's words behind. */
export async function giftSent(tx: Tx, voucherId: string, now: Date): Promise<void> {
  const [voucher] = await tx.update(vouchers).set({ giftSentAt: now, giftFailedAt: null }).where(eq(vouchers.id, voucherId)).returning();
  if (voucher && !voucher.buyerEmail) await forgetWords(tx, voucherId);
}

const forgetWords = (tx: Tx, voucherId: string) => tx.update(vouchers).set({ recipientName: "", message: "", deliverTo: null }).where(eq(vouchers.id, voucherId));

/** It did not get through, and is not tried again: the buyer can still pass it on. */
export async function giftFailed(tx: Tx, voucherId: string, now: Date): Promise<void> {
  const [voucher] = await tx.update(vouchers).set({ giftFailedAt: now }).where(eq(vouchers.id, voucherId)).returning();
  if (voucher?.buyerEmail) await queueVoucherMail(tx, "voucher.undelivered", voucher, { now });
  else if (voucher) await forgetWords(tx, voucherId);
}

/** Some restaurant that takes the voucher is open. Every table is named: in a select from one table Drizzle drops the name. */
const SOMEWHERE_OPEN = sql`EXISTS (
  SELECT 1 FROM "restaurants" r
  WHERE (r."id" = "vouchers"."restaurant_id" OR r."org_id" = "vouchers"."org_id")
    AND r."status"::text NOT IN (${sql.join(CLOSED.map((s) => sql`${s}`), sql`, `)})
)`;

/**
 * The cron: in the morning of the day, or as soon as possible after it. While
 * no restaurant is open it waits, and the buyer hears of that once. It also
 * waits while the buyer wants the money back.
 */
export async function deliverDue(now: Date = new Date()): Promise<number> {
  const today = dateStrInTz(now);
  const day = minuteOfDayInTz(now) >= FROM_MINUTE ? lte(vouchers.deliverOn, today) : lt(vouchers.deliverOn, today);
  const onTheDay = and(eq(vouchers.status, "active"), isNotNull(vouchers.deliverTo), isNull(vouchers.deliveredAt), day);
  await db.transaction(async (tx) => {
    const waiting = await tx
      .update(vouchers)
      .set({ waitToldAt: now })
      .where(and(onTheDay, isNull(vouchers.waitToldAt), not(SOMEWHERE_OPEN)))
      .returning();
    for (const voucher of waiting) if (voucher.buyerEmail) await queueVoucherMail(tx, "voucher.waiting", voucher, { now });
  });
  const due = and(onTheDay, SOMEWHERE_OPEN, not(withdrawnByBuyer()));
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
