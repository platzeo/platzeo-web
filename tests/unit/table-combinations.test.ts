import { describe, expect, it } from "vitest";
import { fittingCombinations, tableCombinations, type CombinableTable } from "@/lib/table-combinations";

const table = (id: string, min: number, max: number, combinableWith: string[], lost: Record<string, number> = {}): CombinableTable => ({
  id,
  minCapacity: min,
  maxCapacity: max,
  combinableWith,
  combiSeatsLost: lost,
});
const shape = (tables: CombinableTable[]) =>
  tableCombinations(tables).map((c) => `${c.tables.map((t) => t.id).join("+")} ${c.minCapacity}-${c.maxCapacity}`);

describe("tables that can be pushed together", () => {
  it("makes pairs and groups of three, each once, when all of them know each other", () => {
    const all = [table("a", 1, 2, ["b", "c"]), table("b", 1, 2, ["a", "c"]), table("c", 2, 4, ["a", "b"])];
    expect(shape(all).sort()).toEqual(["a+b 2-4", "a+b+c 4-8", "a+c 3-6", "b+c 3-6"]);
  });

  it("makes no group of three over a middle table, and no pair only one side knows", () => {
    expect(shape([table("a", 1, 2, ["b"]), table("b", 1, 2, ["a", "c"]), table("c", 1, 2, ["b"])])).toEqual([
      "a+b 2-4",
      "b+c 2-4",
    ]);
    expect(shape([table("a", 1, 2, ["b"]), table("b", 1, 2, [])])).toEqual([]);
  });

  it("takes off the seats lost on both sides of every pair", () => {
    const all = [
      table("a", 2, 4, ["b", "c"], { b: 1 }),
      table("b", 2, 4, ["a", "c"], { a: 1, c: 1 }),
      table("c", 2, 4, ["a", "b"]),
    ];
    expect(shape(all).sort()).toEqual(["a+b 2-6", "a+b+c 3-9", "a+c 4-8", "b+c 3-7"]);
  });

  it("puts the smallest fit first and leaves out what does not fit", () => {
    const all = [table("a", 2, 6, ["b", "c"]), table("b", 1, 2, ["a", "c"]), table("c", 1, 3, ["a", "b"])];
    const names = (n: number) =>
      fittingCombinations(tableCombinations(all), n).map((c) => c.tables.map((t) => t.id).join("+"));
    expect(names(5)).toEqual(["b+c", "a+b", "a+c", "a+b+c"]);
    expect(names(10)).toEqual(["a+b+c"]);
    expect(names(12)).toEqual([]);
  });
});
