import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  BOOKING_FONTS,
  CUSTOM_CSS_MAX_LENGTH,
  DARK_SURFACE_VARS,
  DEFAULT_PRIMARY_COLOR,
  HERO_IMAGE_OVERLAY,
  LIGHT_SURFACE_VARS,
  MIN_TEXT_CONTRAST,
  accentContrast,
  buildScopedBookingCss,
  computeBookingVars,
  contrastRatio,
  customCssProblem,
  darkenHex,
  hexToRgb,
  isBookingFont,
  isValidHex,
  lightenHex,
  luminance,
  mixHex,
  normalizeHexInput,
  normalizeThemeMode,
  primaryAccentColor,
  primaryFillColors,
  sanitizeCustomCss,
} from "@/lib/booking-styling";

// Every stylesheet carries this rule (the focus line of an input in the
// readable accent colour); the tests below look at what comes on top of it.
const FOCUS_RULE = ".s .input-underline:focus { border-bottom-color: var(--color-primary-text); }";
const withoutFocusRule = (css: string) =>
  css.split("\n").filter((line) => line !== FOCUS_RULE).join("\n");

describe("booking fonts", () => {
  it("offers the five fonts and nothing else", () => {
    expect([...BOOKING_FONTS]).toEqual(["Inter", "DM Sans", "Playfair Display", "Lora", "Space Grotesk"]);
    for (const font of BOOKING_FONTS) expect(isBookingFont(font), font).toBe(true);
    for (const other of [null, undefined, "", "Comic Sans MS", "inter", "toString", "constructor"]) {
      expect(isBookingFont(other), String(other)).toBe(false);
    }
  });

  // AC-006: the fonts used to come from fonts.googleapis.com, which sent
  // every visitor's IP address to Google. They are files of this app now.
  it("declares every font with files of this app", () => {
    const dir = path.join(process.cwd(), "components/booking/fonts");
    const css = readFileSync(path.join(dir, "booking-fonts.css"), "utf8");
    // Inter is the app's own UI font (next/font in the root layout); the
    // other four are declared here.
    const declared = BOOKING_FONTS.filter((font) => font !== "Inter");
    for (const font of declared) {
      expect(css, font).toContain(`font-family: "${font}";`);
    }
    expect(css).not.toContain('font-family: "Inter";');
    expect(readFileSync(path.join(process.cwd(), "app/layout.tsx"), "utf8")).toMatch(/variable: "--font-inter"/);
    expect(buildScopedBookingCss({ scope: "s", fontFamily: "Inter" })).toContain('.s { font-family: var(--font-inter), "Inter", system-ui, sans-serif; }');
    const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
    expect(urls.length).toBe(declared.length * 2);
    for (const url of urls) {
      expect(url, url).toMatch(/^\.\/[a-z-]+\.woff2$/);
      expect(existsSync(path.join(dir, url)), url).toBe(true);
    }
  });

  it("names no font host anywhere in the styling code or the page policy", () => {
    const root = process.cwd();
    for (const file of [
      "lib/booking-styling.ts",
      "components/booking/booking-page-shell.tsx",
      "components/booking/fonts/booking-fonts.css",
      "app/[slug]/manage/page.tsx",
      "app/[slug]/verify/page.tsx",
    ]) {
      const text = readFileSync(path.join(root, file), "utf8");
      expect(text, file).not.toMatch(/https?:\/\/fonts\.(googleapis|gstatic)\.com/);
    }
    // The CSP must not allow them either, or a later change could bring
    // them back unnoticed. (Comments may mention the hosts.)
    const config = readFileSync(path.join(root, "next.config.ts"), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    expect(config).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });
});

// Every way custom CSS could make a guest's browser fetch from another
// server. All of them are refused on save and emptied when stored CSS is
// rendered.
const FOREIGN_CSS = [
  "background-image: url(https://evil.example/track.png);",
  "p{background:url('http://evil.example/a.png')}",
  "p{background:url(//evil.example/a.png)}",
  'p{background:URL(  "HTTPS://evil.example/a.png"  )}',
  "p{background:url( https://evil.example/a.png )}",
  // one slash, no slash, a tab inside the scheme, a space in front
  "p{background:url(https:/evil.example/a.png)}",
  "p{background:url(https:evil.example/a.png)}",
  "p{background:url('ht\ttps://evil.example/a.png')}",
  "p{background:url(' //evil.example/a.png')}",
  "p{background:url(/\t/evil.example/a.png)}",
  // a comment is not a comment inside url(…)
  "p{background:url(https:/**/evil.example/a.png)}",
  // plain strings: no url() needed
  "background-image: image-set('https://evil.example/a.png' 1x);",
  'p{background-image: image-set("//evil.example/a.png" 1x, "/uploads/b.png" 2x)}',
  'p{background-image: -webkit-image-set("https://evil.example/a.png" 1x)}',
  'p{background-image: IMAGE-SET("https://evil.example/a.png" 1x)}',
  'p{background-image: image-set/**/("https://evil.example/a.png" 1x)}',
  'p{background-image: image("https://evil.example/a.png", red)}',
  'p{background-image: cross-fade(image-set("https://evil.example/a.png" 1x), url(/uploads/b.png), 50%)}',
  "p{background-image: cross-fade(url(https://evil.example/a.png), url(/uploads/b.png), 50%)}",
  "p{background-image: -webkit-cross-fade(url(/uploads/b.png), url(https://evil.example/a.png), 50%)}",
  'p{background-image: src("https://evil.example/a.png")}',
  // through a custom property
  'p{--pic: "https://evil.example/a.png"; background-image: image-set(var(--pic) 1x)}',
  // fonts and other properties that load a file
  '@font-face { font-family: "X"; src: url(https://evil.example/x.woff2) format("woff2"); }',
  '@font-face { font-family: "X"; src: url("//evil.example/x.woff2"); }',
  'p{cursor: url("https://evil.example/c.cur"), auto}',
  "li{list-style-image: url(https://evil.example/l.png)}",
  'p{mask-image: url("https://evil.example/m.svg")}',
  'p{content: url("https://evil.example/c.png")}',
  'p{filter: url("https://evil.example/f.svg#f")}',
];

describe("sanitizeCustomCss", () => {
  it("returns acceptable CSS unchanged", () => {
    const css = [
      "h1 { letter-spacing: 0.02em; }",
      ".gradient-primary:hover { opacity: .9 }",
      "/* a comment */ p span { color: #14422b; }",
      "@media (max-width: 600px) { h1 { font-size: 20px; } }",
      'a::after { content: "→"; }',
    ].join("\n");
    expect(sanitizeCustomCss(css)).toBe(css);
  });

  it("treats empty input as no CSS", () => {
    expect(sanitizeCustomCss(null)).toBe("");
    expect(sanitizeCustomCss(undefined)).toBe("");
    expect(sanitizeCustomCss("")).toBe("");
    expect(sanitizeCustomCss("   \n\t")).toBe("");
    expect(sanitizeCustomCss(42 as unknown as string)).toBe("");
  });

  it("rejects CSS above the length limit", () => {
    const rule = "p{color:red}";
    const atLimit = rule.repeat(Math.floor(CUSTOM_CSS_MAX_LENGTH / rule.length));
    expect(sanitizeCustomCss(atLimit)).toBe(atLimit);
    expect(sanitizeCustomCss("a".repeat(CUSTOM_CSS_MAX_LENGTH + 1))).toBe("");
  });

  it("rejects anything that could close the style element", () => {
    expect(sanitizeCustomCss("p{} </style><script>alert(1)</script>")).toBe("");
    expect(sanitizeCustomCss("p{} </STYLE >")).toBe("");
    expect(sanitizeCustomCss("p{content:'<'}")).toBe("");
  });

  // Documented rule: both angle brackets are refused. That also refuses the
  // child combinator (`ul > li`), which is ordinary CSS; see finding TT-007.
  it("rejects both angle brackets, including the child combinator", () => {
    expect(sanitizeCustomCss("ul > li { margin: 0 }")).toBe("");
    expect(sanitizeCustomCss("ul < li { margin: 0 }")).toBe("");
  });

  it("rejects backslash escapes", () => {
    expect(sanitizeCustomCss("p{content:'\\3c /style\\3e'}")).toBe("");
    expect(sanitizeCustomCss("@\\69mport url(x.css);")).toBe("");
  });

  it("rejects remote stylesheets and legacy script vectors", () => {
    const rejected = [
      "@import url(https://evil.example/x.css);",
      '@IMPORT "https://evil.example/x.css";',
      '@charset "utf-7";',
      "p{width:expression(alert(1))}",
      "p{width:EXPRESSION (alert(1))}",
      "p{background:url(javascript:alert(1))}",
      "p{background:url('JavaScript :alert(1)')}",
      "p{background:url(vbscript:msgbox(1))}",
      "p{-moz-binding:url(https://evil.example/x.xml#x)}",
      "p{behavior:url(x.htc)}",
    ];
    for (const css of rejected) expect(sanitizeCustomCss(css), css).toBe("");
  });

  it("finds banned tokens that are split by comments", () => {
    expect(sanitizeCustomCss("@im/**/port url(https://evil.example/x.css);")).toBe("");
    expect(sanitizeCustomCss("p{width:expr/* */ession(alert(1))}")).toBe("");
  });

  it("allows paths of the app and data:image, and no other scheme", () => {
    const allowed = [
      'p{background:url("/uploads/a.png")}',
      "p{background:url(a.png)}",
      "p{background:url(data:image/png;base64,AAAA)}",
      "p{background:image-set('/uploads/a.png' 1x, '/uploads/b.png' 2x)}",
      '@font-face { font-family: "Haus"; src: url("/uploads/haus.woff2") format("woff2"); }',
    ];
    for (const css of allowed) expect(sanitizeCustomCss(css), css).toBe(css);

    const rejected = [
      "p{background:url(data:text/html;base64,AAAA)}",
      "p{background:url(file:///etc/passwd)}",
      "p{background:url(ftp://evil.example/a.png)}",
      "p{background:url(  'data:application/javascript,alert(1)'  )}",
    ];
    for (const css of rejected) expect(sanitizeCustomCss(css), css).toBe("");
  });

  // AC-020: stored CSS used to keep rendering an address of another server
  // "until the next edit". Nothing a guest's browser would fetch elsewhere
  // is rendered now; the address is emptied and the rest keeps working.
  it("empties addresses of other servers and keeps the rest of the CSS", () => {
    expect(sanitizeCustomCss("p{background:url(https://cdn.example/a.png)}")).toBe('p{background:url("")}');
    expect(sanitizeCustomCss("p{background:URL(  'http://cdn.example/a.png' )}")).toBe("p{background:URL(  '' )}");
    expect(sanitizeCustomCss('h1 { color: red } p { background-image: image-set("https://cdn.example/a.png" 1x); } h2 { margin: 0 }')).toBe(
      'h1 { color: red } p { background-image: image-set("" 1x); } h2 { margin: 0 }',
    );
    for (const css of FOREIGN_CSS) {
      const out = sanitizeCustomCss(css);
      expect(out, css).not.toMatch(/evil\.example/i);
      expect(out, css).not.toMatch(/https?:/i);
    }
  });

  it("rejects unbalanced braces that would close or leave open the scope wrapper", () => {
    expect(sanitizeCustomCss("} body { display: none } .x {")).toBe("");
    expect(sanitizeCustomCss("p { color: red")).toBe("");
    expect(sanitizeCustomCss("p { color: red }}")).toBe("");
    expect(sanitizeCustomCss("@media print { p { color: red } }")).not.toBe("");
  });

  it("is not fooled by a brace hidden in a comment", () => {
    expect(sanitizeCustomCss("/* } */ p { color: red }")).not.toBe("");
    expect(sanitizeCustomCss("p { color: red } /* { */")).not.toBe("");
  });

  // A string may contain `/*`. The check strips "comments" before counting
  // braces, the browser does not see a comment there, so the hidden `}`
  // closes the scope wrapper and the rule after it applies to the whole page.
  it("rejects a closing brace hidden behind a comment opener inside a string", () => {
    const escaping = 'content: "/*"; } body { display: none } .x { content: "*/";';
    expect(sanitizeCustomCss(escaping)).toBe("");
  });

  // Browsers remove tabs and newlines from URLs before parsing them, so
  // `java<TAB>script:` is a javascript: URL although it has no "scheme" for
  // the check. Not exploitable in current browsers; the documented rule
  // ("no scheme other than http(s) or data:image") is still not met.
  it("rejects a url() scheme that is split by a tab", () => {
    expect(sanitizeCustomCss("p{background:url('java\tscript:alert(1)')}")).toBe("");
  });
});

describe("customCssProblem (what the admin is told on save)", () => {
  it("accepts empty and ordinary CSS", () => {
    for (const css of [null, undefined, "", "  ", "letter-spacing: 0.02em;", "h1 { text-transform: uppercase; }", 'p{background:url("/uploads/a.png")}', "p{background:url(data:image/png;base64,AAAA)}"]) {
      expect(customCssProblem(css), String(css)).toBeNull();
    }
  });

  // AC-020: a background image from another server hands every visitor's
  // IP address to that server. `url()` was refused, but `image-set()` takes
  // a plain string and got an address past the check.
  it("refuses addresses of other servers, however they are written", () => {
    for (const css of FOREIGN_CSS) {
      expect(customCssProblem(css), css).toMatch(/keine Adressen anderer Server/);
    }
  });

  it("does not take ordinary text or an attribute selector for an address", () => {
    for (const css of [
      'a::after { content: "Hinweis: nur mit Reservierung"; }',
      'a::after { content: " (siehe www.beispiel.example)"; }',
      'a[href^="https://"] { text-decoration: underline; }',
      "a[href^='http://www.beispiel.example'] { color: inherit; }",
      'p { grid-template-columns: [full-start] 1fr [full-end]; }',
    ]) {
      expect(customCssProblem(css), css).toBeNull();
      expect(sanitizeCustomCss(css), css).toBe(css);
    }
    // A bracket does not hide an address that is loaded.
    expect(customCssProblem('p { background: image-set(["https://evil.example/a.png"] 1x) } q[x] { background: image-set("https://evil.example/a.png" 1x) }')).toMatch(/keine Adressen/);
    expect(customCssProblem("a[x] { background: url(https://evil.example/a.png) }")).toMatch(/keine Adressen/);
    expect(customCssProblem("[ p { background: url(https://evil.example/a.png) }")).toMatch(/keine Adressen/);
  });

  // AC-012: the admin only saw "Validation failed".
  it("says in German what is wrong", () => {
    expect(customCssProblem("color: ;;; {{{ nonsense")).toMatch(/schließende Klammer/);
    expect(customCssProblem("} body { display:none } .x {")).toMatch(/ohne passende öffnende/);
    expect(customCssProblem("ul > li { margin: 0 }")).toMatch(/< und >/);
    expect(customCssProblem("@import url(x.css);")).toMatch(/@import/);
    expect(customCssProblem("p{content:'\\3c'}")).toMatch(/Schrägstrich/);
    expect(customCssProblem("p{background:url(javascript:alert(1))}")).toMatch(/nicht erlaubte Anweisung/);
    expect(customCssProblem('p{content:"open}')).toMatch(/nicht geschlossen/);
    expect(customCssProblem("p{background:url(/uploads/a.png}")).toMatch(/nicht geschlossen/);
    expect(customCssProblem("a".repeat(CUSTOM_CSS_MAX_LENGTH + 1))).toMatch(/zu lang/);
  });

  it("agrees with sanitizeCustomCss", () => {
    for (const css of ["h1 { color: red }", "} x {", "p{background:url(https://a.example/b.png)}", "@import 'x';"]) {
      expect(sanitizeCustomCss(css) === css, css).toBe(customCssProblem(css) === null);
    }
  });
});

describe("hex colour helpers", () => {
  it("isValidHex accepts #rrggbb only", () => {
    expect(isValidHex("#14422b")).toBe(true);
    expect(isValidHex("#14422B")).toBe(true);
    for (const bad of ["14422b", "#1442", "#14422b0", "#14422g", "", " #14422b", null, undefined, 0x14422b]) {
      expect(isValidHex(bad), String(bad)).toBe(false);
    }
  });

  it("normalizeHexInput accepts the forms a URL or a form field delivers", () => {
    expect(normalizeHexInput("14422b")).toBe("#14422b");
    expect(normalizeHexInput("#14422B")).toBe("#14422b");
    expect(normalizeHexInput("%2314422b")).toBe("#14422b");
    expect(normalizeHexInput("  #14422b ")).toBe("#14422b");
  });

  it("normalizeHexInput returns null for everything else", () => {
    for (const bad of ["", "red", "#fff", "##14422b", "%", "%zz", "14422b;}", null, undefined]) {
      expect(normalizeHexInput(bad), String(bad)).toBeNull();
    }
  });

  it("hexToRgb splits the channels", () => {
    expect(hexToRgb("#14422b")).toEqual([0x14, 0x42, 0x2b]);
    expect(hexToRgb("#FFFFFF")).toEqual([255, 255, 255]);
    expect(hexToRgb("000000")).toEqual([0, 0, 0]);
  });

  it("luminance is 0 for black, 1 for white and ordered in between", () => {
    expect(luminance("#000000")).toBe(0);
    expect(luminance("#ffffff")).toBeCloseTo(1, 10);
    expect(luminance("#14422b")).toBeLessThan(0.1);
    expect(luminance("#ffe066")).toBeGreaterThan(0.6);
    // Green contributes most, blue least (WCAG weights).
    expect(luminance("#00ff00")).toBeGreaterThan(luminance("#ff0000"));
    expect(luminance("#ff0000")).toBeGreaterThan(luminance("#0000ff"));
  });

  it("lightenHex and darkenHex mix towards white and black", () => {
    expect(lightenHex("#000000", 0.5)).toBe("#808080");
    expect(lightenHex("#14422b", 0)).toBe("#14422b");
    expect(lightenHex("#14422b", 1)).toBe("#ffffff");
    expect(darkenHex("#ffffff", 0.5)).toBe("#808080");
    expect(darkenHex("#14422b", 0)).toBe("#14422b");
    expect(darkenHex("#14422b", 1)).toBe("#000000");
    expect(darkenHex("#0a0a0a", 0.5)).toBe("#050505");
  });

  it("always returns a valid colour", () => {
    for (const amount of [0, 0.15, 0.2, 0.25, 0.5, 1]) {
      expect(isValidHex(lightenHex("#03fe9a", amount))).toBe(true);
      expect(isValidHex(darkenHex("#03fe9a", amount))).toBe(true);
    }
  });
});

describe("normalizeThemeMode", () => {
  it("keeps dark and auto, and falls back to light", () => {
    expect(normalizeThemeMode("dark")).toBe("dark");
    expect(normalizeThemeMode("auto")).toBe("auto");
    expect(normalizeThemeMode("light")).toBe("light");
    expect(normalizeThemeMode("DARK")).toBe("light");
    expect(normalizeThemeMode(null)).toBe("light");
    expect(normalizeThemeMode(undefined)).toBe("light");
  });
});

describe("computeBookingVars", () => {
  it("falls back to the platzeo green for a missing or invalid colour", () => {
    for (const primaryColor of [null, undefined, "", "red", "#fff", "#14422b; } body {"]) {
      const vars = computeBookingVars({ primaryColor, themeMode: "light", hasHeroImage: false });
      expect(vars.primaryColor, String(primaryColor)).toBe(DEFAULT_PRIMARY_COLOR);
      expect(vars.inlineVars["--color-primary"]).toBe(DEFAULT_PRIMARY_COLOR);
    }
  });

  it("puts white text on a dark primary colour", () => {
    const vars = computeBookingVars({ primaryColor: "#14422b", themeMode: "light", hasHeroImage: false });
    expect(vars.inlineVars["--color-on-primary"]).toBe("#ffffff");
    expect(vars.inlineVars["--hero-text"]).toBe("#ffffff");
    expect(vars.inlineVars["--color-primary-container"]).toBe(lightenHex("#14422b", 0.25));
    expect(vars.inlineVars["--color-primary-hover"]).toBe(darkenHex("#14422b", 0.2));
  });

  it("puts dark text on a light primary colour", () => {
    const vars = computeBookingVars({ primaryColor: "#ffe066", themeMode: "light", hasHeroImage: false });
    expect(vars.inlineVars["--color-on-primary"]).toBe("#111111");
    expect(vars.inlineVars["--hero-text"]).toBe("#111111");
    expect(vars.inlineVars["--color-primary-container"]).toBe(darkenHex("#ffe066", 0.15));
  });

  it("uses white hero text over a hero image even with a light colour", () => {
    const vars = computeBookingVars({ primaryColor: "#ffe066", themeMode: "light", hasHeroImage: true });
    expect(vars.inlineVars["--hero-text"]).toBe("#ffffff");
    expect(vars.inlineVars["--color-on-primary"]).toBe("#111111");
  });

  // "Nebeneinander" puts the text next to the photo, on the primary colour.
  // It used to get the white of the photo heroes: white on a yellow panel.
  it("keeps the fill's text colour when the hero text is beside the photo", () => {
    const vars = computeBookingVars({
      primaryColor: "#ffe066",
      themeMode: "light",
      hasHeroImage: true,
      heroStyle: "sidebyside",
    });
    expect(vars.inlineVars["--hero-text"]).toBe("#111111");
  });

  it("sets surfaces inline for light and dark", () => {
    const light = computeBookingVars({ primaryColor: "#14422b", themeMode: "light", hasHeroImage: false });
    const dark = computeBookingVars({ primaryColor: "#14422b", themeMode: "dark", hasHeroImage: false });
    expect(light.inlineVars).toMatchObject(LIGHT_SURFACE_VARS);
    expect(dark.inlineVars).toMatchObject(DARK_SURFACE_VARS);
    expect(light.baseVars).toBeNull();
    expect(dark.autoDarkVars).toBeNull();
  });

  it("leaves surfaces to the stylesheet in auto mode", () => {
    const auto = computeBookingVars({ primaryColor: "#14422b", themeMode: "auto", hasHeroImage: false });
    expect(auto.themeMode).toBe("auto");
    expect(auto.inlineVars["--color-surface"]).toBeUndefined();
    // The accent differs per scheme too, so it must not be inline either.
    expect(auto.inlineVars["--color-primary-text"]).toBeUndefined();
    expect(auto.baseVars).toMatchObject(LIGHT_SURFACE_VARS);
    expect(auto.autoDarkVars).toMatchObject(DARK_SURFACE_VARS);
    expect(auto.baseVars?.["--color-primary-text"]).toBe(primaryAccentColor("#14422b", "light"));
    expect(auto.autoDarkVars?.["--color-primary-text"]).toBe(primaryAccentColor("#14422b", "dark"));
  });

  it("treats an unknown theme as light", () => {
    const vars = computeBookingVars({ primaryColor: "#14422b", themeMode: "neon", hasHeroImage: false });
    expect(vars.themeMode).toBe("light");
  });
});

describe("buildScopedBookingCss", () => {
  it("emits only the focus rule without settings", () => {
    expect(buildScopedBookingCss({ scope: "s" })).toBe(FOCUS_RULE);
  });

  it("scopes the font to the booking page", () => {
    const css = buildScopedBookingCss({ scope: "s", fontFamily: "Playfair Display" });
    expect(css).toContain('.s { font-family: "Playfair Display", system-ui, sans-serif; }');
    expect(css).toContain(".s .font-display {");
  });

  it("clamps the corner radius to 0-24 px", () => {
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: 8 })).toContain(".s button { border-radius: 8px; }");
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: 999 })).toContain("border-radius: 24px");
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: -5 })).toContain("border-radius: 0px");
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: 0 })).toContain(".s button { border-radius: 0px; }");
  });

  it("ignores a corner radius that is not a finite number", () => {
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: Number.NaN })).toBe(FOCUS_RULE);
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: Number.POSITIVE_INFINITY })).toBe(FOCUS_RULE);
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: null })).toBe(FOCUS_RULE);
  });

  it("styles the primary button for outlined and soft, and leaves filled alone", () => {
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "outlined" })).toContain("border: 1px solid var(--color-primary-text)");
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "soft" })).toContain("color-mix(in srgb, var(--color-primary-text) 15%, transparent)");
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "filled" })).toBe(FOCUS_RULE);
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "anything" })).toBe(FOCUS_RULE);
  });

  // AC-002: the rules used to match every `.gradient-primary`. The hero has
  // that class as well, lost its background and kept its white text.
  it("restyles buttons and links only, never the hero", () => {
    for (const buttonStyle of ["outlined", "soft"]) {
      const css = withoutFocusRule(buildScopedBookingCss({ scope: "s", buttonStyle }));
      const selector = css.slice(0, css.indexOf("{")).trim();
      expect(selector, buttonStyle).toBe(".s button.gradient-primary, .s a.gradient-primary");
    }
  });

  // AC-018: a dark embed kept the light page background below its content,
  // and a seamless one never showed the host page.
  it("paints the document to match the shell when asked to", () => {
    const light = LIGHT_SURFACE_VARS["--color-surface"];
    const dark = DARK_SURFACE_VARS["--color-surface"];
    expect(buildScopedBookingCss({ scope: "s", documentBackground: "surface", themeMode: "light" })).toContain(`html, body { background-color: ${light}; }`);
    expect(buildScopedBookingCss({ scope: "s", documentBackground: "surface", themeMode: "dark" })).toContain(`html, body { background-color: ${dark}; }`);
    const auto = buildScopedBookingCss({ scope: "s", documentBackground: "surface", themeMode: "auto" });
    expect(auto).toContain(`html, body { background-color: ${light}; }`);
    expect(auto).toContain(`@media (prefers-color-scheme: dark) { html, body { background-color: ${dark}; } }`);
    expect(buildScopedBookingCss({ scope: "s", documentBackground: "transparent" })).toContain("html, body { background-color: transparent; }");
    expect(buildScopedBookingCss({ scope: "s" })).not.toContain("html, body");
  });

  it("writes auto-mode surfaces as base rule plus dark media query", () => {
    const css = buildScopedBookingCss({
      scope: "s",
      baseVars: { "--color-surface": "#ffffff" },
      autoDarkVars: { "--color-surface": "#121517" },
    });
    expect(css).toContain(".s { --color-surface: #ffffff; }");
    expect(css).toContain("@media (prefers-color-scheme: dark) { .s { --color-surface: #121517; } }");
    expect(css.indexOf("--color-surface: #ffffff")).toBeLessThan(css.indexOf("prefers-color-scheme"));
  });

  it("wraps accepted custom CSS in the scope and drops rejected custom CSS", () => {
    expect(withoutFocusRule(buildScopedBookingCss({ scope: "s", customCss: "h1 { color: red }" }))).toBe(".s { h1 { color: red } }");
    expect(buildScopedBookingCss({ scope: "s", customCss: "} body { display:none } .x {" })).toBe(FOCUS_RULE);
    expect(buildScopedBookingCss({ scope: "s", customCss: "</style><script>alert(1)</script>" })).toBe(FOCUS_RULE);
    // Stored CSS with an address of another server: the address never reaches the page.
    expect(withoutFocusRule(buildScopedBookingCss({ scope: "s", customCss: "h1 { color: red } p { background: image-set('https://evil.example/a.png' 1x) }" }))).toBe(
      ".s { h1 { color: red } p { background: image-set('' 1x) } }",
    );
  });

  it("keeps balanced braces overall", () => {
    const css = buildScopedBookingCss({
      scope: "s",
      fontFamily: "Inter",
      cornerRadius: 12,
      buttonStyle: "outlined",
      customCss: "@media print { h1 { color: red } }",
      baseVars: LIGHT_SURFACE_VARS,
      autoDarkVars: DARK_SURFACE_VARS,
    });
    expect(css.split("{").length).toBe(css.split("}").length);
  });

  // The stylesheet is injected with dangerouslySetInnerHTML into a <style>
  // element. The font name comes from restaurant settings, where the update
  // schema accepts any string, and JSON.stringify does not escape `<`.
  it("never lets a font name close the style element", () => {
    const css = buildScopedBookingCss({
      scope: "s",
      fontFamily: 'x"; } </style><script>alert(1)</script>',
    });
    expect(css.toLowerCase()).not.toContain("</style");
    expect(css).not.toContain("<");
  });
});

