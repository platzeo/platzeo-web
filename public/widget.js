/*!
 * platzeo.de booking widget – iframe loader
 *
 * Usage:
 *   <div data-platzeo-booking="your-slug"></div>
 *   <script async src="https://platzeo.de/widget.js"></script>
 *
 * Load this file from platzeo.de, not from a copy on your own server: the
 * loader looks for the booking page next to the address it was loaded from,
 * and a copy gets no fixes.
 *
 * The loader puts an <iframe> of the hosted booking page
 * (https://<slug>.platzeo.de/embed) into the container and keeps its height
 * in sync, so the widget always looks and behaves exactly like the booking
 * page. The container itself stays.
 *
 * Optional attributes on the container (values in any case):
 *   data-theme="light|dark|auto"   override the theme
 *   data-primary="#14422b"         override the primary colour (six-digit hex)
 *   data-lang="de|en"              language of the form
 *   data-compact="1"               hide the hero (logo, welcome text)
 *   data-seamless="1"              transparent background, no outer card. The
 *                                  theme then follows the background of the
 *                                  page, not the visitor's device, unless
 *                                  data-theme says light or dark. Where the
 *                                  loader cannot tell light from dark (a
 *                                  picture without a background colour, a
 *                                  gradient from light to dark) the widget
 *                                  keeps its own background; data-theme
 *                                  "light" or "dark" makes it see-through.
 *   data-sections="activities,events"  show the restaurant's activities and/or
 *                                  events below the table form ("all": both)
 *   data-id="my-form"              instance id (used in events), default
 *                                  platzeo-<n>; unique per page, 64 characters
 *   data-min-height="560"          height in px until the frame reports its own
 *   data-scroll-offset="80"        px to keep free above the widget when it
 *                                  scrolls to its top on a step change (a
 *                                  sticky header); scroll-margin-top on the
 *                                  container does the same
 *
 * Already embedding the iframe yourself? Add data-platzeo-embed and the loader
 * will auto-resize it:
 *   <iframe data-platzeo-embed src="https://your-slug.platzeo.de/embed?id=main"></iframe>
 * For a frame with seamless=1 and no theme=light|dark in its address the
 * loader also tells the frame what is behind it, and the frame takes the
 * fitting theme.
 *
 * JavaScript API (for SPAs that inject containers after load):
 *   window.Platzeo.mount(elOrSelector, slug, { theme, primary, lang, compact,
 *     seamless, sections, id, minHeight, scrollOffset })
 *       mounts, or replaces what is mounted there; returns the instance id
 *   window.Platzeo.unmount(elOrSelector)
 *   window.Platzeo.refresh()       mounts containers added since the last run
 * The script is loaded async, so window.Platzeo may not exist yet when your
 * code runs. This works at any time, before and after the script has loaded:
 *   (window.platzeoReady = window.platzeoReady || []).push(function (Platzeo) { … });
 *
 * Events (CustomEvent on document, e.detail = { id, slug, step, partySize };
 * partySize is missing on the first step-changed):
 *   "platzeo:step-changed"       step is "datetime" | "guest" | "confirm" | "done"
 *   "platzeo:booking-confirmed"  the form was sent. step is "done", and
 *                                e.detail.status says what the guest has now:
 *                                "confirmed"   a confirmed booking
 *                                "pending"     a request the restaurant still
 *                                              has to accept
 *                                "unverified"  the guest still has to confirm
 *                                              the e-mail address
 *
 * A Content-Security-Policy of the host page has to allow this script
 * (script-src https://platzeo.de) and the frame (frame-src
 * https://*.platzeo.de, or the restaurant's own name). When the frame is blocked, the loader shows a link to
 * the booking page instead.
 */
