import { describe, expect, it } from "vitest";
import { widgetPage, type FakeElement } from "../helpers/widget-page";

// public/widget.js on a website: what it mounts, where the frame points, and
// what it does with the frame's messages. The real file runs against a small
// page (tests/helpers/widget-page.ts). Findings MA-W1 to MA-W23 and G-29 of
// the audit.

function src(frame: FakeElement | undefined): URL {
  if (!frame) throw new Error("no frame was mounted");
  return new URL(frame.src);
}

describe("widget.js: which address the frame gets", () => {
  it("frames the restaurant's subdomain of the site the script came from", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    page.load();
    expect(page.frameOf(el)?.src).toBe("https://cafe-morgenrot.platzeo.de/embed?id=platzeo-1");
    expect(el.attributes["data-platzeo-mounted"]).toBe("platzeo-1");
    expect(page.warnings).toEqual([]);
  });

  it("takes a slug in capitals or with spaces around it as the app writes it", () => {
    const page = widgetPage();
    const el = page.container("  Cafe-Morgenrot ");
    page.load();
    expect(src(page.frameOf(el)).hostname).toBe("cafe-morgenrot.platzeo.de");
  });

  // MA-W3: the slug went into the address as it was, and
  // "evil.example/x#" made the frame load http://evil.example/x.
  it.each([
    "evil.example/x#",
    "evil.example/x?",
    "evil.example:3611/f/site.css?",
    "cafe-morgenrot.evil.example/#",
    "cafe-morgenrot.evil.example",
    "@evil.example",
    "//evil.example/",
    "javascript:alert(1)//",
    "../",
    "..",
    "cafe-morgenrot/../../login",
    "cafe-morgenrot?x=1#",
    "cafe morgenrot",
    "cafe_morgenrot",
    "-cafe",
    "cafe-",
    "cafe--morgenrot",
    "café",
    "a".repeat(64),
    "",
  ])("mounts nothing for %j and says so once", (slug) => {
    const page = widgetPage();
    const el = page.container(slug);
    page.load();
    page.api.refresh();
    expect(el.find("iframe")).toEqual([]);
    expect(el.children).toEqual([]);
    expect(el.attributes["data-platzeo-mounted"]).toBeUndefined();
    expect(page.warnings).toHaveLength(1);
    expect(page.warnings[0]).toContain("Nothing was mounted");
    // The same through the API.
    const other = page.add("div");
    expect(page.api.mount(other, slug)).toBeNull();
    expect(other.children).toEqual([]);
  });

  it("never leaves the site of the script, whatever the options contain", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot", {
      "data-id": "x&theme=dark#@evil.example/",
      "data-theme": "dark&lang=en",
      "data-primary": "14422b&seamless=1",
      "data-lang": "en#",
      "data-sections": "events&id=other",
    });
    page.load();
    const url = src(page.frameOf(el));
    expect(url.origin).toBe("https://cafe-morgenrot.platzeo.de");
    expect(url.pathname).toBe("/embed");
    expect(url.hash).toBe("");
    expect(Object.fromEntries(url.searchParams)).toEqual({ id: "x&theme=dark#@evil.example/" });
  });

  // MA-W21: the port of the script's address was dropped, and a script from
  // http://localhost:3000 framed the main host instead of the subdomain.
  it.each([
    ["https://www.platzeo.de/widget.js", "https://cafe-morgenrot.platzeo.de/embed"],
    ["https://platzeo.rbm.systems/widget.js?ver=3", "https://cafe-morgenrot.platzeo.rbm.systems/embed"],
    ["http://localhost:3000/widget.js", "http://cafe-morgenrot.localhost:3000/embed"],
    ["http://staging.example:8080/widget.js", "http://cafe-morgenrot.staging.example:8080/embed"],
    ["http://127.0.0.1:3000/widget.js", "http://127.0.0.1:3000/cafe-morgenrot/embed"],
  ])("a script from %s frames %s", (script, embed) => {
    const page = widgetPage({ script });
    const el = page.container("cafe-morgenrot");
    page.load();
    const url = src(page.frameOf(el));
    expect(url.origin + url.pathname).toBe(embed);
    // … and listens to that frame.
    page.message(page.frameOf(el)!, { type: "platzeo:resize", id: "platzeo-1", height: 900 });
    expect(page.frameOf(el)?.style.height).toBe("900px");
  });

  // MA-W7: a copy of the file on the website itself.
  it("warns when it was loaded from the website it runs on", () => {
    const page = widgetPage({
      script: "https://www.restaurant-website.example/assets/bundle.js",
      page: "https://www.restaurant-website.example/",
    });
    page.container("cafe-morgenrot");
    page.load();
    expect(page.warnings).toHaveLength(1);
    expect(page.warnings[0]).toContain("https://platzeo.de/widget.js");
  });
});