/* ── Readability of every design combination ─────────────────────────────
 * AC-002, AC-005: "Umrandet" and "Sanft" made the restaurant name unreadable,
 * and a dark brand colour on the dark theme gave 1.8:1 for the bookable days.
 * The colours are computed, so they can be checked for every combination of
 * theme, button style, hero style and photo with a spread of brand colours.
 * ─────────────────────────────────────────────────────────────────────── */

const PRIMARIES = [
  DEFAULT_PRIMARY_COLOR, // the platzeo green
  "#0f4c5c", // hafenkueche (seed), dark petrol
  "#6b1f3a", // weinstube-rebstock (seed), wine red
  "#b8860b", // bistro-morgenstund (seed), dark gold
  "#000000",
  "#1a1a2e",
  "#2a6fb0", // mid blue: white text only just fits
  "#777777", // mid grey: neither white nor black has 4.5:1
  "#e06000", // orange
  "#ff3b30", // signal red
  "#00a86b", // jade
  "#ffd400", // yellow
  "#ffe066", // light yellow
  "#f5f5dc", // beige
  "#ffffff",
];
const THEMES = ["light", "dark", "auto"] as const;
const BUTTON_STYLES = ["filled", "outlined", "soft"] as const;
const HERO_STYLES = ["gradient", "fullwidth", "compact", "sidebyside"] as const;

