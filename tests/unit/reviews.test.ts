/** When the mail that asks for a review goes out, and which address it may lead to. */
import { describe, expect, it } from "vitest";
import { zonedDateTime } from "@/lib/dates";
import { reviewDueAt, reviewUrl } from "@/lib/reviews/rules";

const visit = (time: string, durationMinutes = 120) => ({ startsAt: zonedDateTime("2027-03-27", time), durationMinutes });

describe("when", () => {
  it("is 11 o'clock on the next day, also over a clock change and after a night that ends past midnight", () => {
    // The clocks go forward in the night to 28 March 2027.
    expect(reviewDueAt(visit("19:00"), "next_day")).toEqual(zonedDateTime("2027-03-28", "11:00"));
    expect(reviewDueAt(visit("23:00", 180), "next_day")).toEqual(zonedDateTime("2027-03-28", "11:00"));
    expect(reviewDueAt(visit("19:00"), "two_days")).toEqual(zonedDateTime("2027-03-29", "11:00"));
  });

  it("is three hours after the end, but not between 21 and 9 o'clock", () => {
    expect(reviewDueAt(visit("12:00"), "same_day")).toEqual(zonedDateTime("2027-03-27", "17:00"));
    expect(reviewDueAt(visit("17:00"), "same_day")).toEqual(zonedDateTime("2027-03-28", "09:00"));
    expect(reviewDueAt(visit("20:00"), "same_day")).toEqual(zonedDateTime("2027-03-28", "09:00"));
  });
});

describe("the address", () => {
  it("is https, with or without typing it", () => {
    expect(reviewUrl(" g.page/r/abc/review ")).toBe("https://g.page/r/abc/review");
    for (const bad of ["http://g.page/r/abc", "javascript:alert(1)", "https://localhost/x", "https://a:b@g.page/", "", "zwei Wörter"]) {
      expect(reviewUrl(bad), bad).toBeNull();
    }
  });
});
