import { readFileSync } from "node:fs";
import path from "node:path";

// A page just big enough to run public/widget.js on it: elements with
// attributes, children and inline styles, a document that finds them, and a
// window that receives messages. The real file runs unchanged.

const SOURCE = readFileSync(path.join(process.cwd(), "public/widget.js"), "utf8");

type Handler = (event: never) => void;

export class FakeElement {
  nodeType = 1;
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  /** What getComputedStyle answers for this element, over the defaults. */
  computed: Record<string, string> = {};
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  textContent = "";
  listeners: Record<string, Handler[]> = {};
  /** Set for <iframe>: the window its messages come from. */
  contentWindow: object | null = null;
  rect = { top: 0, left: 0, width: 600, height: 560, bottom: 560 };
  scrolls: unknown[] = [];
  [key: string]: unknown;

  constructor(
    public tagName: string,
    private page: { root: FakeElement | null },
  ) {
    if (tagName === "iframe") this.contentWindow = {};
  }

  // A page that enforces Trusted Types refuses a plain string here.
  set innerHTML(_value: string) {
    throw new TypeError("This document requires 'TrustedHTML' assignment.");
  }

  get src(): string {
    return this.attributes.src ?? "";
  }
  set src(value: string) {
    this.attributes.src = String(value);
  }
  get title(): string {
    return this.attributes.title ?? "";
  }
  set title(value: string) {
    this.attributes.title = String(value);
  }

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }
  get isConnected(): boolean {
    return this.page.root?.contains(this) ?? false;
  }

  getAttribute(name: string): string | null {
    return name in this.attributes ? this.attributes[name] : null;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
  }
  appendChild(child: FakeElement) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child: FakeElement, before: FakeElement) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.splice(this.children.indexOf(before), 0, child);
    return child;
  }
  removeChild(child: FakeElement) {
    this.children = this.children.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  contains(other: FakeElement): boolean {
    for (let node: FakeElement | null = other; node; node = node.parentNode) {
      if (node === this) return true;
    }
    return false;
  }
  addEventListener(name: string, fn: Handler) {
    (this.listeners[name] ??= []).push(fn);
  }
  getBoundingClientRect() {
    return this.rect;
  }
  scrollIntoView(options: unknown) {
    this.scrolls.push(options);
  }
  /** Every element below this one, in document order. */
  descendants(): FakeElement[] {
    return this.children.flatMap((c) => [c, ...c.descendants()]);
  }
  find(tagName: string): FakeElement[] {
    return this.descendants().filter((e) => e.tagName === tagName);
  }
}

export interface WidgetPageOptions {
  /** Address widget.js is loaded from. */
  script?: string;
  /** Address of the website that uses the widget. */
  page?: string;
  /** `lang` of the website's <html>. */
  htmlLang?: string;
  /** "loading": the script runs before the page is parsed. */
  readyState?: "loading" | "complete";
  /** What the website put into window.platzeoReady before the script ran. */
  ready?: unknown[];
}

export interface PlatzeoApi {
  mount(el: FakeElement | string, slug?: unknown, opts?: Record<string, unknown>): string | null;
  unmount(el: FakeElement | string): void;
  refresh(): void;
}