describe("widget.js: options", () => {
  it("passes every option on as the embed reads it", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot", {
      "data-theme": "dark",
      "data-primary": "#14422B",
      "data-lang": "en",
      "data-compact": "1",
      "data-seamless": "",
      "data-sections": "activities, events",
      "data-id": "reservierung",
    });
    page.load();
    expect(Object.fromEntries(src(page.frameOf(el)).searchParams)).toEqual({
      id: "reservierung",
      theme: "dark",
      primary: "14422b",
      lang: "en",
      compact: "1",
      seamless: "1",
      sections: "activities,events",
    });
    expect(page.warnings).toEqual([]);
  });

  // MA-W20: data-lang="EN" gave an English "Loading…" around a German form.
  it("takes values in any case", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot", { "data-lang": "EN", "data-theme": "DARK", "data-compact": "TRUE" });
    page.load();
    const q = src(page.frameOf(el)).searchParams;
    expect([q.get("lang"), q.get("theme"), q.get("compact")]).toEqual(["en", "dark", "1"]);
    expect(page.frameOf(el)?.title).toBe("Reservation");
  });

  it("leaves out what the embed would ignore, with a warning", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot", {
      "data-primary": "#1a4",
      "data-theme": "sepia",
      "data-lang": "fr",
      "data-compact": "0",
      "data-sections": "menu",
    });
    page.load();
    expect(Object.fromEntries(src(page.frameOf(el)).searchParams)).toEqual({ id: "platzeo-1" });
    expect(page.warnings).toHaveLength(3);
    expect(page.warnings.join("\n")).toContain("six-digit hex colour");
  });

  it("options of Platzeo.mount win over the attributes", () => {
    const page = widgetPage().load();
    const el = page.add("div", { "data-lang": "de", "data-compact": "1", "data-sections": "events" });
    page.api.mount(el, "cafe-morgenrot", { lang: "en", compact: false, sections: ["activities", "events"], id: "main" });
    expect(Object.fromEntries(src(page.frameOf(el)).searchParams)).toEqual({
      id: "main",
      lang: "en",
      sections: "activities,events",
    });
  });

  // G-29: "Lädt…" and the title were German on an English website.
  it("starts in the language of the website until the frame says its own", () => {
    const page = widgetPage({ htmlLang: "en-GB" });
    const el = page.container("green-fork");
    page.load();
    const frame = page.frameOf(el)!;
    expect(el.children[0].textContent).toBe("Loading…");
    expect(frame.title).toBe("Reservation");
    expect(src(frame).searchParams.has("lang")).toBe(false);
    page.message(frame, { type: "platzeo:ready", id: "platzeo-1", lang: "en", title: "Reserve a table – The Green Fork" });
    expect(frame.title).toBe("Reserve a table – The Green Fork");
  });

  it("is German on a website that names no language", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    page.load();
    expect(el.children[0].textContent).toBe("Lädt…");
    expect(page.frameOf(el)?.title).toBe("Reservierung");
  });
});

