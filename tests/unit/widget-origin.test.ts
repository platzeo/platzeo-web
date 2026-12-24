import { describe, expect, it } from "vitest";
import { widgetPage } from "../helpers/widget-page";

// public/widget.js resizes an embedded booking form when the frame reports
// its height. It only listens to frames of the site it was loaded from.
// The audit could not see the resize on a local server: the script trusted
// https hosts under platzeo.de only, and the local snippet uses
// http://<slug>.localhost:<port>. The trusted origins now follow the origin
// of the script itself. This runs the real file against a minimal page.

/** Loads widget.js as if `scriptSrc` had been on a page with one hand-written embed frame. */
function loadWidget(scriptSrc: string, frameSrc: string) {
  const page = widgetPage({ script: scriptSrc });
  const iframe = page.add("iframe", { "data-platzeo-embed": "", src: frameSrc });
  page.load();

  return {
    iframe,
    /** A resize message from `origin`; returns the height the frame has afterwards. */
    resizeFrom(origin: string, height: number, source: unknown = iframe.contentWindow): string | undefined {
      page.message(iframe, { type: "platzeo:resize", id: "platzeo-1", height }, { origin, source });
      return iframe.style.height;
    },
  };
}

describe("widget.js: whose resize messages count", () => {
  it("resizes for the restaurant subdomain of the production site", () => {
    const w = loadWidget("https://platzeo.de/widget.js", "https://weinstube-rebstock.platzeo.de/embed?id=platzeo-1");
    expect(w.resizeFrom("https://weinstube-rebstock.platzeo.de", 1156)).toBe("1156px");
    expect(w.resizeFrom("https://weinstube-rebstock.platzeo.rbm.systems", 1200)).toBe("1200px");
  });

  it("ignores everything else when loaded from production", () => {
    const w = loadWidget("https://platzeo.de/widget.js", "https://weinstube-rebstock.platzeo.de/embed?id=platzeo-1");
    for (const origin of [
      "http://weinstube-rebstock.platzeo.de", // not https
      "https://weinstube-rebstock.platzeo.de:8443", // another port
      "https://evilplatzeo.de",
      "https://platzeo.de.evil.example",
      "https://www.restaurant-website.example", // the host page itself
      "http://localhost:3000",
      "http://weinstube-rebstock.localhost:3000",
      "null",
      "",
    ]) {
      expect(w.resizeFrom(origin, 999), origin).toBeUndefined();
    }
  });

  it("resizes a frame from the restaurant's own name, and only for that name", () => {
    const w = loadWidget("https://platzeo.de/widget.js", "https://reservierung.rebstock.example/embed?id=platzeo-1");
    expect(w.resizeFrom("https://other.example", 999)).toBeUndefined();
    expect(w.resizeFrom("https://reservierung.rebstock.example", 999, {})).toBeUndefined();
    expect(w.resizeFrom("https://reservierung.rebstock.example", 1156)).toBe("1156px");
  });

  // The snippet of the Widgets tab on a local server: script from
  // http://localhost:3000, frame from http://<slug>.localhost:3000.
  it("resizes for a restaurant subdomain of a local server", () => {
    const w = loadWidget("http://localhost:3000/widget.js", "http://weinstube-rebstock.localhost:3000/embed?id=platzeo-1");
    expect(w.resizeFrom("http://weinstube-rebstock.localhost:3000", 1824)).toBe("1824px");
    expect(w.resizeFrom("http://localhost:3000", 1830)).toBe("1830px");
  });

  it("keeps a local script to its own scheme and port", () => {
    const w = loadWidget("http://localhost:3000/widget.js", "http://weinstube-rebstock.localhost:3000/embed?id=platzeo-1");
    for (const origin of [
      "http://weinstube-rebstock.localhost:3001",
      "https://weinstube-rebstock.localhost:3000",
      "http://evil.example:3000",
      "http://weinstube-rebstock.platzeo.de",
    ]) {
      expect(w.resizeFrom(origin, 999), origin).toBeUndefined();
    }
  });

  it("only listens to the frame the message came from", () => {
    const w = loadWidget("https://platzeo.de/widget.js", "https://weinstube-rebstock.platzeo.de/embed?id=platzeo-1");
    expect(w.resizeFrom("https://weinstube-rebstock.platzeo.de", 700, { other: "window" })).toBeUndefined();
  });
});