export function widgetPage(options: WidgetPageOptions = {}) {
  const scriptSrc = options.script ?? "https://platzeo.de/widget.js";
  const pageUrl = new URL(options.page ?? "https://www.restaurant-website.example/reservieren");
  const tree: { root: FakeElement | null } = { root: null };
  const html = new FakeElement("html", tree);
  tree.root = html;
  if (options.htmlLang) html.attributes.lang = options.htmlLang;
  const body = html.appendChild(new FakeElement("body", tree));

  const warnings: string[] = [];
  const events: { name: string; detail: { id: string; slug: string; step: unknown; status?: unknown } }[] = [];
  const documentListeners: Record<string, Handler[]> = {};
  const windowListeners: Record<string, Handler[]> = {};

  function matches(el: FakeElement, selector: string): boolean {
    if (selector === "iframe[data-platzeo-embed]") return el.tagName === "iframe" && "data-platzeo-embed" in el.attributes;
    if (selector === "[data-platzeo-booking]") return "data-platzeo-booking" in el.attributes;
    if (selector.startsWith("#")) return el.attributes.id === selector.slice(1);
    return false;
  }

  const document = {
    currentScript: { src: scriptSrc },
    readyState: options.readyState ?? "complete",
    documentElement: html,
    body,
    createElement: (tagName: string) => new FakeElement(tagName, tree),
    getElementsByTagName: () => [],
    querySelectorAll: (selector: string) => html.descendants().filter((el) => matches(el, selector)),
    querySelector: (selector: string) => html.descendants().find((el) => matches(el, selector)) ?? null,
    elementFromPoint: () => null as FakeElement | null,
    addEventListener: (name: string, fn: Handler) => {
      (documentListeners[name] ??= []).push(fn);
    },
    dispatchEvent: (event: { type: string; detail: { id: string; slug: string; step: unknown; status?: unknown } }) => {
      events.push({ name: event.type, detail: event.detail });
      return true;
    },
  };

  const window: Record<string, unknown> = {
    location: { href: pageUrl.href, origin: pageUrl.origin, hostname: pageUrl.hostname },
    innerHeight: 800,
    addEventListener: (name: string, fn: Handler) => {
      (windowListeners[name] ??= []).push(fn);
    },
    platzeoReady: options.ready,
  };
  const console = { warn: (message: string) => warnings.push(String(message)) };
  window.console = console;

  const computedStyle = (el: FakeElement) => ({
    position: "static",
    backgroundColor: "rgba(0, 0, 0, 0)",
    backgroundImage: "none",
    scrollMarginTop: "0px",
    scrollPaddingTop: "auto",
    ...el.computed,
  });

  function fire(listeners: Record<string, Handler[]>, name: string, event: unknown) {
    for (const fn of listeners[name] ?? []) fn(event as never);
  }

  const page = {
    html,
    body,
    document,
    window,
    warnings,
    events,
    get api(): PlatzeoApi {
      return window.Platzeo as PlatzeoApi;
    },
    /** An element in the page's <body> (or in `parent`). */
    add(tagName: string, attributes: Record<string, string> = {}, parent: FakeElement = body): FakeElement {
      const el = new FakeElement(tagName, tree);
      Object.assign(el.attributes, attributes);
      return parent.appendChild(el);
    },
    /** `<div data-platzeo-booking="slug" …>` */
    container(slug: string, attributes: Record<string, string> = {}): FakeElement {
      return page.add("div", { "data-platzeo-booking": slug, ...attributes });
    },
    /** Runs widget.js on the page as it is now. */
    load() {
      new Function("window", "document", "getComputedStyle", "console", SOURCE)(window, document, computedStyle, console);
      return page;
    },
    /** The page has been parsed (for `readyState: "loading"`). */
    parsed() {
      document.readyState = "complete";
      fire(documentListeners, "DOMContentLoaded", {});
    },
    /** A message as the browser delivers it. Default sender: the frame's own window. */
    message(iframe: FakeElement, data: unknown, from: { origin?: string; source?: unknown } = {}) {
      const origin = from.origin ?? new URL(iframe.src, pageUrl).origin;
      const source = "source" in from ? from.source : iframe.contentWindow;
      fire(windowListeners, "message", { origin, data, source });
    },
    /** The browser refused something because of the website's Content-Security-Policy. */
    cspViolation(event: { effectiveDirective: string; blockedURI: string; disposition?: string }) {
      fire(documentListeners, "securitypolicyviolation", { disposition: "enforce", ...event });
    },
    /** The frame inside a container, if it has one. */
    frameOf(el: FakeElement): FakeElement | undefined {
      return el.find("iframe")[0];
    },
  };
  return page;
}
