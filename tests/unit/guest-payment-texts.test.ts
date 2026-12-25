import { describe, expect, it } from "vitest";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import { guaranteeHint } from "@/lib/payments/guarantee";
import { beforeCancelText, cancelledPaymentText, freeUntilText } from "@/lib/payments/guest-texts";

const NB = "\u00a0";
const plain = (text: string | null) => text?.replaceAll(NB, " ");

describe("what guests read about a card or a deposit", () => {
  const rule = { fromPartySize: 6, centsPerPerson: 2000 };
  const deadline = new Date("2027-01-08T18:00:00Z");
  const [card, deposit] = [{ kind: "card" as const, cents: 16_000 }, { kind: "deposit" as const, cents: 16_000 }];

  it.each([
    [guaranteeHint({ kind: "card", ...rule }, "de"), "Ab 6 Personen sichern wir den Tisch mit einer Karte. Abgebucht wird nur, wenn Sie nicht kommen oder zu spät absagen."],
    [guaranteeHint({ kind: "card", ...rule }, "en"), "For 6 or more guests we hold the table with a card. It is only charged if you don't come or cancel too late."],
    [guaranteeHint({ kind: "deposit", ...rule }, "de"), "Ab 6 Personen: 20 € Anzahlung pro Person, wird mit Ihrer Rechnung verrechnet."],
    [guaranteeHint({ kind: "deposit", ...rule }, "en"), "For 6 or more guests: €20 deposit per person, taken off your bill."],
    [freeUntilText(deadline, "de"), "Kostenlos stornierbar bis Fr., 8.1., 19:00 Uhr."],
    [freeUntilText(deadline, "en"), "Free cancellation until Fri 8 Jan, 7 pm."],
    [beforeCancelText(card, false, "de"), "Ihre Karte wird gelöscht, es wird nichts berechnet."],
    [beforeCancelText(card, false, "en"), "Your card is removed, nothing is charged."],
    [beforeCancelText(deposit, false, "de"), "Sie erhalten 160 € zurück, meist in 5 bis 10 Tagen."],
    [beforeCancelText(deposit, false, "en"), "You get €160 back, usually within 5 to 10 days."],
    [beforeCancelText(card, true, "de"), "Die kostenlose Frist ist abgelaufen. Das Restaurant kann bis zu 160 € berechnen. Bitte sagen Sie trotzdem ab, damit der Tisch frei wird."],
    [beforeCancelText(card, true, "en"), "The free cancellation period is over. The restaurant may charge up to €160. Please cancel anyway, so that someone else can have the table."],
    [beforeCancelText(deposit, true, "de"), "Die Anzahlung von 160 € wird nicht erstattet."],
    [beforeCancelText(deposit, true, "en"), "The €160 deposit is not refunded."],
  ])("%s", (text, wanted) => expect(plain(text)).toBe(wanted));

  it("says after a cancellation what became of the money, from what is recorded", () => {
    const paid = { kind: "deposit" as const, status: "paid", amount: 16_000, paid: 16_000, refunded: 0 };
    expect(plain(cancelledPaymentText({ ...paid, refunded: 16_000 }, "de"))).toContain("Sie erhalten 160 € zurück");
    expect(plain(cancelledPaymentText(paid, "de"))).toContain("wird nicht erstattet");
    const saved = { kind: "card" as const, status: "secured", amount: 16_000, paid: 0, refunded: 0 };
    expect(plain(cancelledPaymentText(saved, "de"))).toContain("kann bis zu 160 € berechnen");
    expect(cancelledPaymentText({ ...saved, status: "released" }, "de")).toContain("nichts berechnet");
    expect(cancelledPaymentText({ ...saved, status: "skipped" }, "de")).toBeNull();
  });
});

it("reads amounts as people type them", () => {
  expect(["160", "12,50", "12.5", " 7 ", "0,05"].map(parseEuro)).toEqual([16_000, 1250, 1250, 700, 5]);
  for (const junk of ["", "-5", "12,505", "1.000", "zehn", "1e3"]) expect(parseEuro(junk)).toBeNull();
  expect([16_000, 1250].map(euroText)).toEqual(["160", "12,50"]);
});
