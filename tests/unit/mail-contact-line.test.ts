/**
 * The last line of a guest mail: how the guest reaches the restaurant
 * (findings S2GU-03 and FG-01). The sender is a no-reply mailbox, so the
 * line must not promise a way that does not exist.
 */
import { describe, expect, it } from "vitest";
import { htmlToText } from "@/lib/email/text";
import {
  bookingCancelledHtml,
  bookingConfirmedHtml,
  bookingVerificationHtml,
  eventSignupConfirmedHtml,
  resourceBookingConfirmedHtml,
} from "@/lib/email/templates";
import { reservationReopenedHtml } from "@/lib/email/reservation-reopened";
import { resourceBookingCancelledByRestaurantHtml } from "@/lib/email/resource-booking-cancelled";

const base = {
  lang: "de" as const,
  guestName: "Erika Müller",
  restaurantName: "Neue Stube",
  restaurantAddress: "",
  restaurantPhone: "",
  date: "Freitag, 16. Oktober 2026",
  time: "19:00",
  partySize: 4,
  manageUrl: "https://neue-stube.platzeo.example/manage?token=abc",
};

const text = (html: string) => htmlToText(html).replace(/\s+/g, " ");

describe("contact line of a guest mail", () => {
  it("names the phone number, and says so when an answer would go nowhere", () => {
    const withBoth = text(bookingConfirmedHtml({ ...base, restaurantPhone: "0611 123456", restaurantEmail: "info@neue-stube.example" }));
    expect(withBoth).toContain("erreichen Sie Neue Stube unter 0611 123456.");
    expect(withBoth).not.toContain("nicht antworten");

    const phoneOnly = text(bookingConfirmedHtml({ ...base, restaurantPhone: "0611 123456" }));
    expect(phoneOnly).toContain("erreichen Sie Neue Stube unter 0611 123456. Auf diese E-Mail können Sie nicht antworten.");
  });

  it("offers an answer to the mail when the restaurant has an address but no phone", () => {
    const mail = text(bookingConfirmedHtml({ ...base, restaurantEmail: "info@neue-stube.example" }));
    expect(mail).toContain("erreichen Sie Neue Stube mit einer Antwort auf diese E-Mail.");
    expect(mail).not.toContain("nicht antworten");
    const en = text(bookingConfirmedHtml({ ...base, lang: "en", restaurantEmail: "info@neue-stube.example" }));
    expect(en).toContain("please contact Neue Stube by replying to this email.");
  });

  it("says that the mail cannot be answered when there is neither, and points to the link", () => {
    const mail = text(bookingConfirmedHtml(base));
    expect(mail).not.toMatch(/erreichen Sie Neue Stube\s*\./);
    expect(mail).toContain("Auf diese E-Mail können Sie nicht antworten. Ansehen und stornieren können Sie über den Link oben.");
    const en = text(bookingConfirmedHtml({ ...base, lang: "en" }));
    expect(en).toContain("You cannot reply to this email. Use the link above to view or cancel.");
  });

  it("does not point to a link the mail does not have", () => {
    const mail = text(bookingCancelledHtml({ ...base, manageUrl: undefined }));
    expect(mail).toContain("Auf diese E-Mail können Sie nicht antworten. Bei Fragen wenden Sie sich bitte direkt an Neue Stube.");
    expect(mail).not.toContain("Link oben");
  });

  it("treats something that is no address as none", () => {
    expect(text(bookingConfirmedHtml({ ...base, restaurantEmail: "keine" }))).toContain("nicht antworten");
  });

  it("holds for the other guest mails too", () => {
    const common = { lang: "de" as const, guestName: "Erika Müller", restaurantName: "Neue Stube", restaurantPhone: "" };
    const mails = [
      bookingVerificationHtml({ ...common, verifyUrl: "https://neue-stube.platzeo.example/verify?token=x", date: base.date, time: "19:00", partySize: 2 }),
      eventSignupConfirmedHtml({ ...common, eventTitle: "Weinabend", date: base.date, time: "19:00", partySize: 2, manageUrl: base.manageUrl }),
      resourceBookingConfirmedHtml({
        ...common,
        resourceName: "Kegelbahn",
        date: base.date,
        time: "15:00",
        endTime: "16:00",
        partySize: 2,
        priceCents: 0,
        manageUrl: base.manageUrl,
        pending: false,
      }),
      reservationReopenedHtml({
        restaurantId: "r",
        guestEmail: "erika@example.test",
        guestFirstName: "Erika",
        guestLastName: "Müller",
        restaurantName: "Neue Stube",
        date: "2026-10-16",
        time: "19:00",
        partySize: 2,
      }),
      resourceBookingCancelledByRestaurantHtml({
        restaurantId: "r",
        to: "erika@example.test",
        guestName: "Erika Müller",
        restaurantName: "Neue Stube",
        resourceName: "Kegelbahn",
        startsAt: new Date("2026-10-16T13:00:00Z"),
        endsAt: new Date("2026-10-16T14:00:00Z"),
        partySize: 2,
      }),
    ];
    for (const html of mails) expect(text(html)).toContain("Auf diese E-Mail können Sie nicht antworten.");
    // With an address, each of them offers the answer instead.
    const answerable = text(
      eventSignupConfirmedHtml({
        ...common,
        restaurantEmail: "info@neue-stube.example",
        eventTitle: "Weinabend",
        date: base.date,
        time: "19:00",
        partySize: 2,
        manageUrl: base.manageUrl,
      }),
    );
    expect(answerable).toContain("erreichen Sie Neue Stube mit einer Antwort auf diese E-Mail.");
  });
});

describe("the mail for a second sign-up of the same address (S2GU-02)", () => {
  const data = {
    lang: "de" as const,
    guestName: "Vera Wein",
    restaurantName: "Neue Stube",
    restaurantPhone: "",
    eventTitle: "Weinabend",
    date: "Freitag, 16. Oktober 2026",
    time: "19:00",
    partySize: 1,
    manageUrl: "https://neue-stube.platzeo.example/manage?event_token=abc",
  };

  it("says that the first sign-up stands and how to change it", () => {
    const mail = text(eventSignupConfirmedHtml({ ...data, repeated: true }));
    expect(mail).toContain("Sie sind bereits angemeldet");
    expect(mail).toContain("Sie gilt unverändert weiter; eine zweite wurde nicht angelegt.");
    expect(mail).toContain("stornieren Sie die Anmeldung über den Link und melden Sie sich neu an");
    expect(mail).not.toContain("ist bestätigt");
    const en = text(eventSignupConfirmedHtml({ ...data, lang: "en", repeated: true }));
    expect(en).toContain("You are already signed up");
    expect(en).toContain("It stands as it is; no second one was made.");
  });

  it("leaves the first confirmation as it was", () => {
    const mail = text(eventSignupConfirmedHtml(data));
    expect(mail).toContain("Anmeldung bestätigt");
    expect(mail).not.toContain("bereits");
  });
});
