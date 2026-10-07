import { describe, expect, it } from "vitest";
import {
  CUSTOM_CSS_MAX_LENGTH,
  DARK_SURFACE_VARS,
  DEFAULT_PRIMARY_COLOR,
  LIGHT_SURFACE_VARS,
  buildScopedBookingCss,
  computeBookingVars,
  darkenHex,
  getFontHref,
  hexToRgb,
  isValidHex,
  lightenHex,
  luminance,
  normalizeHexInput,
  normalizeThemeMode,
  sanitizeCustomCss,
} from "@/lib/booking-styling";
import { knownBug } from "../helpers/known-bug";

describe("getFontHref", () => {
  it("returns a Google Fonts stylesheet for the offered fonts", () => {
    for (const font of ["Inter", "DM Sans", "Playfair Display", "Lora", "Space Grotesk"]) {
      expect(getFontHref(font), font).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?family=/);
    }
  });

  it("returns null for anything else", () => {
    expect(getFontHref(null)).toBeNull();
    expect(getFontHref(undefined)).toBeNull();
    expect(getFontHref("")).toBeNull();
    expect(getFontHref("Comic Sans MS")).toBeNull();
    expect(getFontHref("inter")).toBeNull();
  });

  // The lookup table is a plain object, so names of Object.prototype members
  // come back as functions instead of null.
  knownBug("TT-004", "returns null for names that exist on Object.prototype", () => {
    expect(getFontHref("toString")).toBeNull();
    expect(getFontHref("constructor")).toBeNull();
  });
});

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

  it("allows http(s), relative and data:image urls only", () => {
    const allowed = [
      "p{background:url(https://cdn.example/a.png)}",
      "p{background:url('http://cdn.example/a.png')}",
      'p{background:url("/uploads/a.png")}',
      "p{background:url(a.png)}",
      "p{background:url(data:image/png;base64,AAAA)}",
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
  knownBug("TT-001", "rejects a closing brace hidden behind a comment opener inside a string", () => {
    const escaping = 'content: "/*"; } body { display: none } .x { content: "*/";';
    expect(sanitizeCustomCss(escaping)).toBe("");
  });

  // Browsers remove tabs and newlines from URLs before parsing them, so
  // `java<TAB>script:` is a javascript: URL although it has no "scheme" for
  // the check. Not exploitable in current browsers; the documented rule
  // ("no scheme other than http(s) or data:image") is still not met.
  knownBug("TT-002", "rejects a url() scheme that is split by a tab", () => {
    expect(sanitizeCustomCss("p{background:url('java\tscript:alert(1)')}")).toBe("");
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
    expect(vars.inlineVars["--color-on-primary"]).toBe("#1a1a1a");
    expect(vars.inlineVars["--hero-text"]).toBe("#1a1a1a");
    expect(vars.inlineVars["--color-primary-container"]).toBe(darkenHex("#ffe066", 0.15));
  });

  it("uses white hero text over a hero image even with a light colour", () => {
    const vars = computeBookingVars({ primaryColor: "#ffe066", themeMode: "light", hasHeroImage: true });
    expect(vars.inlineVars["--hero-text"]).toBe("#ffffff");
    expect(vars.inlineVars["--color-on-primary"]).toBe("#1a1a1a");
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
    expect(auto.baseVars).toBe(LIGHT_SURFACE_VARS);
    expect(auto.autoDarkVars).toBe(DARK_SURFACE_VARS);
  });

  it("treats an unknown theme as light", () => {
    const vars = computeBookingVars({ primaryColor: "#14422b", themeMode: "neon", hasHeroImage: false });
    expect(vars.themeMode).toBe("light");
  });
});

describe("buildScopedBookingCss", () => {
  it("emits nothing without settings", () => {
    expect(buildScopedBookingCss({ scope: "s" })).toBe("");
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
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: Number.NaN })).toBe("");
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: Number.POSITIVE_INFINITY })).toBe("");
    expect(buildScopedBookingCss({ scope: "s", cornerRadius: null })).toBe("");
  });

  it("styles the primary button for outlined and soft, and leaves filled alone", () => {
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "outlined" })).toContain("border: 1px solid var(--color-primary)");
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "soft" })).toContain("color-mix(in srgb, var(--color-primary) 15%, transparent)");
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "filled" })).toBe("");
    expect(buildScopedBookingCss({ scope: "s", buttonStyle: "anything" })).toBe("");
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
    expect(buildScopedBookingCss({ scope: "s", customCss: "h1 { color: red }" })).toBe(".s { h1 { color: red } }");
    expect(buildScopedBookingCss({ scope: "s", customCss: "} body { display:none } .x {" })).toBe("");
    expect(buildScopedBookingCss({ scope: "s", customCss: "</style><script>alert(1)</script>" })).toBe("");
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
  knownBug("TT-003", "never lets a font name close the style element", () => {
    const css = buildScopedBookingCss({
      scope: "s",
      fontFamily: 'x"; } </style><script>alert(1)</script>',
    });
    expect(css.toLowerCase()).not.toContain("</style");
    expect(css).not.toContain("<");
  });
});
