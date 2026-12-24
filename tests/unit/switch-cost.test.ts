import { expect, it } from "vitest";
import { monthlyCost } from "@/app/wechseln/cost";

it("reads numbers as Germans write them, and says so when it cannot", () => {
  const typed = { reservations: "1.250", guests: "2,5", fee: "1,50", base: "1.250,00" };
  expect(monthlyCost(typed)).toMatchObject({ problems: {}, todayCents: 593_750, plan: { id: "kette" } });

  // Not a fee of zero.
  const unreadable = monthlyCost({ ...typed, fee: "1,50 je Gast" });
  expect(unreadable.problems.fee).toContain("Bitte");
  expect(unreadable.todayCents).toBeNull();
});
