import { describe, expect, it } from "vitest";
import { guestMagicLinkHtml, guestPasswordResetHtml } from "@/lib/email/templates";
import {
  guestAccountDeletedHtml,
  guestFirstPasswordHtml,
  guestPasswordChangedHtml,
} from "@/lib/email/account-mails";

const URL = "http://localhost:3200/my/magic/abc";

describe("mails about a guest account", () => {
  it("the link of a sign-up says that it confirms the address (V2G-307)", () => {
    const de = guestMagicLinkHtml({ lang: "de", firstName: "Greta", loginUrl: `${URL}?purpose=verify`, confirm: true });
    expect(de).toContain("E-Mail-Adresse best&auml;tigen");
    expect(de).toContain("dass diese E-Mail-Adresse Ihnen geh&ouml;rt");
    expect(de).not.toContain("Anmelden bei platzeo");
    const en = guestMagicLinkHtml({ lang: "en", firstName: "Greta", loginUrl: `${URL}?purpose=verify`, confirm: true });
    expect(en).toContain("Confirm your email address");
    expect(en).not.toContain("Sign in to platzeo");
  });

  it("a plain login link keeps its wording", () => {
    const de = guestMagicLinkHtml({ lang: "de", firstName: "Greta", loginUrl: URL });
    expect(de).toContain("Anmelden bei platzeo");
    expect(de).not.toContain("E-Mail-Adresse best&auml;tigen");
  });

  it.each([
    ["login link", (lang: "de" | "en") => guestMagicLinkHtml({ lang, firstName: "Greta <i>", loginUrl: URL })],
    ["confirmation", (lang: "de" | "en") => guestMagicLinkHtml({ lang, firstName: "Greta <i>", loginUrl: URL, confirm: true })],
    ["reset", (lang: "de" | "en") => guestPasswordResetHtml({ lang, firstName: "Greta <i>", resetUrl: URL })],
    ["first password", (lang: "de" | "en") => guestFirstPasswordHtml({ lang, firstName: "Greta <i>", setUrl: URL })],
    ["password changed", (lang: "de" | "en") => guestPasswordChangedHtml({ lang, firstName: "Greta <i>", resetUrl: URL })],
    ["account deleted", (lang: "de" | "en") => guestAccountDeletedHtml({ lang, firstName: "Greta <i>", cardsDeleted: 0 })],
  ])("%s greets with Guten Tag / Hello and escapes the name", (_name, html) => {
    const de = html("de");
    expect(de).toContain("Guten Tag Greta &lt;i&gt;,");
    expect(de).not.toContain("Hallo");
    expect(de).not.toContain("Greta <i>");
    expect(de).toContain('<html lang="de">');
    const en = html("en");
    expect(en).toContain("Hello Greta &lt;i&gt;,");
    expect(en).not.toMatch(/\bHi\b/);
    expect(en).toContain('<html lang="en">');
  });

  it("the deletion notice says whether the cards went too and carries no link into the account", () => {
    expect(guestAccountDeletedHtml({ lang: "de", firstName: "G", cardsDeleted: 0 })).toContain("bleiben g&uuml;ltig");
    const gone = guestAccountDeletedHtml({ lang: "de", firstName: "G", cardsDeleted: 2 });
    expect(gone).toContain("mit gel&ouml;scht");
    expect(gone).not.toContain("/my");
  });
});
