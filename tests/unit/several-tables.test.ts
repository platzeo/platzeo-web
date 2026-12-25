import { describe, expect, it } from "vitest";
import { nextTableName, severalTableNames } from "@/lib/table-name";

describe("several tables at once", () => {
  it("goes on where the tables there are end", () => {
    expect(nextTableName(["T1", "T11", "T9", "Bar 3", "Stammtisch"])).toEqual({ prefix: "T", number: 12 });
    expect(nextTableName(["Tisch 1", "Tisch 2"])).toEqual({ prefix: "Tisch ", number: 3 });
    expect(nextTableName([])).toEqual({ prefix: "Tisch ", number: 1 });
  });
  it("names them", () => {
    expect(severalTableNames("T", 9, 3)).toEqual(["T9", "T10", "T11"]);
    expect(severalTableNames("", 12, 1)).toEqual(["12"]);
  });
});