// MA-W1: a seamless frame is see-through, so the theme has to fit the page
// behind it and not the visitor's device.
describe("widget.js: theme of a seamless widget", () => {
  type Paint = string | { color?: string; image?: string } | null;

  function paint(page: ReturnType<typeof widgetPage>, background: Paint) {
    if (typeof background === "string") page.body.computed.backgroundColor = background;
    else if (background) {
      if (background.color) page.body.computed.backgroundColor = background.color;
      if (background.image) page.body.computed.backgroundImage = background.image;
    }
  }

  function mountSeamless(background: Paint, attributes: Record<string, string> = {}, canvas?: string) {
    const page = widgetPage();
    paint(page, background);
    // What the browser answers for the system colour Canvas.
    if (canvas) {
      const create = page.document.createElement;
      page.document.createElement = (tagName: string) => {
        const el = create(tagName);
        if (tagName === "div") el.computed.backgroundColor = canvas;
        return el;
      };
    }
    const section = page.add("section");
    const el = page.add("div", { "data-platzeo-booking": "cafe-morgenrot", "data-seamless": "1", ...attributes }, section);
    page.load();
    const frame = page.frameOf(el)!;
    return { page, frame, query: src(frame).searchParams };
  }
  const seamless = (background: Paint, attributes: Record<string, string> = {}, canvas?: string) =>
    mountSeamless(background, attributes, canvas).query.get("theme");

  it("asks for the light theme on a light page", () => {
    expect(seamless("rgb(244, 239, 230)")).toBe("light");
    expect(seamless("rgb(244, 239, 230)", { "data-theme": "auto" })).toBe("light");
  });

  it("asks for the dark theme on a dark page", () => {
    expect(seamless("rgb(18, 18, 18)")).toBe("dark");
    expect(seamless("rgba(30, 30, 40, 0.9)", { "data-theme": "auto" })).toBe("dark");
  });

  it("keeps an explicit light or dark", () => {
    expect(seamless("rgb(18, 18, 18)", { "data-theme": "light" })).toBe("light");
    expect(seamless("rgb(255, 255, 255)", { "data-theme": "dark" })).toBe("dark");
  });

  it("reads a gradient whose colours are all dark or all light", () => {
    expect(seamless({ image: "linear-gradient(rgb(20, 24, 28), rgb(28, 34, 40))" }, { "data-theme": "auto" })).toBe("dark");
    expect(seamless({ image: "radial-gradient(circle, rgb(255, 255, 255) 0%, rgb(244, 239, 230) 100%)" })).toBe("light");
    // A see-through gradient over a colour: the colour counts.
    expect(seamless({ color: "rgb(18, 18, 18)", image: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(0, 0, 0, 0))" })).toBe("dark");
  });

  it("takes the page's canvas where no element has a background", () => {
    expect(seamless(null)).toBe("light");
    expect(seamless(null, { "data-theme": "auto" }, "rgb(255, 255, 255)")).toBe("light");
    expect(seamless(null, {}, "rgb(18, 18, 18)")).toBe("dark");
  });

  it("takes a picture over a colour as that colour", () => {
    expect(seamless({ color: "rgb(20, 24, 28)", image: 'url("https://www.restaurant-website.example/holz.jpg")' })).toBe("dark");
  });

  // Light text on a light picture, dark text on the dark end of a gradient.
  it.each([
    ["a picture without a colour", { image: 'url("https://www.restaurant-website.example/gastraum.jpg")' }],
    ["a gradient from light to dark", { image: "linear-gradient(rgb(255, 255, 255), rgb(20, 24, 28))" }],
    ["a gradient over a picture", { image: 'linear-gradient(rgb(0, 0, 0), rgb(10, 10, 10)), url("x.jpg")' }],
    ["a half see-through gradient", { image: "linear-gradient(rgba(0, 0, 0, 0.2), rgb(0, 0, 0))" }],
    ["a colour in a notation it does not read", { color: "oklch(0.2 0 0)" }],
    ["a gradient in such a notation", { image: "linear-gradient(oklch(0.2 0 0), rgb(0, 0, 0))" }],
  ] as [string, Paint][])("keeps its own background behind %s, and says so once", (_name, background) => {
    const { page, query, frame } = mountSeamless(background, { "data-theme": "auto" });
    expect(query.has("seamless")).toBe(false);
    expect(query.get("theme")).toBe("auto");
    expect(frame.style.colorScheme).toBeUndefined();
    page.api.mount(page.add("div"), "cafe-morgenrot", { seamless: true });
    expect(page.warnings).toHaveLength(1);
    expect(page.warnings[0]).toContain("data-theme");
  });

  it("is see-through there when the page says light or dark", () => {
    const { page, query } = mountSeamless({ image: 'url("x.jpg")' }, { "data-theme": "dark" });
    expect(query.get("seamless")).toBe("1");
    expect(query.get("theme")).toBe("dark");
    expect(page.warnings).toEqual([]);
  });

  // FG-W1: on a page that declares color-scheme: dark the browser paints a
  // white canvas under a frame of the other scheme.
  it("keeps a seamless frame in the light colour scheme", () => {
    expect(mountSeamless("rgb(18, 18, 18)").frame.style.colorScheme).toBe("light");
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    page.load();
    expect(page.frameOf(el)!.style.colorScheme).toBeUndefined();
  });

  it("does not look at the page for a widget with its own background", () => {
    const page = widgetPage();
    page.body.computed.backgroundColor = "rgb(18, 18, 18)";
    const el = page.container("cafe-morgenrot");
    page.load();
    expect(src(page.frameOf(el)).searchParams.has("theme")).toBe(false);
  });

  describe("a hand-written seamless frame", () => {
    function handWritten(query: string, background: Paint) {
      const page = widgetPage();
      paint(page, background);
      const frame = page.add("iframe", { "data-platzeo-embed": "", src: `https://cafe-morgenrot.platzeo.de/embed?${query}` });
      const told: { data: unknown; origin: string }[] = [];
      frame.contentWindow = { postMessage: (data: unknown, origin: string) => told.push({ data, origin }) };
      page.load();
      page.message(frame, { type: "platzeo:ready", id: "a", lang: "de", title: "Reservierung" });
      return { page, frame, told };
    }

    it("is told what is behind it once it is ready", () => {
      const dark = handWritten("id=a&seamless=1", "rgb(20, 24, 28)");
      expect(dark.told).toEqual([
        { data: { type: "platzeo:backdrop", id: "a", backdrop: "dark" }, origin: "https://cafe-morgenrot.platzeo.de" },
      ]);
      expect(dark.frame.src).toBe("https://cafe-morgenrot.platzeo.de/embed?id=a&seamless=1");
      expect(dark.frame.style.colorScheme).toBe("light");
      expect(handWritten("id=a&seamless=true&theme=auto", "rgb(244, 239, 230)").told[0].data).toMatchObject({ backdrop: "light" });
    });

    it("is told when nobody can tell, with a warning", () => {
      const { told, page } = handWritten("id=a&seamless=1", { image: 'url("x.jpg")' });
      expect(told[0].data).toMatchObject({ backdrop: "unknown" });
      expect(page.warnings).toHaveLength(1);
      expect(page.warnings[0]).toContain("theme=light or theme=dark");
    });

    it("is left alone with a fixed theme or its own background", () => {
      expect(handWritten("id=a&seamless=1&theme=dark", "rgb(244, 239, 230)").told).toEqual([]);
      expect(handWritten("id=a&seamless=1&theme=LIGHT", "rgb(20, 24, 28)").told).toEqual([]);
      const own = handWritten("id=a&theme=auto", "rgb(20, 24, 28)");
      expect(own.told).toEqual([]);
      expect(own.frame.style.colorScheme).toBeUndefined();
    });
  });
});

describe("widget.js: ids", () => {
  // MA-W10: the first of two widgets with the same data-id never resized.
  it("gives the second widget with the same id one of its own and warns", () => {
    const page = widgetPage();
    const first = page.container("cafe-morgenrot", { "data-id": "reservierung" });
    const second = page.container("bistro-morgenstund", { "data-id": "reservierung" });
    page.load();
    expect(src(page.frameOf(first)).searchParams.get("id")).toBe("reservierung");
    expect(src(page.frameOf(second)).searchParams.get("id")).toBe("platzeo-1");
    expect(page.warnings).toHaveLength(1);
    expect(page.warnings[0]).toContain('"reservierung"');

    page.message(page.frameOf(first)!, { type: "platzeo:resize", id: "reservierung", height: 882 });
    page.message(page.frameOf(second)!, { type: "platzeo:resize", id: "platzeo-1", height: 1105 });
    expect(page.frameOf(first)?.style.height).toBe("882px");
    expect(page.frameOf(second)?.style.height).toBe("1105px");
  });

  // MA-W11: the loader kept the long id, the embed answered with the first
  // 64 characters, and every message was dropped.
  it("trims and cuts the id like the embed does", () => {
    const page = widgetPage();
    const long = page.container("cafe-morgenrot", { "data-id": "a".repeat(65) });
    const spaced = page.container("cafe-morgenrot", { "data-id": "  reservierung " });
    page.load();
    expect(src(page.frameOf(long)).searchParams.get("id")).toBe("a".repeat(64));
    expect(src(page.frameOf(spaced)).searchParams.get("id")).toBe("reservierung");
    page.message(page.frameOf(long)!, { type: "platzeo:resize", id: "a".repeat(64), height: 1105 });
    expect(page.frameOf(long)?.style.height).toBe("1105px");
  });

  // MA-W18: the address of a hand-written frame without an id was rewritten,
  // which loaded the frame a second time.
  it("leaves the address of a hand-written frame alone and still resizes it", () => {
    const page = widgetPage();
    const address = "https://cafe-morgenrot.platzeo.de/embed?lang=en&theme=dark&compact=1";
    const frame = page.add("iframe", { "data-platzeo-embed": "", src: address, title: "Reservation" });
    const el = page.container("cafe-morgenrot");
    page.load();
    expect(frame.src).toBe(address);
    expect(frame.attributes["data-platzeo-id"]).toBe("platzeo-1");
    expect(src(page.frameOf(el)).searchParams.get("id")).toBe("platzeo-2");
    // The embed answers with the id "default"; the frame is known by its window.
    page.message(frame, { type: "platzeo:resize", id: "default", height: 1245 });
    expect(frame.style.height).toBe("1245px");
    page.message(frame, { type: "platzeo:step-changed", id: "default", step: "datetime" });
    expect(page.events).toEqual([
      { name: "platzeo:step-changed", detail: { id: "platzeo-1", slug: "cafe-morgenrot", step: "datetime" } },
    ]);
    // The website wrote the title; the frame does not replace it.
    page.message(frame, { type: "platzeo:ready", id: "default", lang: "en", title: "Reserve a table" });
    expect(frame.title).toBe("Reservation");
  });

  // VP-05: the iframe snippet of the Widgets tab has `id=platzeo-1` written
  // in. Pasted twice, both frames had that id and the first never resized.
  it("tells two hand-written frames with the same id apart", () => {
    const page = widgetPage();
    const address = "https://cafe-morgenrot.platzeo.de/embed?id=platzeo-1";
    const first = page.add("iframe", { "data-platzeo-embed": "", src: address, height: "720" });
    const second = page.add("iframe", { "data-platzeo-embed": "", src: `${address}&compact=1`, height: "720" });
    page.load();
    expect([first.attributes["data-platzeo-id"], second.attributes["data-platzeo-id"]]).toEqual(["platzeo-1", "platzeo-2"]);
    expect([first.src, second.src]).toEqual([address, `${address}&compact=1`]);
    expect(page.warnings).toHaveLength(1);
    // Both embeds answer with the id of their address.
    page.message(first, { type: "platzeo:resize", id: "platzeo-1", height: 1103 });
    page.message(second, { type: "platzeo:resize", id: "platzeo-1", height: 929 });
    expect([first.style.height, second.style.height]).toEqual(["1103px", "929px"]);
    page.message(second, { type: "platzeo:step-changed", id: "platzeo-1", step: "guest" });
    expect(page.events.map((e) => e.detail.id)).toEqual(["platzeo-2"]);
  });

  it("keeps the id a hand-written frame has in its address", () => {
    const page = widgetPage();
    const frame = page.add("iframe", {
      "data-platzeo-embed": "",
      src: "https://cafe-morgenrot.platzeo.de/embed?id=platzeo-1",
    });
    const el = page.container("cafe-morgenrot");
    page.load();
    expect(frame.attributes["data-platzeo-id"]).toBe("platzeo-1");
    expect(src(page.frameOf(el)).searchParams.get("id")).toBe("platzeo-2");
    expect(page.warnings).toEqual([]);
  });
});

describe("widget.js: messages of the frame", () => {
  function mounted(attributes: Record<string, string> = {}) {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot", attributes);
    page.load();
    return { page, el, frame: page.frameOf(el)! };
  }

  // MA-W13: the minimum height stayed and left an empty band under short states.
  it("holds the minimum height only until the frame reports its own", () => {
    const { page, frame } = mounted();
    expect(frame.style.minHeight).toBe("560px");
    page.message(frame, { type: "platzeo:resize", id: "platzeo-1", height: 319 });
    expect(frame.style.height).toBe("319px");
    expect(frame.style.minHeight).toBe("");
  });

  it("does the same for a hand-written frame", () => {
    const page = widgetPage();
    const frame = page.add("iframe", { "data-platzeo-embed": "", src: "https://cafe-morgenrot.platzeo.de/embed?id=a" });
    frame.style.minHeight = "560px";
    page.load();
    page.message(frame, { type: "platzeo:resize", id: "a", height: 495 });
    expect(frame.style.minHeight).toBe("");
  });

  it("removes the loading text when the frame has loaded or reports a height", () => {
    const { page, el, frame } = mounted();
    expect(el.children.map((c) => c.tagName)).toEqual(["div", "iframe"]);
    page.message(frame, { type: "platzeo:resize", id: "platzeo-1", height: 700 });
    expect(el.children.map((c) => c.tagName)).toEqual(["iframe"]);
  });

  it("passes steps and the booking on as events on the document", () => {
    const { page, frame } = mounted({ "data-id": "reservierung" });
    for (const step of ["datetime", "guest", "confirm"]) {
      page.message(frame, { type: "platzeo:step-changed", id: "reservierung", step });
    }
    page.message(frame, { type: "platzeo:booking-confirmed", id: "reservierung", status: "confirmed" });
    page.message(frame, { type: "platzeo:step-changed", id: "reservierung", step: "done" });
    const detail = (step: string) => ({ id: "reservierung", slug: "cafe-morgenrot", step });
    expect(page.events).toEqual([
      { name: "platzeo:step-changed", detail: detail("datetime") },
      { name: "platzeo:step-changed", detail: detail("guest") },
      { name: "platzeo:step-changed", detail: detail("confirm") },
      { name: "platzeo:booking-confirmed", detail: { ...detail("done"), status: "confirmed" } },
      { name: "platzeo:step-changed", detail: detail("done") },
    ]);
  });

  // V2G-102: the event fires for every form that was sent. The status says
  // whether that is a booking, a request or an unconfirmed address.
  it("says with the booking event what the guest has now", () => {
    const { page, frame } = mounted();
    for (const status of ["confirmed", "pending", "unverified", "paid", 7, undefined]) {
      page.message(frame, { type: "platzeo:booking-confirmed", id: "platzeo-1", status });
    }
    expect(page.events.map((e) => e.detail.status)).toEqual(["confirmed", "pending", "unverified", undefined, undefined, undefined]);
    expect(page.events.every((e) => e.name === "platzeo:booking-confirmed" && e.detail.step === "done")).toBe(true);
  });

  it("ignores messages from another window or another site", () => {
    const { page, frame } = mounted();
    page.message(frame, { type: "platzeo:resize", id: "platzeo-1", height: 5000 }, { source: {} });
    page.message(frame, { type: "platzeo:resize", id: "platzeo-1", height: 5000 }, { origin: "https://evil.example" });
    page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "done" }, { origin: "https://evil.example" });
    page.message(frame, { type: "platzeo:ready", id: "platzeo-1", title: "x" }, { source: {} });
    for (const junk of [null, "platzeo:resize", 42, { type: 5 }, { type: "platzeo:resize", id: "__proto__", height: 9 }]) {
      page.message(frame, junk, { source: null });
    }
    expect(frame.style.height).toBeUndefined();
    expect(frame.title).toBe("Reservierung");
    expect(page.events).toEqual([]);
  });

  describe("scrolling back to the top of the form on a step change", () => {
    it("does not scroll for the step the form starts with", () => {
      const { page, el, frame } = mounted();
      frame.rect = { ...frame.rect, top: -400 };
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "datetime" });
      expect(el.scrolls).toEqual([]);
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "guest" });
      expect(el.scrolls).toHaveLength(1);
    });

    it("leaves the page alone while the top of the form is visible", () => {
      const { page, el, frame } = mounted();
      frame.rect = { ...frame.rect, top: 120 };
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "datetime" });
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "guest" });
      expect(el.scrolls).toEqual([]);
    });

    // MA-W16: the form's heading ended up under a sticky header.
    it("keeps the space of data-scroll-offset free", () => {
      const { page, el, frame } = mounted({ "data-scroll-offset": "80" });
      expect(el.style.scrollMarginTop).toBe("80px");
      el.computed.scrollMarginTop = "80px";
      // Top edge at 40 px: visible in the window, but under the header.
      frame.rect = { ...frame.rect, top: 40 };
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "datetime" });
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "guest" });
      expect(el.scrolls).toHaveLength(1);
    });

    it("finds a header that stays at the top of the window by itself", () => {
      const { page, el, frame } = mounted();
      const header = page.add("header");
      header.computed.position = "sticky";
      header.rect = { top: 0, left: 0, width: 390, height: 80, bottom: 80 };
      page.document.elementFromPoint = () => header;
      frame.rect = { ...frame.rect, top: 40 };
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "datetime" });
      page.message(frame, { type: "platzeo:step-changed", id: "platzeo-1", step: "guest" });
      expect(el.style.scrollMarginTop).toBe("80px");
      expect(el.scrolls).toHaveLength(1);
    });
  });
});

