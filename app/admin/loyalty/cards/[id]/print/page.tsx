import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { loadAccessOverview } from "@/lib/permissions/overview";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function PrintableCardPage({ params }: Props) {
  const { id } = await params;
  // Same resolution as the API: the active restaurant, the role in it, and
  // the platform lock. The card carries the QR code and the guest's name, so
  // it needs the permission the card API needs.
  const overview = await loadAccessOverview();
  if (
    !overview ||
    !overview.restaurant ||
    overview.restaurant.locked ||
    !overview.permissions.includes("loyalty.read")
  ) {
    notFound();
  }
  const restaurantId = overview.restaurant.id;

  const [row] = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      restaurant: restaurants,
      guest: guests,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(and(eq(loyaltyCards.id, id), eq(restaurants.id, restaurantId)))
    .limit(1);

  if (!row) notFound();
  const { card, program, restaurant, guest } = row;
  const color = program.primaryColor || restaurant.primaryColor || "#14422b";
  const qr = await QRCode.toDataURL(card.qrToken, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 240,
  });

  return (
    <html lang="de">
      <head>
        <title>Druck · {card.cardNumber}</title>
        <style>{`
          @page { size: A6 landscape; margin: 4mm; }
          * { box-sizing: border-box; }
          body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 8mm; background: #f1f1ef; }
          .card {
            width: 85mm; height: 55mm;
            background: ${color}; color: white;
            border-radius: 3mm; padding: 5mm;
            display: grid; grid-template-columns: 1fr auto; gap: 4mm;
            box-shadow: 0 2mm 6mm rgba(0,0,0,0.12);
          }
          .card h1 { font-size: 11pt; margin: 0 0 1mm 0; font-weight: 700; letter-spacing: 0.3pt; }
          .card .reward { font-size: 9pt; opacity: 0.9; margin: 0; }
          .card .no { font-family: ui-monospace, monospace; font-size: 8pt; margin-top: auto; opacity: 0.85; }
          .card .slug { font-size: 18pt; font-weight: 700; margin: 0; letter-spacing: 1pt; }
          .qr { background: white; padding: 2mm; border-radius: 2mm; align-self: start; }
          .qr img { display: block; width: 30mm; height: 30mm; }
          .meta { font-size: 7pt; opacity: 0.75; margin-top: 1mm; }
          .hint { margin-top: 6mm; font-size: 9pt; color: #555; }
          @media print { body { background: white; padding: 0; } .hint { display: none; } }
        `}</style>
      </head>
      <body>
        <div className="card">
          <div style={{ display: "flex", flexDirection: "column" }}>
            <h1>{restaurant.name}</h1>
            <p className="reward">{program.rewardTitle}</p>
            <p className="slug">{program.slug}</p>
            <p className="no">{card.cardNumber}</p>
            <p className="meta">{guest.firstName} {guest.lastName}</p>
          </div>
          <div className="qr">
            <img src={qr} alt="" />
          </div>
        </div>
        <p className="hint">Zum Drucken: Strg+P (Mac: Cmd+P). Seitengröße A6 quer, ohne Rand.</p>
      </body>
    </html>
  );
}
