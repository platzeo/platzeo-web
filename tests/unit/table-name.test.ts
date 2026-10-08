/**
 * Two tables with one name could be created without a word. The table routes
 * now refuse that; this is the comparison they use.
 */
import { describe, expect, it } from "vitest";
import { sameTableName, tableNameTakenMessage, tableNameTakenResponse } from "@/lib/table-name";

describe("sameTableName", () => {
  it("ignores case and spaces around and inside the name", () => {
    expect(sameTableName("T1", "t1")).toBe(true);
    expect(sameTableName("T1", " T1 ")).toBe(true);
    expect(sameTableName("Tisch 1", "tisch   1")).toBe(true);
    expect(sameTableName("Stammtisch", "STAMMTISCH")).toBe(true);
  });

  it("knows umlauts in both cases and both Unicode forms", () => {
    expect(sameTableName("Mühle", "MÜHLE")).toBe(true);
    // "ü" as one code point and as u + combining diaeresis.
    expect(sameTableName("Mühle", "Mühle")).toBe(true);
  });

  it("keeps different names apart", () => {
    expect(sameTableName("T1", "T10")).toBe(false);
    expect(sameTableName("Tisch 1", "Tisch1")).toBe(false);
    expect(sameTableName("Mühle", "Muhle")).toBe(false);
  });
});

describe("the refusal", () => {
  it("is a 409 with a German sentence for the name field", async () => {
    const res = tableNameTakenResponse(" T1 ");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("TABLE_NAME_TAKEN");
    expect(body.error).toBe(tableNameTakenMessage("T1"));
    expect(body.error).toBe("Es gibt bereits einen Tisch mit dem Namen „T1“. Bitte wählen Sie einen anderen Namen.");
    expect(body.errors).toEqual({ name: body.error });
  });
});