(function () {
  "use strict";
  if (window.__platzeoWidgetLoaded) return;
  window.__platzeoWidgetLoaded = true;

  var KNOWN_ROOTS = ["platzeo.de", "platzeo.rbm.systems"];
  // A restaurant's address as the app accepts it (lib/validations.ts), and
  // short enough for one label of a host name.
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  var SLUG_MAX = 63;
  // The embed cuts the id it echoes at this length (app/[slug]/embed/page.tsx).
  var ID_MAX = 64;

  function warn(message) {
    try { if (window.console && console.warn) console.warn("[platzeo] " + message); } catch (e) { /* no console */ }
  }

  function parseUrl(value, base) {
    try { return base ? new URL(value, base) : new URL(value); } catch (e) { return null; }
  }

  function endsWith(str, suffix) {
    return str.length >= suffix.length && str.indexOf(suffix, str.length - suffix.length) !== -1;
  }

  // Resolve the origin we were loaded from (→ embed host + trusted message origins).
  var currentScript = document.currentScript || (function () {
    var s = document.getElementsByTagName("script");
    for (var i = s.length - 1; i >= 0; i--) if (/\/widget\.js(\?|$)/.test(s[i].src)) return s[i];
    return null;
  })();
  var pageHref = String(window.location.href);
  var scriptUrl = parseUrl(currentScript && currentScript.src ? currentScript.src : pageHref, pageHref) ||
    parseUrl("https://platzeo.de/widget.js");
  var scriptProto = scriptUrl.protocol || "https:";
  var scriptPort = scriptUrl.port || "";
  var scriptHost = (scriptUrl.hostname || "").toLowerCase();
  var rootHost = (function () {
    for (var i = 0; i < KNOWN_ROOTS.length; i++) {
      if (scriptHost === KNOWN_ROOTS[i] || endsWith(scriptHost, "." + KNOWN_ROOTS[i])) return KNOWN_ROOTS[i];
    }
    return scriptHost.replace(/^www\./, "");
  })();
  var isKnownRoot = KNOWN_ROOTS.indexOf(rootHost) !== -1;
  // An address made of numbers (127.0.0.1, [::1]) has no subdomains: the
  // restaurant is then the first part of the path, as on the app's own host.
  var pathForm = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(scriptHost) || scriptHost.charAt(0) === "[";

  // Whose messages are trusted. Two cases:
  //  1. The site this script was loaded from: same scheme and port, and its
  //     host or a restaurant subdomain of it. A script from
  //     https://platzeo.de trusts https://<slug>.platzeo.de; one from
  //     http://localhost:3000 trusts http://<slug>.localhost:3000. A plain
  //     http page can therefore never speak for the https site.
  //  2. The known production sites, over https and the default port only
  //     (a frame from <slug>.platzeo.rbm.systems next to a script from
  //     platzeo.de, and the other way round).
  function isAllowedOrigin(origin) {
    var m = /^(https?):\/\/([^/:]+)(?::(\d+))?$/.exec(String(origin || ""));
    if (!m) return false;
    var proto = m[1] + ":";
    var host = m[2].toLowerCase();
    var port = m[3] || "";
    if (proto === scriptProto && port === scriptPort &&
        (host === scriptHost || host === rootHost || endsWith(host, "." + rootHost))) return true;
    if (proto !== "https:" || port) return false;
    for (var i = 0; i < KNOWN_ROOTS.length; i++) {
      if (host === KNOWN_ROOTS[i] || endsWith(host, "." + KNOWN_ROOTS[i])) return true;
    }
    return false;
  }

  //  3. For a frame written into the page by hand: the address in its own
  //     src, when it has the script's scheme. The website put it there itself;
  //     it may be the restaurant's own name (reservierung.example.de).
  function isFramesOwnOrigin(ev) {
    for (var id in frames) {
      if (ev.source && frames[id].iframe.contentWindow === ev.source) {
        var src = parseUrl(frames[id].iframe.getAttribute("src") || "", pageHref);
        return !!src && src.protocol === scriptProto && src.origin === ev.origin;
      }
    }
    return false;
  }

  // ── Values from attributes and options ────────────────────────────────
  function text(value) {
    return value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  /** The slug in the app's own form, or null when it is none. */
  function cleanSlug(value) {
    var slug = text(value).toLowerCase();
    return slug.length <= SLUG_MAX && SLUG_RE.test(slug) ? slug : null;
  }

  /** Trimmed and cut like the embed does it, so both sides mean the same id. */
  function cleanId(value) {
    return text(value).slice(0, ID_MAX);
  }

  function oneOf(name, value, allowed) {
    var v = text(value).toLowerCase();
    if (!v) return "";
    if (allowed.indexOf(v) !== -1) return v;
    warn(name + ' "' + v.slice(0, 40) + '" is not one of ' + allowed.join(", ") + " and is ignored.");
    return "";
  }

  function cleanPrimary(value) {
    var v = text(value).replace(/^#/, "").toLowerCase();
    if (!v) return "";
    if (/^[0-9a-f]{6}$/.test(v)) return v;
    warn('primary "' + v.slice(0, 40) + '" is not a six-digit hex colour like #14422b and is ignored.');
    return "";
  }

  function cleanSections(value) {
    var list = Object.prototype.toString.call(value) === "[object Array]" ? value.join(",") : text(value);
    var names = list.toLowerCase().split(/[\s,;+]+/), out = [];
    for (var i = 0; i < names.length; i++) {
      if ((names[i] === "activities" || names[i] === "events" || names[i] === "all") && out.indexOf(names[i]) === -1) {
        out.push(names[i]);
      }
    }
    return out.join(",");
  }

  function truthy(v) {
    if (v === true || v === 1) return true;
    if (typeof v !== "string") return false;
    v = v.toLowerCase();
    return v === "1" || v === "" || v === "true" || v === "yes" || v === "on";
  }

  function attr(el, name, opts, key) {
    if (opts && opts[key] != null) return opts[key];
    var v = el.getAttribute("data-" + name);
    return v == null ? undefined : v;
  }

  /** Language of the loader's own texts until the frame says which one it has. */
  function hostLang(lang) {
    if (lang === "de" || lang === "en") return lang;
    var page = document.documentElement ? text(document.documentElement.getAttribute("lang")).toLowerCase() : "";
    return page.indexOf("en") === 0 ? "en" : "de";
  }

  // ── Addresses ─────────────────────────────────────────────────────────
  // The address of a restaurant's page: "/embed" or "/" (the booking page).
  // `slug` has passed cleanSlug. The host is set through the URL API and
  // compared afterwards, so no value can make the frame point anywhere else.
  function tenantUrl(slug, path) {
    if (!scriptHost) return null;
    var port = scriptPort ? ":" + scriptPort : "";
    if (pathForm) return parseUrl(scriptProto + "//" + scriptUrl.hostname + port + "/" + slug + (path === "/" ? "" : path));
    var url = parseUrl(scriptProto + "//" + rootHost + port + path);
    if (!url) return null;
    var host = slug + "." + rootHost;
    url.hostname = host;
    return url.hostname === host && url.pathname === path ? url : null;
  }

  /** The booking page that belongs to an embed address. */
  function bookingPageOf(iframe) {
    var url = parseUrl(iframe.getAttribute("src") || "", pageHref);
    if (!url) return null;
    url.pathname = url.pathname.replace(/\/embed\/?$/, "") || "/";
    url.search = "";
    url.hash = "";
    return url;
  }

  // ── What is behind a seamless widget ──────────────────────────────────
  // A seamless frame is see-through. Its text has to be readable on the page
  // behind it, and that page does not change with the visitor's device.
  // Verdicts: true dark, false light, null cannot tell, undefined nothing
  // painted here (look further up).
  var RGB = "rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,\\s/]+([\\d.]+)(%)?)?\\s*\\)";
  var RGB_ONLY = new RegExp("^" + RGB + "$");
  // Colours the browser may write in another notation; those are not read.
  var OTHER_COLOUR = /(?:color|color-mix|lab|lch|oklab|oklch|hsla?|hwb|light-dark)\(|#[0-9a-f]{3,8}\b|currentcolor/i;

  /** A match of RGB: its opacity and whether white text reads better on it. */
  function shade(m) {
    var lum = 0, weights = [0.2126, 0.7152, 0.0722];
    for (var i = 0; i < 3; i++) {
      var c = parseFloat(m[i + 1]) / 255;
      lum += weights[i] * (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    }
    return {
      alpha: m[4] == null ? 1 : parseFloat(m[4]) / (m[5] ? 100 : 1),
      // Below this luminance white text has the better contrast.
      dark: lum < 0.18,
    };
  }

  function colourVerdict(value) {
    value = String(value || "");
    if (!value || value === "transparent") return undefined;
    var m = RGB_ONLY.exec(value);
    if (!m) return null;
    var c = shade(m);
    return c.alpha < 0.5 ? undefined : c.dark;
  }

  // Gradients only: dark when every colour stop is dark, light when every
  // one is light. A gradient from light to dark has no answer.
  function gradientVerdict(image) {
    var re = new RegExp(RGB, "g"), m, solid = 0, clear = 0, dark = 0;
    while ((m = re.exec(image))) {
      var c = shade(m);
      if (c.alpha < 0.5) { clear++; continue; }
      solid++;
      if (c.dark) dark++;
    }
    if (OTHER_COLOUR.test(image.replace(re, ""))) return null;
    if (!solid) return clear ? undefined : null;
    if (clear) return null;
    return dark === solid ? true : dark === 0 ? false : null;
  }

  function paintVerdict(style) {
    var colour = colourVerdict(style.backgroundColor);
    var image = String(style.backgroundImage || "none");
    if (image === "none") return colour;
    if (/gradient\(/.test(image) && !/(?:url|image-set|image|element|cross-fade)\(/.test(image)) {
      var verdict = gradientVerdict(image);
      return verdict === undefined ? colour : verdict;
    }
    // A picture: nobody can know what it shows. A colour on the same element
    // (a texture over a colour) is taken as what is around the text.
    return colour === undefined ? null : colour;
  }

  // The page itself, where no element has a background: white, or the
  // browser's dark canvas on a page that declares color-scheme.
  function canvasIsDark() {
    var root = document.documentElement, probe = document.createElement("div");
    probe.style.cssText = "position:absolute;width:0;height:0;visibility:hidden;background-color:Canvas";
    root.appendChild(probe);
    var verdict = colourVerdict(getComputedStyle(probe).backgroundColor);
    root.removeChild(probe);
    return verdict === true;
  }

  function backdropIsDark(el) {
    try {
      for (var node = el; node && node.nodeType === 1; node = node.parentNode) {
        var verdict = paintVerdict(getComputedStyle(node));
        if (verdict !== undefined) return verdict;
      }
      return canvasIsDark();
    } catch (e) { /* not a rendered element */ }
    return null;
  }

  var backdropWarned = false;
  function warnAboutBackdrop(cure) {
    if (backdropWarned) return;
    backdropWarned = true;
    warn("seamless: the loader cannot tell whether the page behind the widget is light or dark (a background " +
      "picture without a background colour, or a gradient from light to dark). The widget keeps its own " +
      "background. " + cure + " makes it see-through.");
  }

  // A page that declares color-scheme: dark gives a frame of the other
  // scheme an opaque white canvas, under the light text of the dark theme.
  // The embed declares none, which counts as light; the same on the frame
  // keeps it see-through.
  function keepSeeThrough(iframe) {
    iframe.style.colorScheme = "light";
  }

  /** A flag in an embed address, read as the embed reads it. */
  function flagOf(url, name) {
    var v = text(url.searchParams.get(name)).toLowerCase();
    return v === "1" || v === "true" || v === "yes" || v === "on";
  }

  // ── Registry ──────────────────────────────────────────────────────────
  // id → { id, iframe, slug, el, placeholder, lang, ownTitle, sized, stepSeen, alive, blocked, link, autoOffset }
  var frames = Object.create(null);
  var counter = 0;

  function connected(node) {
    if (typeof node.isConnected === "boolean") return node.isConnected;
    return !!(document.documentElement && document.documentElement.contains(node));
  }

  /** The entry of an id whose frame is still on the page. */
  function live(id) {
    var entry = frames[id];
    if (!entry) return null;
    if (!connected(entry.iframe)) { delete frames[id]; return null; }
    return entry;
  }

  function nextId() {
    var id;
    do { id = "platzeo-" + (++counter); } while (live(id));
    return id;
  }

  /** An id for a new frame: the wanted one unless another widget has it. */
  function claimId(wanted) {
    var id = cleanId(wanted);
    if (id && live(id)) {
      warn('the id "' + id + '" is already used by another widget on this page. This one gets an id of its own; ' +
        "give every widget a different id (data-id, or id= in a frame's address).");
      id = "";
    }
    return id || nextId();
  }

  function removeNode(node) {
    if (node && node.parentNode) node.parentNode.removeChild(node);
  }

  function styleFrame(iframe, minHeight) {
    iframe.style.border = "0";
    iframe.style.width = "100%";
    iframe.style.display = "block";
    if (minHeight > 0) iframe.style.minHeight = minHeight + "px";
  }

  function setScrollOffset(el, value) {
    var px = parseFloat(value);
    if (px >= 0) el.style.scrollMarginTop = px + "px";
  }

  // ── Mount a container ─────────────────────────────────────────────────
  function mountWidget(el, rawSlug, opts, replace) {
    if (!el || el.nodeType !== 1) return null;
    var mounted = el.getAttribute("data-platzeo-mounted");
    if (mounted) {
      var current = live(mounted);
      // refresh() leaves a working widget alone. Platzeo.mount() replaces it,
      // and a container that was emptied by the page gets its widget back.
      if (current && current.iframe.parentNode === el && !replace) return mounted;
      unmountWidget(el);
    }

    var slug = cleanSlug(rawSlug);
    var url = slug ? tenantUrl(slug, "/embed") : null;
    if (!url) {
      if (el.__platzeoRefused !== String(rawSlug)) {
        el.__platzeoRefused = String(rawSlug);
        warn('"' + text(rawSlug).slice(0, 80) + '" is not the address of a restaurant (lower-case letters, digits ' +
          "and hyphens, as in <address>.platzeo.de). Nothing was mounted.");
      }
      return null;
    }
    el.__platzeoRefused = null;
    warnAboutCopy();

    var theme = oneOf("theme", attr(el, "theme", opts, "theme"), ["light", "dark", "auto"]);
    var primary = cleanPrimary(attr(el, "primary", opts, "primary"));
    var langOption = oneOf("lang", attr(el, "lang", opts, "lang"), ["de", "en"]);
    var compact = truthy(attr(el, "compact", opts, "compact"));
    var seamless = truthy(attr(el, "seamless", opts, "seamless"));
    var sections = cleanSections(attr(el, "sections", opts, "sections"));
    var minHeight = parseInt(attr(el, "min-height", opts, "minHeight"), 10);
    if (!(minHeight >= 0)) minHeight = 560;
    var id = claimId(attr(el, "id", opts, "id"));
    var lang = hostLang(langOption);

    if (seamless && theme !== "light" && theme !== "dark") {
      var dark = backdropIsDark(el);
      if (dark === null) {
        // Light text on a light picture cannot be read. With its own
        // background the widget can be read on every page.
        seamless = false;
        warnAboutBackdrop('data-theme="light" or data-theme="dark" on the container');
      } else {
        theme = dark ? "dark" : "light";
      }
    }

    var q = url.searchParams;
    q.set("id", id);
    if (theme) q.set("theme", theme);
    if (primary) q.set("primary", primary);
    if (langOption) q.set("lang", langOption);
    if (compact) q.set("compact", "1");
    if (seamless) q.set("seamless", "1");
    if (sections) q.set("sections", sections);

    el.setAttribute("data-platzeo-mounted", id);
    // No innerHTML: a page that enforces Trusted Types refuses it.
    while (el.firstChild) el.removeChild(el.firstChild);
    // The loading text is placed inside the container. Remembered on the
    // element, so unmount gives back a position it did not have before.
    if (!el.style.position && getComputedStyle(el).position === "static") {
      el.style.position = "relative";
      el.__platzeoPosition = true;
    }
    setScrollOffset(el, attr(el, "scroll-offset", opts, "scrollOffset"));

    var ph = document.createElement("div");
    ph.setAttribute("aria-live", "polite");
    ph.style.cssText = "position:absolute;top:0;left:0;right:0;padding:24px 16px;text-align:center;" +
      "font:14px system-ui,-apple-system,sans-serif;color:#6b7280;pointer-events:none;";
    ph.textContent = lang === "en" ? "Loading…" : "Lädt…";

    var iframe = document.createElement("iframe");
    iframe.src = url.href;
    iframe.title = lang === "en" ? "Reservation" : "Reservierung";
    iframe.setAttribute("allow", "payment");
    iframe.setAttribute("loading", "eager");
    styleFrame(iframe, minHeight);
    if (seamless) keepSeeThrough(iframe);

    var entry = {
      id: id, iframe: iframe, slug: slug, el: el, placeholder: ph, lang: lang, ownTitle: true,
      sized: false, stepSeen: false, alive: false, blocked: false, link: null, autoOffset: false,
      adaptive: false, ownScheme: false,
    };

    // "Lädt…" goes once the frame has loaded, whatever it shows. It used to
    // wait for the first resize message and stayed for good over an error
    // page that never sent one.
    iframe.addEventListener("load", function () {
      removeNode(entry.placeholder);
      entry.placeholder = null;
    });

    el.appendChild(ph);
    el.appendChild(iframe);
    frames[id] = entry;
    iframe.setAttribute("data-platzeo-id", id);
    if (isRefused(entry)) showLink(entry);
    return id;
  }

  /** Takes the widget out of a container, or lets go of a hand-written frame. */
  function unmountWidget(el) {
    if (!el || el.nodeType !== 1) return;
    var id = el.getAttribute("data-platzeo-mounted");
    if (!id) return;
    var entry = frames[id];
    el.removeAttribute("data-platzeo-mounted");
    if (el.__platzeoPosition) {
      el.style.position = "";
      el.__platzeoPosition = false;
    }
    if (!entry) return;
    delete frames[id];
    removeNode(entry.placeholder);
    removeNode(entry.link);
    if (entry.el) {
      removeNode(entry.iframe);
    } else {
      entry.iframe.removeAttribute("data-platzeo-id");
      if (entry.blocked) entry.iframe.style.display = "block";
      if (entry.ownScheme) entry.iframe.style.colorScheme = "";
    }
  }

  // ── Adopt hand-written <iframe data-platzeo-embed> ────────────────────
  function adoptIframe(iframe) {
    var mounted = iframe.getAttribute("data-platzeo-mounted");
    if (mounted && live(mounted)) return;
    var url = parseUrl(iframe.getAttribute("src") || "", pageHref);
    if (!url || !/\/embed\/?$/.test(url.pathname)) return;
    // The frame is told apart by its window, not by the id in its address:
    // the address stays as written, so the frame is not loaded a second time.
    var id = claimId(url.searchParams.get("id") || iframe.getAttribute("data-id"));
    var pathSlug = /^\/([^/]+)\/embed\/?$/.exec(url.pathname);
    var slug = pathSlug ? decodeURIComponent(pathSlug[1]) : url.hostname.split(".")[0];
    iframe.setAttribute("data-platzeo-mounted", id);
    styleFrame(iframe, parseInt(iframe.getAttribute("data-min-height"), 10) || 0);
    setScrollOffset(iframe, iframe.getAttribute("data-scroll-offset"));
    var seamless = flagOf(url, "seamless");
    var theme = text(url.searchParams.get("theme")).toLowerCase();
    var ownScheme = seamless && !iframe.style.colorScheme;
    if (ownScheme) keepSeeThrough(iframe);
    frames[id] = {
      id: id, iframe: iframe, slug: slug, el: null, placeholder: null,
      lang: hostLang(text(url.searchParams.get("lang")).toLowerCase()), ownTitle: !iframe.getAttribute("title"),
      sized: false, stepSeen: false, alive: false, blocked: false, link: null, autoOffset: false,
      // Seamless without a fixed theme: the frame cannot see the page, so it
      // is told what is behind it once it is ready (see tellBackdrop).
      adaptive: seamless && theme !== "light" && theme !== "dark", ownScheme: ownScheme,
    };
    iframe.setAttribute("data-platzeo-id", id);
    if (isRefused(frames[id])) showLink(frames[id]);
  }

  // A copy of this file on the website itself looks for the booking page on
  // that website. Say so once; the frame would show the site's own 404 page.
  var copyWarned = false;
  function warnAboutCopy() {
    if (copyWarned || isKnownRoot || pathForm || rootHost === "localhost") return;
    if (scriptUrl.origin !== window.location.origin) return;
    copyWarned = true;
    warn("widget.js was loaded from this website (" + scriptUrl.origin + "). Load it from " +
      "https://platzeo.de/widget.js: the booking page is looked up next to the script's address.");
  }

  // ── The frame cannot load: a link instead ─────────────────────────────
  function showLink(entry) {
    var page = bookingPageOf(entry.iframe);
    if (!page || entry.blocked || !entry.iframe.parentNode) return;
    entry.blocked = true;
    removeNode(entry.placeholder);
    entry.placeholder = null;
    var link = document.createElement("a");
    link.href = page.href;
    link.target = "_blank";
    link.rel = "noopener";
    link.setAttribute("data-platzeo-fallback", entry.id);
    link.textContent = entry.lang === "en" ? "Book a table online" : "Tisch online reservieren";
    entry.iframe.style.display = "none";
    entry.iframe.parentNode.insertBefore(link, entry.iframe);
    entry.link = link;
  }

  // The host page's Content-Security-Policy refuses the frame. The browser
  // then shows nothing at all, so the guest gets the way to the booking page.
  var refused = [];   // what the policy has blocked as a frame so far

  function isRefused(entry) {
    var src = parseUrl(entry.iframe.getAttribute("src") || "", pageHref);
    if (!src) return false;
    for (var i = 0; i < refused.length; i++) {
      if (refused[i] === src.origin || refused[i] === src.href || refused[i].indexOf(src.origin + "/") === 0) return true;
    }
    return false;
  }

  function frameRefused(directive, blocked, disposition) {
    if (disposition && disposition !== "enforce") return;
    directive = String(directive || "").split(" ")[0];
    if (directive !== "frame-src" && directive !== "child-src" && directive !== "default-src") return;
    blocked = String(blocked || "");
    if (!blocked) return;
    if (refused.indexOf(blocked) === -1) refused.push(blocked);
    for (var id in frames) {
      if (!frames[id].blocked && !frames[id].alive && isRefused(frames[id])) showLink(frames[id]);
    }
  }

  document.addEventListener("securitypolicyviolation", function (ev) {
    frameRefused(ev.effectiveDirective || ev.violatedDirective, ev.blockedURI, ev.disposition);
  });
  // A hand-written frame may have been refused before this script ran. Where
  // the browser keeps such reports, read them as well.
  try {
    if (window.ReportingObserver) {
      new window.ReportingObserver(function (reports) {
        for (var i = 0; i < reports.length; i++) {
          var body = reports[i].body;
          if (body) frameRefused(body.effectiveDirective, body.blockedURL, body.disposition);
        }
      }, { types: ["csp-violation"], buffered: true }).observe();
    }
  } catch (e) { /* not supported */ }

  // ── Messages from the embed ───────────────────────────────────────────
  var STATUSES = ["confirmed", "pending", "unverified"];

  function emit(name, entry, step, partySize, status) {
    var detail = { id: entry.id, slug: entry.slug, step: step };
    if (partySize > 0) detail.partySize = Number(partySize);
    if (status) detail.status = status;
    var ev;
    try { ev = new CustomEvent(name, { detail: detail }); }
    catch (e) { ev = document.createEvent("CustomEvent"); ev.initCustomEvent(name, true, false, detail); }
    document.dispatchEvent(ev);
  }

  // Which frame a message belongs to: the one whose window sent it. The id
  // in the message is only the fallback for a message without a source.
  function entryFor(ev, data) {
    if (ev.source) {
      for (var id in frames) {
        if (frames[id].iframe.contentWindow === ev.source) return frames[id];
      }
      return null;
    }
    return typeof data.id === "string" && frames[data.id] ? frames[data.id] : null;
  }

  function px(value) {
    var n = parseFloat(value);
    return n > 0 ? n : 0;
  }

  // Space the page asks for above the widget: scroll-margin-top on the
  // widget (data-scroll-offset sets it) plus scroll-padding-top on the page.
  function askedOffset(target) {
    try {
      return px(getComputedStyle(target).scrollMarginTop) + px(getComputedStyle(document.documentElement).scrollPaddingTop);
    } catch (e) { return 0; }
  }

  // Without such a wish: the height of a header that stays at the top of the
  // window while the page scrolls. The form's heading used to end up under it.
  function stuckHeader(entry) {
    try {
      var rect = entry.iframe.getBoundingClientRect();
      var node = document.elementFromPoint(rect.left + rect.width / 2, 1);
      for (; node && node.nodeType === 1 && node !== document.body && node !== document.documentElement; node = node.parentNode) {
        if (node.contains(entry.iframe)) break;
        var position = getComputedStyle(node).position;
        if (position !== "fixed" && position !== "sticky") continue;
        var bar = node.getBoundingClientRect();
        if (bar.top <= 1 && bar.bottom > 0 && bar.bottom < window.innerHeight / 2) return Math.ceil(bar.bottom);
      }
    } catch (e) { /* ignore */ }
    return 0;
  }

  /** After a step change: bring the top of the form back into view. */
  function scrollToTop(entry) {
    try {
      var target = entry.el || entry.iframe;
      if (entry.autoOffset) { target.style.scrollMarginTop = ""; entry.autoOffset = false; }
      var offset = askedOffset(target);
      if (!offset) {
        offset = stuckHeader(entry);
        if (offset) { target.style.scrollMarginTop = offset + "px"; entry.autoOffset = true; }
      }
      if (entry.iframe.getBoundingClientRect().top >= offset - 1) return;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { /* ignore */ }
  }

  // A hand-written seamless frame without theme=light|dark guesses: light and
  // see-through, or its own background for a restaurant with a dark theme.
  // It loads itself again with the right theme when the guess does not fit
  // the page; its src attribute stays as written.
  function tellBackdrop(entry, ev) {
    var dark = backdropIsDark(entry.iframe);
    if (dark === null) warnAboutBackdrop("theme=light or theme=dark in the frame's address");
    try {
      ev.source.postMessage(
        { type: "platzeo:backdrop", id: entry.id, backdrop: dark === null ? "unknown" : dark ? "dark" : "light" },
        ev.origin
      );
    } catch (e) { /* the frame is gone */ }
  }

  window.addEventListener("message", function (ev) {
    if (!isAllowedOrigin(ev.origin) && !isFramesOwnOrigin(ev)) return;
    var d = ev.data;
    if (!d || typeof d !== "object" || typeof d.type !== "string") return;
    var entry = entryFor(ev, d);
    if (!entry) return;
    entry.alive = true;

    if (d.type === "platzeo:resize") {
      var h = parseInt(d.height, 10);
      if (h > 0) {
        entry.iframe.style.height = h + "px";
        // The minimum height only holds the place until the frame knows its
        // own height. Kept, it left an empty band under every short state.
        if (!entry.sized) { entry.sized = true; entry.iframe.style.minHeight = ""; }
      }
      removeNode(entry.placeholder);
      entry.placeholder = null;
    } else if (d.type === "platzeo:ready") {
      // The frame knows the restaurant's language and name, the loader did not.
      if (d.lang === "de" || d.lang === "en") entry.lang = d.lang;
      // Under the restaurant's own name the address does not say it.
      if (typeof d.slug === "string" && cleanSlug(d.slug)) entry.slug = cleanSlug(d.slug);
      if (entry.ownTitle && typeof d.title === "string" && d.title) entry.iframe.title = d.title.slice(0, 200);
      if (entry.adaptive) tellBackdrop(entry, ev);
    } else if (d.type === "platzeo:step-changed") {
      emit("platzeo:step-changed", entry, d.step, d.partySize);
      // Not for the step the form starts with: the guest may be reading
      // another part of the page while the widget loads.
      if (entry.stepSeen) scrollToTop(entry);
      entry.stepSeen = true;
    } else if (d.type === "platzeo:booking-confirmed") {
      // An embed from before the status existed sends none.
      emit("platzeo:booking-confirmed", entry, "done", d.partySize, STATUSES.indexOf(d.status) !== -1 ? d.status : "");
    }
  });

  // ── Discovery ─────────────────────────────────────────────────────────
  function discover() {
    // Hand-written frames first: they bring their own id (the snippet of the
    // admin uses "platzeo-1"), and the ids made up for containers must not
    // take one of those. With the other order a page that used both snippets
    // had two frames called "platzeo-1" and the second one never resized.
    var iframes = document.querySelectorAll("iframe[data-platzeo-embed]");
    for (var j = 0; j < iframes.length; j++) adoptIframe(iframes[j]);
    var nodes = document.querySelectorAll("[data-platzeo-booking]");
    for (var i = 0; i < nodes.length; i++) mountWidget(nodes[i], nodes[i].getAttribute("data-platzeo-booking"), null, false);
  }

  function resolve(el) {
    return typeof el === "string" ? document.querySelector(el) : el;
  }

  var api = {
    mount: function (el, slug, opts) {
      return mountWidget(resolve(el), slug, opts || {}, true);
    },
    unmount: function (el) {
      unmountWidget(resolve(el));
    },
    refresh: discover,
  };
  window.Platzeo = window.Platzeo || api;

  function whenParsed(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  // Code that wants window.Platzeo before this async script has run puts a
  // function into window.platzeoReady. Those run now, later ones at once;
  // never before the page is parsed, so the elements they name exist.
  function runReady(fn) {
    if (typeof fn !== "function") return;
    whenParsed(function () {
      try { fn(window.Platzeo); }
      catch (e) { setTimeout(function () { throw e; }, 0); }
    });
  }
  var waiting = window.platzeoReady;
  window.platzeoReady = {
    push: function () {
      for (var i = 0; i < arguments.length; i++) runReady(arguments[i]);
      return 0;
    },
  };

  whenParsed(discover);

  if (waiting && typeof waiting.length === "number") {
    for (var k = 0; k < waiting.length; k++) runReady(waiting[k]);
  }
})();