/** `rgba(r,g,b,a)` or `#rrggbb` painted over `bg`, as `#rrggbb`. */
function over(color: string, bg: string): string {
  if (color.startsWith("#")) return color;
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(color);
  if (!m) throw new Error(`unexpected colour ${color}`);
  const hex = `#${[m[1], m[2], m[3]].map((c) => Number(c).toString(16).padStart(2, "0")).join("")}`;
  return mixHex(hex, bg, Number(m[4]));
}

describe("readable colours for every design combination", () => {
  it("has a fill, a gradient end and a text colour with 4.5:1 for every primary", () => {
    for (const primary of PRIMARIES) {
      const { fill, container, on } = primaryFillColors(primary);
      expect(contrastRatio(on, fill), `${primary} fill ${fill}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      expect(contrastRatio(on, container), `${primary} container ${container}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });

  it("leaves a colour that already works untouched", () => {
    expect(primaryFillColors(DEFAULT_PRIMARY_COLOR)).toEqual({
      fill: DEFAULT_PRIMARY_COLOR,
      container: lightenHex(DEFAULT_PRIMARY_COLOR, 0.25),
      on: "#ffffff",
    });
    expect(primaryAccentColor(DEFAULT_PRIMARY_COLOR, "light")).toBe(DEFAULT_PRIMARY_COLOR);
    // Only the unreadable mid-tones are moved, and only a little.
    expect(primaryFillColors("#ffd400").fill).toBe("#ffd400");
    expect(primaryFillColors("#6b1f3a").fill).toBe("#6b1f3a");
  });

  it("makes the accent readable on every surface and tint of both schemes", () => {
    for (const primary of PRIMARIES) {
      for (const scheme of ["light", "dark"] as const) {
        const accent = primaryAccentColor(primary, scheme);
        expect(isValidHex(accent)).toBe(true);
        expect(accentContrast(accent, scheme), `${primary} ${scheme} → ${accent}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
    // The case from the audit: 1.8:1 for the bookable days of hafenkueche.
    expect(contrastRatio("#0f4c5c", DARK_SURFACE_VARS["--color-surface-container-low"])).toBeLessThan(2.5);
    expect(accentContrast(primaryAccentColor("#0f4c5c", "dark"), "dark")).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it("keeps all text readable for every theme, button style, hero style and photo", () => {
    let combinations = 0;
    for (const primaryColor of PRIMARIES) {
      for (const themeMode of THEMES) {
        for (const buttonStyle of BUTTON_STYLES) {
          for (const heroStyle of HERO_STYLES) {
            for (const hasHeroImage of [false, true]) {
              combinations++;
              const label = `${primaryColor} ${themeMode} ${buttonStyle} ${heroStyle} ${hasHeroImage ? "photo" : "no photo"}`;
              // "Nebeneinander" without a photo falls back to the gradient hero.
              const effectiveHero = heroStyle === "sidebyside" && !hasHeroImage ? "gradient" : heroStyle;
              const vars = computeBookingVars({ primaryColor, themeMode, hasHeroImage, heroStyle: effectiveHero });
              const inline = vars.inlineVars;
              const fill = inline["--color-primary"];
              const container = inline["--color-primary-container"];

              // Filled things: buttons with "filled", and always the step
              // circle, the done tick and the hero without a photo.
              for (const bg of [fill, container]) {
                expect(contrastRatio(inline["--color-on-primary"], bg), `${label}: on-primary on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
              }

              // Hero: title, welcome text and address.
              const textOnPhoto = hasHeroImage && effectiveHero !== "sidebyside";
              const heroBackgrounds = textOnPhoto
                ? // Worst case behind white text: a white photo under the overlay.
                  [mixHex("#000000", "#ffffff", HERO_IMAGE_OVERLAY)]
                : [fill, container];
              for (const bg of heroBackgrounds) {
                for (const name of ["--hero-text", "--hero-text-muted", "--hero-text-faint"]) {
                  expect(contrastRatio(over(inline[name], bg), bg), `${label}: ${name} on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
                }
              }

              // Accent text (links, active step, bookable days, "outlined" and
              // "soft" buttons) and the page text, per scheme.
              const schemes =
                themeMode === "auto"
                  ? ([["light", vars.baseVars], ["dark", vars.autoDarkVars]] as const)
                  : ([[themeMode, inline]] as const);
              for (const [scheme, schemeVars] of schemes) {
                expect(schemeVars, label).toBeTruthy();
                const v = schemeVars as Record<string, string>;
                const accent = v["--color-primary-text"];
                const surfaces = [
                  v["--color-surface"],
                  v["--color-surface-container-lowest"],
                  v["--color-surface-container-low"],
                  v["--color-surface-container"],
                ];
                for (const bg of surfaces) {
                  expect(contrastRatio(accent, bg), `${label} ${scheme}: accent on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
                  // Bookable day (10 %, 20 % on hover) and "soft" button (15 %).
                  for (const tint of [0.1, 0.15, 0.2]) {
                    expect(contrastRatio(accent, mixHex(accent, bg, tint)), `${label} ${scheme}: accent on its ${tint} tint over ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
                  }
                  expect(contrastRatio(v["--color-on-surface"], bg), `${label} ${scheme}: text on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
                  expect(contrastRatio(v["--color-on-surface-variant"], bg), `${label} ${scheme}: secondary text on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
                  expect(contrastRatio(v["--color-error"], bg), `${label} ${scheme}: error text on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
                }
              }

              // The stylesheet for this combination only ever recolours
              // buttons and links, and does so with the accent.
              const css = buildScopedBookingCss({
                scope: "s",
                buttonStyle,
                baseVars: vars.baseVars,
                autoDarkVars: vars.autoDarkVars,
              });
              expect(css, label).not.toMatch(/\.s \.gradient-primary\s*\{/);
              if (buttonStyle !== "filled") expect(css, label).toContain("color: var(--color-primary-text) !important;");
            }
          }
        }
      }
    }
    expect(combinations).toBe(PRIMARIES.length * 3 * 3 * 4 * 2);
  });
});
