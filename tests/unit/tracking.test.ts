/** What the statistics services get: never what is in the page's query beyond the campaign, and only known ids. */
import { describe, expect, it } from "vitest";
import { matomoAddress, trackingSettings } from "@/lib/integrations/services";
import { matomoRequest, metaAddress, pageAddress } from "@/lib/integrations/tracking-client";

describe("the address of the page", () => {
  it("keeps the campaign and nothing else", () => {
    expect(pageAddress("https://alte-muehle.platzeo.de/?email=a%40b.de&utm_source=insta&token=x#top")).toBe(
      "https://alte-muehle.platzeo.de/?utm_source=insta",
    );
  });
});

describe("a booking", () => {
  const page = { address: "https://a.platzeo.de/", title: "A", referrer: "" };
  it("is counted with party size and status", () => {
    const { url, body } = matomoRequest({ url: "https://m.example.de/", siteId: "4" }, page, { name: "booked", partySize: 6, status: "pending" });
    expect(url).toBe("https://m.example.de/matomo.php");
    expect(Object.fromEntries(body)).toMatchObject({ idsite: "4", rec: "1", e_c: "Reservierung", e_a: "Reserviert", e_n: "pending", e_v: "6" });
    const meta = new URL(metaAddress("1234567890", page, { name: "booked", partySize: 6, status: "pending" }));
    expect(Object.fromEntries(meta.searchParams)).toEqual({
      id: "1234567890", ev: "Schedule", dl: page.address, "cd[num_items]": "6", "cd[status]": "pending", noscript: "1",
    });
  });
});

describe("what a restaurant enters", () => {
  it.each([
    ["GTM-ABC123"],
    ['G-1");alert(1)//'],
    ["UA-123-1"],
  ])("refuses %s as a Google Analytics id", (id) => expect(trackingSettings("ga4", { id }).ok).toBe(false));

  it("takes the address of Matomo as people copy it, https only", () => {
    expect(matomoAddress("stats.example.de/matomo/index.php?module=Login")).toBe("https://stats.example.de/matomo/");
    expect(matomoAddress("http://stats.example.de")).toBeNull();
    expect(matomoAddress("javascript:alert(1)")).toBeNull();
    expect(matomoAddress("https://user:pw@stats.example.de")).toBeNull();
  });
});