describe("widget.js: Platzeo.mount, unmount and refresh", () => {
  // MA-W8: a second mount was ignored, and an emptied container stayed empty.
  it("replaces what is mounted when mount is called again", () => {
    const page = widgetPage().load();
    const el = page.add("div", { id: "x" });
    expect(page.api.mount("#x", "cafe-morgenrot", { id: "first" })).toBe("first");
    expect(page.api.mount("#x", "bistro-morgenstund", { id: "third", lang: "en" })).toBe("third");
    expect(el.find("iframe")).toHaveLength(1);
    const url = src(page.frameOf(el));
    expect(url.hostname).toBe("bistro-morgenstund.platzeo.de");
    expect(Object.fromEntries(url.searchParams)).toEqual({ id: "third", lang: "en" });
  });

  it("mounts again into a container the page has emptied", () => {
    const page = widgetPage().load();
    const el = page.add("div", { id: "x" });
    page.api.mount(el, "cafe-morgenrot");
    for (const child of [...el.children]) el.removeChild(child);
    page.api.mount(el, "cafe-morgenrot");
    expect(el.find("iframe")).toHaveLength(1);
    // … and refresh() does it for a data-platzeo-booking container.
    const auto = page.container("cafe-morgenrot");
    page.api.refresh();
    for (const child of [...auto.children]) auto.removeChild(child);
    page.api.refresh();
    expect(auto.find("iframe")).toHaveLength(1);
  });

  it("refresh leaves a working widget alone", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    page.load();
    const frame = page.frameOf(el);
    page.api.refresh();
    expect(page.frameOf(el)).toBe(frame);
    expect(el.find("iframe")).toHaveLength(1);
  });

  it("unmount takes the widget out and frees its id", () => {
    const page = widgetPage().load();
    const el = page.add("div", { id: "x" });
    page.api.mount(el, "cafe-morgenrot", { id: "main" });
    page.api.unmount("#x");
    expect(el.children).toEqual([]);
    expect(el.attributes["data-platzeo-mounted"]).toBeUndefined();
    expect(el.style.position).toBe("");
    expect(page.api.mount(el, "cafe-morgenrot", { id: "main" })).toBe("main");
    expect(page.warnings).toEqual([]);
  });

  it("does nothing and does not throw without an element or a slug", () => {
    const page = widgetPage().load();
    expect(page.api.mount("#missing", "cafe-morgenrot")).toBeNull();
    expect(() => page.api.unmount("#missing")).not.toThrow();
    expect(page.api.mount(page.add("div"), undefined)).toBeNull();
  });

  // MA-W5: `innerHTML = ""` threw on a page that enforces Trusted Types.
  // The fake element throws on any innerHTML, so mounting at all proves it.
  it("empties the container without innerHTML", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    page.add("p", {}, el);
    page.load();
    expect(el.children.map((c) => c.tagName)).toEqual(["div", "iframe"]);
  });

  // MA-W9: Platzeo.mount right after the async tag threw "Platzeo is not defined".
  it("runs what the page queued in platzeoReady, and later pushes at once", () => {
    const calls: string[] = [];
    const page = widgetPage({ ready: [(api: unknown) => calls.push(typeof (api as { mount: unknown }).mount)] });
    const el = page.add("div", { id: "x" });
    page.load();
    expect(calls).toEqual(["function"]);
    (page.window.platzeoReady as { push(fn: unknown): void }).push((api: { mount(el: string, slug: string): string }) => {
      calls.push(api.mount("#x", "cafe-morgenrot"));
    });
    expect(calls).toEqual(["function", "platzeo-1"]);
    expect(el.find("iframe")).toHaveLength(1);
  });

  it("waits with the queue until the page is parsed", () => {
    const calls: string[] = [];
    const page = widgetPage({ readyState: "loading", ready: [() => calls.push("ready")] });
    page.load();
    expect(calls).toEqual([]);
    const el = page.container("cafe-morgenrot");
    page.parsed();
    expect(calls).toEqual(["ready"]);
    expect(el.find("iframe")).toHaveLength(1);
  });
});

