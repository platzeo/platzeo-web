import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  BOOKING_FONTS,
  BUTTON_TINTS,
  CUSTOM_CSS_MAX_LENGTH,
  DARK_SURFACE_VARS,
  DEFAULT_PRIMARY_COLOR,
  HERO_IMAGE_OVERLAY,
  LIGHT_SURFACE_VARS,
  MIN_SHAPE_CONTRAST,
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
  primaryEdgeColor,
  primaryFillColors,
  sanitizeCustomCss,
} from "@/lib/booking-styling";

// Every stylesheet carries these rules: the focus line of an input in the
// readable accent colour, the line around a filled button that would vanish
// on the page, the hover fill and the ring of a selected day, time or party
// size. The tests below look at what comes on top of them.
const FOCUS_RULE = ".s .input-underline:focus { border-bottom-color: var(--color-primary-text); }";
const BASE_CSS = buildScopedBookingCss({ scope: "s" });
const SELECTED_RULE = [
  '.s button[aria-pressed="true"] {',
  "  box-shadow: inset 0 0 0 var(--selected-ring, 2px) var(--color-primary-text);",
  "  font-weight: 600;",
  "}",
].join("\n");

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

  // TT-007: `>` is the child combinator and is allowed; `<` stays refused,
  // so nothing can close the style element.
  it("allows the child combinator and still refuses <", () => {
    expect(sanitizeCustomCss("ul > li { margin: 0 }")).toBe("ul > li { margin: 0 }");
    expect(customCssProblem(".a>.b{color:red} .c { & > p { margin: 0 } }")).toBeNull();
    expect(sanitizeCustomCss("ul < li { margin: 0 }")).toBe("");
    expect(customCssProblem("ul < li { margin: 0 }")).toBe("Das Zeichen < ist im CSS nicht erlaubt.");
  });

  // S3GD-1: the HTML parser knows no CSS comments. `</style>` inside one
  // closed the element and what followed ran as markup on the booking page.
  it("refuses < inside a comment", () => {
    const css = ".a { color: red; } /* </style><script>alert(1)</script> */";
    expect(customCssProblem(css)).toBe("Das Zeichen < ist im CSS nicht erlaubt.");
    expect(sanitizeCustomCss(css)).toBe("");
    expect(sanitizeCustomCss("p{} /* < */")).toBe("");
    // A > in a comment is as harmless as one outside it.
    expect(sanitizeCustomCss("p{} /* a > b */")).toBe("p{} /* a > b */");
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
    expect(customCssProblem("ul < li { margin: 0 }")).toMatch(/Zeichen < ist/);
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
  it("always carries the focus line, the hover fill and the ring of a selection", () => {
    expect(BASE_CSS.split("\n")[0]).toBe(FOCUS_RULE);
    expect(BASE_CSS).toContain(".s button.gradient-primary, .s a.gradient-primary { box-shadow: inset 0 0 0 1px var(--color-primary-edge, transparent); }");
    expect(BASE_CSS).toContain(".s .primary-edge { box-shadow: inset 0 0 0 1px var(--color-primary-edge, transparent); }");
    expect(BASE_CSS).toContain("{ background-image: linear-gradient(var(--color-primary-hover), var(--color-primary-hover)); opacity: 1; } }");
    expect(BASE_CSS.endsWith(SELECTED_RULE)).toBe(true);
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
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: Number.NaN })).toBe(BASE_CSS);
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: Number.POSITIVE_INFINITY })).toBe(BASE_CSS);
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: null })).toBe(BASE_CSS);
  });

  it("styles the primary button for outlined and soft, and leaves filled alone", () => {
    const outlined = buildScopedBookingCss({ scope: "s", buttonStyle: "outlined" });
    expect(outlined).toContain("background: transparent !important;");
    expect(outlined).toContain("box-shadow: inset 0 0 0 1px var(--color-primary-text);");
    const soft = buildScopedBookingCss({ scope: "s", buttonStyle: "soft" });
    expect(soft).toContain("background: color-mix(in srgb, var(--color-primary-text) 15%, transparent) !important;");
    expect(soft).toContain("box-shadow: inset 0 0 0 1px var(--color-primary-text);");
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "filled" })).toBe(BASE_CSS);
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "anything" })).toBe(BASE_CSS);
  });

  // AC-002: the rules used to match every `.gradient-primary`. The hero has
  // that class as well, lost its background and kept its white text.
  it("restyles buttons and links only, never the hero", () => {
    for (const buttonStyle of ["filled", "outlined", "soft"]) {
      const css = buildScopedBookingCss({ scope: "s", buttonStyle });
      const uses = css.match(/\S*\.gradient-primary/g) ?? [];
      expect(uses.length, buttonStyle).toBeGreaterThan(0);
      for (const use of uses) expect(["button.gradient-primary", "a.gradient-primary"], buttonStyle).toContain(use);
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
    expect(buildScopedBookingCss({ scope: "s", customCss: "h1 { color: red }" })).toBe(`${BASE_CSS}\n.s { h1 { color: red } }`);
    expect(buildScopedBookingCss({ scope: "s", customCss: "} body { display:none } .x {" })).toBe(BASE_CSS);
    expect(buildScopedBookingCss({ scope: "s", customCss: "</style><script>alert(1)</script>" })).toBe(BASE_CSS);
    // Stored CSS with an address of another server: the address never reaches the page.
    expect(buildScopedBookingCss({ scope: "s", customCss: "h1 { color: red } p { background: image-set('https://evil.example/a.png' 1x) }" })).toBe(
      `${BASE_CSS}\n.s { h1 { color: red } p { background: image-set('' 1x) } }`,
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
      hover: darkenHex(DEFAULT_PRIMARY_COLOR, 0.2),
    });
    // A fill that stands out from the page gets no line around it.
    expect(primaryEdgeColor(DEFAULT_PRIMARY_COLOR, "light")).toBe("transparent");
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

/* ── What the guest has chosen, and what can be pressed ───────────────────
 * G-07, VP-02: with "Sanft" the selected day differed from the other days by
 * 1.1:1 and nothing else, for every brand colour; a very light colour on the
 * light theme left a filled selection at 1.2:1 and a soft "Weiter" that read
 * as disabled. The rules:
 *   - a selected day, time or party size carries a ring and bolder digits,
 *     and its fill or its ring has 3:1 against every neighbour and surface;
 *   - an enabled primary button has a label with 4.5:1 and a shape (fill or
 *     line) with 3:1 against the card; disabled, both drop by a third or more;
 *   - the label keeps 4.5:1 while the pointer is over the button.
 * The colours below are what the stylesheet of buildScopedBookingCss paints;
 * the test further down ties the two together.
 * ─────────────────────────────────────────────────────────────────────── */

type ButtonStyle = (typeof BUTTON_STYLES)[number];

interface ControlLook {
  /** One colour, or both ends of the gradient. */
  fills: string[];
  label: string;
  /** The 1 px line of a button, if it has one. */
  line: string | null;
  hoverFills: string[];
}

/** A primary button, or the fill and label of a selection, on `bg`. */
function controlLook(
  buttonStyle: ButtonStyle,
  inline: Record<string, string>,
  scheme: Record<string, string>,
  bg: string,
): ControlLook {
  const accent = scheme["--color-primary-text"];
  if (buttonStyle === "outlined") {
    return { fills: [bg], label: accent, line: accent, hoverFills: [mixHex(accent, bg, BUTTON_TINTS.outlinedHover)] };
  }
  if (buttonStyle === "soft") {
    return {
      fills: [mixHex(accent, bg, BUTTON_TINTS.soft)],
      label: accent,
      line: accent,
      hoverFills: [mixHex(accent, bg, BUTTON_TINTS.softHover)],
    };
  }
  const edge = scheme["--color-primary-edge"];
  return {
    fills: [inline["--color-primary"], inline["--color-primary-container"]],
    label: inline["--color-on-primary"],
    line: edge === "transparent" ? null : edge,
    hoverFills: [inline["--color-primary-hover"]],
  };
}

const lowest = (values: number[]) => Math.min(...values);

/** Every combination of brand colour, theme and button style, per scheme. */
function forEveryDesign(
  run: (design: {
    label: string;
    buttonStyle: ButtonStyle;
    inline: Record<string, string>;
    scheme: Record<string, string>;
    /** Where a selection can sit. */
    surfaces: string[];
    /** Where a primary button sits: the card of the form or of a dialog. */
    buttonSurfaces: string[];
  }) => void,
): number {
  let count = 0;
  for (const primaryColor of PRIMARIES) {
    for (const themeMode of THEMES) {
      for (const buttonStyle of BUTTON_STYLES) {
        const vars = computeBookingVars({ primaryColor, themeMode, hasHeroImage: false });
        const schemes =
          themeMode === "auto"
            ? ([["light", vars.baseVars], ["dark", vars.autoDarkVars]] as const)
            : ([[themeMode, vars.inlineVars]] as const);
        for (const [name, scheme] of schemes) {
          count++;
          const v = scheme as Record<string, string>;
          run({
            label: `${primaryColor} ${themeMode}/${name} ${buttonStyle}`,
            buttonStyle,
            inline: vars.inlineVars,
            scheme: v,
            // The card, the calendar, the page (seamless embed) and a panel.
            surfaces: [
              v["--color-surface-container-lowest"],
              v["--color-surface-container-low"],
              v["--color-surface"],
              v["--color-surface-container"],
            ],
            buttonSurfaces: [v["--color-surface-container-lowest"]],
          });
        }
      }
    }
  }
  return count;
}

describe("selected against unselected, enabled against disabled", () => {
  it("tells the selected day, time and party size apart by a ring with 3:1, in every design", () => {
    const count = forEveryDesign(({ label, buttonStyle, inline, scheme, surfaces }) => {
      const ring = scheme["--color-primary-text"];
      for (const bg of surfaces) {
        const selected = controlLook(buttonStyle, inline, scheme, bg);
        // What sits next to a selection: the surface itself, a bookable day
        // (also under the pointer), a time or party size (also under the
        // pointer), and an outlined slot of the activity dialog.
        const neighbours = [
          bg,
          mixHex(ring, bg, BUTTON_TINTS.day),
          mixHex(ring, bg, 0.2),
          scheme["--color-surface-container"],
          scheme["--color-surface-container-high"],
        ];
        for (const neighbour of neighbours) {
          const byFill = lowest(selected.fills.map((fill) => contrastRatio(fill, neighbour)));
          const byRing = contrastRatio(ring, neighbour);
          expect(Math.max(byFill, byRing), `${label}: selection on ${bg} next to ${neighbour}`).toBeGreaterThanOrEqual(MIN_SHAPE_CONTRAST);
          // The ring alone is enough, so the rule holds whatever the fill is.
          expect(byRing, `${label}: ring on ${bg} next to ${neighbour}`).toBeGreaterThanOrEqual(MIN_SHAPE_CONTRAST);
        }
        for (const fill of selected.fills) {
          expect(contrastRatio(selected.label, fill), `${label}: digits of the selection on ${fill}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        }
      }
    });
    // light, dark, and both schemes of auto
    expect(count).toBe(PRIMARIES.length * 4 * BUTTON_STYLES.length);
  });

  it("gives an enabled primary button a readable label and a shape with 3:1, and takes both away when disabled", () => {
    forEveryDesign(({ label, buttonStyle, inline, scheme, buttonSurfaces }) => {
      for (const bg of buttonSurfaces) {
        const button = controlLook(buttonStyle, inline, scheme, bg);
        const enabledLabel = lowest(button.fills.map((fill) => contrastRatio(button.label, fill)));
        const enabledShape = Math.max(
          lowest(button.fills.map((fill) => contrastRatio(fill, bg))),
          button.line ? contrastRatio(button.line, bg) : 0,
        );
        expect(enabledLabel, `${label}: label on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        expect(enabledShape, `${label}: shape on ${bg}`).toBeGreaterThanOrEqual(MIN_SHAPE_CONTRAST);

        // Disabled: the whole button at 50 % (`disabled:opacity-50`).
        const faded = (colour: string) => mixHex(colour, bg, 0.5);
        const disabledLabel = lowest(button.fills.map((fill) => contrastRatio(faded(button.label), faded(fill))));
        const disabledShape = Math.max(
          lowest(button.fills.map((fill) => contrastRatio(faded(fill), bg))),
          button.line ? contrastRatio(faded(button.line), bg) : 0,
        );
        expect(disabledLabel * 1.5, `${label}: disabled label ${disabledLabel.toFixed(2)} against ${enabledLabel.toFixed(2)} on ${bg}`).toBeLessThanOrEqual(enabledLabel);
        expect(disabledShape * 1.5, `${label}: disabled shape ${disabledShape.toFixed(2)} against ${enabledShape.toFixed(2)} on ${bg}`).toBeLessThanOrEqual(enabledShape);
      }
    });
  });

  // VP-03: hover faded a filled button to 90 %, 4.19:1 for #e63946.
  it("keeps the label readable while the pointer is over a button", () => {
    forEveryDesign(({ label, buttonStyle, inline, scheme, surfaces }) => {
      for (const bg of surfaces) {
        const button = controlLook(buttonStyle, inline, scheme, bg);
        for (const fill of button.hoverFills) {
          expect(contrastRatio(button.label, fill), `${label}: label on hover fill ${fill}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        }
      }
    });
    for (const primary of [...PRIMARIES, "#e63946", "#7f7f7f", "#d9477a"]) {
      const { on, hover } = primaryFillColors(primary);
      expect(contrastRatio(on, hover), primary).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
    // The fade is switched off where the hover fill is set.
    for (const buttonStyle of BUTTON_STYLES) {
      const css = buildScopedBookingCss({ scope: "s", buttonStyle });
      expect(css, buttonStyle).toMatch(/@media \(hover: hover\) \{ \.s button\.gradient-primary:hover:not\(:disabled\), \.s a\.gradient-primary:hover \{ background(?:-image)?: [^;]+; opacity: 1; \} \}/);
    }
  });

  it("draws a line around a filled button only where the fill cannot be told from the page", () => {
    // The verifier's cases: #fff7d6 on the light theme, #0a0a14 on the dark one.
    expect(contrastRatio("#fff7d6", LIGHT_SURFACE_VARS["--color-surface-container-lowest"])).toBeLessThan(1.2);
    expect(primaryEdgeColor("#fff7d6", "light")).toBe(primaryAccentColor("#fff7d6", "light"));
    expect(primaryEdgeColor("#fff7d6", "dark")).toBe("transparent");
    expect(primaryEdgeColor("#0a0a14", "dark")).toBe(primaryAccentColor("#0a0a14", "dark"));
    expect(primaryEdgeColor("#0a0a14", "light")).toBe("transparent");
    // Every seeded colour and the usual reds and golds stand out from a
    // light card on their own; a yellow does not.
    for (const plain of ["#0f4c5c", "#6b1f3a", "#7a4a21", "#2e7d4f", "#b8860b", "#c2553f", "#d9477a", "#e63946"]) {
      expect(primaryEdgeColor(plain, "light"), plain).toBe("transparent");
    }
    expect(primaryEdgeColor("#ffd400", "light")).toBe(primaryAccentColor("#ffd400", "light"));
    // The line follows the scheme, so in auto mode it is not inline.
    const auto = computeBookingVars({ primaryColor: "#fff7d6", themeMode: "auto", hasHeroImage: false });
    expect(auto.inlineVars["--color-primary-edge"]).toBeUndefined();
    expect(auto.baseVars?.["--color-primary-edge"]).toBe(primaryAccentColor("#fff7d6", "light"));
    expect(auto.autoDarkVars?.["--color-primary-edge"]).toBe("transparent");
  });

  // The colours above are only worth something if the page uses them.
  it("paints exactly these colours: the stylesheet and the components agree with the test", () => {
    const tint = (share: number) => `color-mix(in srgb, var(--color-primary-text) ${Math.round(share * 100)}%, transparent)`;
    for (const buttonStyle of BUTTON_STYLES) {
      const css = buildScopedBookingCss({ scope: "s", buttonStyle });
      // The ring comes last among the button rules, so it wins over the line.
      expect(css.endsWith(SELECTED_RULE), buttonStyle).toBe(true);
      if (buttonStyle === "soft") {
        expect(css).toContain(`background: ${tint(BUTTON_TINTS.soft)} !important;`);
        expect(css).toContain(`{ background: ${tint(BUTTON_TINTS.softHover)} !important; opacity: 1; }`);
      }
      if (buttonStyle === "outlined") {
        expect(css).toContain(`{ background: ${tint(BUTTON_TINTS.outlinedHover)} !important; opacity: 1; }`);
      }
    }
    // Tints never go past the share up to which the accent is checked.
    for (const share of Object.values(BUTTON_TINTS)) expect(share).toBeLessThanOrEqual(0.2);

    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    const form = read("components/booking/pickers.tsx");
    // Day, party size and both time pickers announce and mark the selection.
    expect(form.match(/aria-pressed=\{isSelected\}/g)?.length).toBe(1);
    expect(form.match(/aria-pressed=\{value === n\}/g)?.length).toBe(1);
    expect(form.match(/aria-pressed=\{value === time\}/g)?.length).toBe(1);
    expect(form).toContain(`bg-[var(--color-primary-text)]/${BUTTON_TINTS.day * 100} text-[var(--color-primary-text)]`);
    // The primary button fades to 50 % when disabled.
    expect(read("components/ui/button.tsx")).toContain("disabled:opacity-50");
    // Slot and duration in the activity dialog: accent border plus one pixel of ring.
    const activities = read("components/booking/activities-section.tsx");
    expect(activities.match(/aria-pressed=/g)?.length).toBe(2);
    expect(activities.match(/\[--selected-ring:1px\] border-\[var\(--color-primary-text\)\] bg-\[var\(--color-primary\)\]/g)?.length).toBe(2);
    // Always-filled parts carry the line of a filled button.
    for (const file of ["components/booking/booking-form.tsx", "components/booking/activities-section.tsx", "components/booking/events-list.tsx"]) {
      const text = read(file);
      const filled = text.match(/(?:gradient-primary|bg-\[var\(--color-primary\)\]) (?:primary-edge|\S+)/g) ?? [];
      const withoutLine = text
        .split("\n")
        .filter((line) => /bg-\[var\(--color-primary\)\]/.test(line) && !line.includes("primary-edge") && !line.includes("--selected-ring"));
      expect(withoutLine, file).toEqual([]);
      expect(filled.length, file).toBeGreaterThan(0);
    }
  });
});

/* ── Small grey text ──────────────────────────────────────────────────────
 * VP-03: the weekday row of the calendar and "Powered by platzeo" used the
 * outline grey, 4.03:1 and 4.22:1 on the light theme for every brand colour.
 * ─────────────────────────────────────────────────────────────────────── */
describe("grey text on the booking page", () => {
  it("has 4.5:1 for secondary text on every surface, which the outline grey has not", () => {
    for (const vars of [LIGHT_SURFACE_VARS, DARK_SURFACE_VARS]) {
      for (const name of ["--color-surface", "--color-surface-container-lowest", "--color-surface-container-low", "--color-surface-container"]) {
        expect(contrastRatio(vars["--color-on-surface-variant"], vars[name]), name).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
    expect(contrastRatio(LIGHT_SURFACE_VARS["--color-outline"], LIGHT_SURFACE_VARS["--color-surface-container-low"])).toBeLessThan(MIN_TEXT_CONTRAST);
    expect(contrastRatio(LIGHT_SURFACE_VARS["--color-outline"], LIGHT_SURFACE_VARS["--color-surface"])).toBeLessThan(MIN_TEXT_CONTRAST);
  });

  it("uses the outline grey for no text a guest has to read", () => {
    const root = process.cwd();
    for (const file of [
      "components/booking/booking-form.tsx",
      "components/booking/pickers.tsx",
      "components/booking/booking-page-shell.tsx",
      "components/booking/events-list.tsx",
      "components/booking/activities-section.tsx",
      "components/booking/guest-dialog.tsx",
    ]) {
      const lines = readFileSync(path.join(root, file), "utf8").split("\n");
      const offenders = lines.filter(
        (line) =>
          /(?<![:\w-])text-\[var\(--color-outline\)\]/.test(line) &&
          // A spinner is not text, and a day that cannot be booked is disabled.
          !line.includes("Loader2") &&
          !line.includes("opacity-40"),
      );
      expect(offenders, file).toEqual([]);
    }
    const form = readFileSync(path.join(root, "components/booking/pickers.tsx"), "utf8");
    expect(form).toMatch(/t\.daysShort\.map\(\(d\) => \(\s*<div key=\{d\} className="[^"]*text-\[var\(--color-on-surface-variant\)\]/);
    const shell = readFileSync(path.join(root, "components/booking/booking-page-shell.tsx"), "utf8");
    expect(shell).toMatch(/<PoweredByBadge className="[^"]*text-\[var\(--color-on-surface-variant\)\]"/);
  });
});
