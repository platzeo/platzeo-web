import { hasNulByte } from "@/lib/api-errors";
import { authorize } from "@/lib/permissions/authorize";
import { ensureLoyaltyProgram, issueCard, readLoyaltyProgram } from "@/lib/loyalty/issuance";
import { sendCardMail } from "@/lib/loyalty/card-mail";
import {
  CARD_LIST_LABELS,
  CARD_LIST_MAX_LIMIT,
  cardListParams,
  cardListQuerySchema,
  listCards,
} from "@/lib/loyalty/card-list";
import { unreadableBodyResponse, validationResponse } from "@/lib/loyalty/messages";
import { loyaltyWriteErrorResponse } from "@/lib/loyalty/write-guards";
import { STAFF_LOYALTY_CONSENT_TEXT } from "@/lib/consent-text";
import { z } from "zod";

const LIST_OVERRIDES = {
  limit: `Anzahl pro Seite: Bitte eine ganze Zahl von 0 bis ${CARD_LIST_MAX_LIMIT} angeben.`,
  offset: "Beginn der Seite: Bitte eine ganze Zahl ab 0 angeben.",
  q: "Suche: höchstens 200 Zeichen.",
};

/**
 * The card list, one page at a time: `{ cards, total, limit, offset,
 * counts }`. Search, status filter and sorting are done by the database
 * (lib/loyalty/card-list.ts has the parameters). Until finding LF-08 this
 * answered with every card of the programme as a bare array.
 */
export async function GET(req: Request) {
  const ctx = await authorize("loyalty.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const parsed = cardListQuerySchema.safeParse(cardListParams(new URL(req.url)));
  if (!parsed.success) return validationResponse(parsed.error.issues, CARD_LIST_LABELS, LIST_OVERRIDES);

  const program = await readLoyaltyProgram(restaurantId); // a read never creates the programme row
  // The QR token works like the card itself and the contact data makes the
  // list an export, so both need loyalty.export. The keys stay in the rows,
  // and the search does not look at contact data the role is not shown.
  const full = ctx.can("loyalty.export");

  return Response.json(await listCards(program, parsed.data, { full }));
}

const issueSchema = z.object({
  email: z.string().trim().email().max(255),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(50).optional(),
  sendEmail: z.boolean().optional().default(true),
  initialStamps: z.number().int().min(0).max(1000).optional(),
  initialPoints: z.number().int().min(0).max(1_000_000).optional(),
  expiresAt: z.union([z.string().datetime(), z.null()]).optional(),
  adminNotes: z.string().max(2000).optional(),
});

const ISSUE_LABELS = {
  email: "E-Mail",
  firstName: "Vorname",
  lastName: "Nachname",
  phone: "Telefon",
  initialStamps: "Startguthaben",
  initialPoints: "Startguthaben",
  expiresAt: "Gültig bis",
  adminNotes: "Interne Notiz",
};

export async function POST(req: Request) {
  const ctx = await authorize("loyalty.cards.issue");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body: unknown = await req.json().catch(() => undefined);
  // A NUL character is in no name or note; Postgres would answer it with an error.
  if (body === undefined || hasNulByte(body)) return unreadableBodyResponse();

  // A starting balance or an internal note is a manual correction. Decided on
  // the raw body so that it is refused before anything is validated.
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const isSet = (v: unknown) => v !== undefined && v !== null && v !== 0 && v !== "";
  if (isSet(raw.initialStamps) || isSet(raw.initialPoints) || isSet(raw.adminNotes)) {
    const denied = await ctx.require("loyalty.adjust");
    if (denied) return denied;
  }

  const parsed = issueSchema.safeParse(body);
  if (!parsed.success) return validationResponse(parsed.error.issues, ISSUE_LABELS);

  const program = await ensureLoyaltyProgram(restaurantId);
  // The same rule as on the public sign-up page.
  if (program.signupRequirePhone && !parsed.data.phone) {
    return Response.json(
      {
        error: "Telefon: Bitte ausfüllen. Die Telefonnummer ist für dieses Programm Pflicht.",
        code: "VALIDATION_FAILED",
        errors: { phone: "Bitte ausfüllen. Die Telefonnummer ist für dieses Programm Pflicht." },
      },
      { status: 400 },
    );
  }
  if (parsed.data.expiresAt && new Date(parsed.data.expiresAt).getTime() < Date.now()) {
    return Response.json(
      {
        error: "Gültig bis: Das Datum liegt in der Vergangenheit.",
        code: "VALIDATION_FAILED",
        errors: { expiresAt: "Das Datum liegt in der Vergangenheit." },
      },
      { status: 400 },
    );
  }

  // Said with a code, so that a client can tell it from other refusals
  // (W-129); `issueCard` checks again.
  if (!program.active) {
    return Response.json(
      {
        error: "Das Treueprogramm ist ausgeschaltet. Schalten Sie es ein, um Karten auszugeben.",
        code: "LOYALTY_PROGRAM_OFF",
      },
      { status: 409 },
    );
  }

  try {
    const expiresAt =
      parsed.data.expiresAt === undefined
        ? undefined
        : parsed.data.expiresAt === null
        ? null
        : new Date(parsed.data.expiresAt);

    const card = await issueCard({
      restaurantId,
      email: parsed.data.email,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      consent: true, // staff-issued; staff confirms consent on the form
      consentText: STAFF_LOYALTY_CONSENT_TEXT,
      initialStamps: parsed.data.initialStamps,
      initialPoints: parsed.data.initialPoints,
      expiresAt,
      adminNotes: parsed.data.adminNotes,
      by: ctx, // records loyalty.card.issued when the card is new
    });

    // A guest who has a card already is not mailed again without being
    // asked: staff see "hat bereits eine Karte" and can send it from there.
    let emailSent: boolean | null = null;
    if (parsed.data.sendEmail && card.created) {
      emailSent = (await sendCardMail(card.cardId)).sent;
    }

    // The QR token stays out of the answer: it is the card.
    return Response.json(
      {
        cardId: card.cardId,
        cardNumber: card.cardNumber,
        guestId: card.guestId,
        created: card.created,
        firstName: card.firstName,
        lastName: card.lastName,
        emailSent,
      },
      { status: card.created ? 201 : 200 },
    );
  } catch (err) {
    const refused = loyaltyWriteErrorResponse(err);
    if (refused) return refused;
    console.error("[loyalty] issue failed:", err);
    return Response.json(
      { error: "Die Karte konnte nicht ausgegeben werden. Bitte versuchen Sie es erneut.", code: "INTERNAL_ERROR" },
      { status: 500 },
    );
  }
}