// MA-W4 / G-29: a website whose Content-Security-Policy forbids the frame
// showed an empty block of 560 px.
describe("widget.js: the website's policy refuses the frame", () => {
  it("shows a link to the booking page instead", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot", { "data-lang": "en", "data-compact": "1" });
    page.load();
    page.cspViolation({ effectiveDirective: "frame-src", blockedURI: "https://cafe-morgenrot.platzeo.de" });
    const [link] = el.find("a");
    expect(link.href).toBe("https://cafe-morgenrot.platzeo.de/");
    expect(link.textContent).toBe("Book a table online");
    expect([link.target, link.rel]).toEqual(["_blank", "noopener"]);
    expect(page.frameOf(el)?.style.display).toBe("none");
    expect(el.children.map((c) => c.tagName)).toEqual(["a", "iframe"]);
    // Once only.
    page.cspViolation({ effectiveDirective: "frame-src", blockedURI: "https://cafe-morgenrot.platzeo.de" });
    expect(el.find("a")).toHaveLength(1);
  });

  it("is German unless the widget or the website is English", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    page.load();
    page.cspViolation({ effectiveDirective: "default-src", blockedURI: "https://cafe-morgenrot.platzeo.de/embed?id=platzeo-1" });
    expect(el.find("a")[0].textContent).toBe("Tisch online reservieren");
  });

  it("does the same next to a hand-written frame", () => {
    const page = widgetPage({ script: "http://127.0.0.1:3000/widget.js" });
    const frame = page.add("iframe", { "data-platzeo-embed": "", src: "http://127.0.0.1:3000/cafe-morgenrot/embed?lang=en" });
    page.load();
    page.cspViolation({ effectiveDirective: "frame-src", blockedURI: "http://127.0.0.1:3000" });
    const [link] = page.body.find("a");
    expect(link.href).toBe("http://127.0.0.1:3000/cafe-morgenrot");
    expect(link.textContent).toBe("Book a table online");
    expect(frame.style.display).toBe("none");
  });

  it("ignores other violations, report-only policies and frames that work", () => {
    const page = widgetPage();
    const el = page.container("cafe-morgenrot");
    const working = page.container("bistro-morgenstund");
    page.load();
    page.cspViolation({ effectiveDirective: "img-src", blockedURI: "https://cafe-morgenrot.platzeo.de" });
    page.cspViolation({ effectiveDirective: "frame-src", blockedURI: "https://ads.example" });
    page.cspViolation({ effectiveDirective: "frame-src", blockedURI: "https://cafe-morgenrot.platzeo.de", disposition: "report" });
    page.message(page.frameOf(working)!, { type: "platzeo:resize", id: "platzeo-2", height: 900 });
    page.cspViolation({ effectiveDirective: "default-src", blockedURI: "https://bistro-morgenstund.platzeo.de" });
    expect(el.find("a")).toEqual([]);
    expect(working.find("a")).toEqual([]);
  });
});
