/**
 * PF-02: the activation mail of an account somebody else created says what
 * the account is for and who created it, where that is known.
 */
import { describe, expect, it } from "vitest";
import { USER_INVITE_SUBJECTS, userInviteHtml } from "@/lib/email/templates";

const base = { firstName: "Ines", inviteUrl: "https://platzeo.example/invite?token=abc" };

describe("activation mail of an invited account", () => {
  it("names the restaurant and the inviter for an owner the platform's wizard created", () => {
    const html = userInviteHtml({ ...base, restaurantName: "Gasthof Zum Löwen", inviterName: "Paula Plattform" });
    expect(html).toContain("Paula Plattform vom platzeo-Team hat das Restaurant <strong>Gasthof Zum Löwen</strong>");
    expect(html).toContain("als Inhaberin bzw. Inhaber eingetragen");
    expect(html).toContain("Konto aktivieren");
    expect(html).not.toContain("Sie wurden zu platzeo eingeladen");
  });

  it("names only the inviter for an account above the restaurants", () => {
    const html = userInviteHtml({ ...base, inviterName: "Paula Plattform" });
    expect(html).toContain("Paula Plattform vom platzeo-Team hat ein platzeo-Konto");
    expect(html).not.toContain("Restaurant <strong>");
  });

  it("names only the restaurant when nobody is known", () => {
    const html = userInviteHtml({ ...base, restaurantName: "Gasthof Zum Löwen", inviterName: "  " });
    expect(html).toContain("bei platzeo das Restaurant <strong>Gasthof Zum Löwen</strong> angelegt");
  });

  it("without either, as after a sign-up or on a re-send, it does not speak of an invitation (S2AC-3)", () => {
    for (const html of [userInviteHtml(base), userInviteHtml({ ...base, restaurantName: null, inviterName: null })]) {
      expect(html).toContain("Ihr Konto bei platzeo ist angelegt. Bitte aktivieren Sie Ihr Konto");
      expect(html).not.toContain("eingeladen");
    }
  });

  it("after a sign-up it thanks for the registration and names the restaurant (S2AC-3)", () => {
    const html = userInviteHtml({ ...base, restaurantName: "Gasthof Zum Löwen", occasion: "signup" });
    expect(html).toContain("vielen Dank f&uuml;r Ihre Registrierung bei platzeo");
    expect(html).toContain("Ihr Konto f&uuml;r das Restaurant <strong>Gasthof Zum Löwen</strong> ist angelegt");
    expect(html).not.toContain("eingeladen");
    expect(html).not.toContain("Einladung");
    expect(html).not.toContain("Administrator");
    expect(USER_INVITE_SUBJECTS.signup).toBe("Ihre Registrierung bei platzeo – Konto aktivieren");
  });

  it("a re-send says that the link is new, with and without a restaurant (S2AC-3)", () => {
    const named = userInviteHtml({ ...base, restaurantName: "<b>Wirt</b>", occasion: "resend" });
    expect(named).toContain("ein neuer Link, mit dem Sie Ihr platzeo-Konto f&uuml;r das Restaurant <strong>&lt;b&gt;Wirt&lt;/b&gt;</strong> aktivieren");
    expect(named).toContain("Links aus fr&uuml;heren E-Mails gelten nicht mehr");
    const plain = userInviteHtml({ ...base, occasion: "resend" });
    expect(plain).toContain("Ihr platzeo-Konto aktivieren");
    expect(plain).not.toContain("Einladung");
    expect(USER_INVITE_SUBJECTS.resend).toBe("Ihr neuer Aktivierungslink für platzeo");
    expect(USER_INVITE_SUBJECTS.invitation).toBe("Einladung zu platzeo – Konto aktivieren");
  });

  it("escapes both names", () => {
    const html = userInviteHtml({ ...base, restaurantName: "<b>Wirt</b> & Co", inviterName: "<script>x</script>" });
    expect(html).not.toContain("<script>x</script>");
    expect(html).not.toContain("<b>Wirt</b>");
    expect(html).toContain("&lt;b&gt;Wirt&lt;/b&gt; &amp; Co");
  });
});
