/**
 * PF-02: the activation mail of an account somebody else created says what
 * the account is for and who created it, where that is known.
 */
import { describe, expect, it } from "vitest";
import { userInviteHtml } from "@/lib/email/templates";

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

  it("escapes both names", () => {
    const html = userInviteHtml({ ...base, restaurantName: "<b>Wirt</b> & Co", inviterName: "<script>x</script>" });
    expect(html).not.toContain("<script>x</script>");
    expect(html).not.toContain("<b>Wirt</b>");
    expect(html).toContain("&lt;b&gt;Wirt&lt;/b&gt; &amp; Co");
  });
});
