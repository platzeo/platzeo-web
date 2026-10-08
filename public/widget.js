/*!
 * platzeo.de booking widget – iframe loader
 *
 * Usage:
 *   <div data-platzeo-booking="your-slug"></div>
 *   <script async src="https://platzeo.de/widget.js"></script>
 *
 * The loader replaces the container with an <iframe> of the hosted booking
 * page (https://<slug>.platzeo.de/embed) and keeps its height in sync, so the
 * widget always looks and behaves exactly like the booking page.
 *
 * Optional attributes on the container:
 *   data-theme="light|dark|auto"   override the theme
 *   data-primary="#14422b"         override the primary colour (hex)
 *   data-lang="de|en"              language of the form
 *   data-compact="1"               hide the hero (logo, welcome text)
 *   data-seamless="1"              transparent background, no outer card
 *   data-id="my-form"              instance id (used in events), default platzeo-<n>
 *   data-min-height="560"          minimum iframe height in px
 *
 * Already embedding the iframe yourself? Add data-platzeo-embed and the loader
 * will auto-resize it:
 *   <iframe data-platzeo-embed src="https://your-slug.platzeo.de/embed?id=main"></iframe>
 *
 * JavaScript API (for SPAs that inject containers after load):
 *   window.Platzeo.mount(elOrSelector, slug, { theme, primary, lang, compact, seamless, id, minHeight })
 *   window.Platzeo.refresh()
 *
 * Events (CustomEvent on document, e.detail = { id, slug, step }):
 *   "platzeo:step-changed", "platzeo:booking-confirmed"
 */
(function () {
  "use strict";
  if (window.__platzeoWidgetLoaded) return;
  window.__platzeoWidgetLoaded = true;

  var KNOWN_ROOTS = ["platzeo.de", "platzeo.rbm.systems"];

  // Resolve the origin we were loaded from (→ embed host + trusted message origins).
  var currentScript = document.currentScript || (function () {
    var s = document.getElementsByTagName("script");
    for (var i = s.length - 1; i >= 0; i--) if (/\/widget\.js(\?|$)/.test(s[i].src)) return s[i];
    return null;
  })();
  var scriptUrl = document.createElement("a");
  scriptUrl.href = currentScript && currentScript.src ? currentScript.src : window.location.href;
  var scriptProto = scriptUrl.protocol || "https:";
  var scriptPort = scriptUrl.port || "";
  var scriptHost = (scriptUrl.hostname || window.location.hostname).toLowerCase();
  var isLocal = scriptHost === "localhost" || scriptHost === "127.0.0.1";
  var rootHost = (function () {
    for (var i = 0; i < KNOWN_ROOTS.length; i++) {
      if (scriptHost === KNOWN_ROOTS[i] || endsWith(scriptHost, "." + KNOWN_ROOTS[i])) return KNOWN_ROOTS[i];
    }
    return scriptHost.replace(/^www\./, "");
  })();

  function endsWith(str, suffix) {
    return str.length >= suffix.length && str.indexOf(suffix, str.length - suffix.length) !== -1;
  }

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

  function embedUrl(slug, o) {
    var base = isLocal
      ? scriptProto + "//" + scriptUrl.host + "/" + encodeURIComponent(slug) + "/embed"
      : scriptProto + "//" + slug + "." + rootHost + "/embed";
    var q = ["id=" + encodeURIComponent(o.id)];
    if (o.theme) q.push("theme=" + encodeURIComponent(o.theme));
    if (o.primary) q.push("primary=" + encodeURIComponent(String(o.primary).replace(/^#/, "")));
    if (o.lang) q.push("lang=" + encodeURIComponent(o.lang));
    if (truthy(o.compact)) q.push("compact=1");
    if (truthy(o.seamless)) q.push("seamless=1");
    return base + "?" + q.join("&");
  }

  function truthy(v) {
    return v === true || v === 1 || v === "1" || v === "" || v === "true" || v === "yes";
  }

  var frames = {};   // id → { iframe, slug, placeholder }
  var counter = 0;

  function nextId() {
    var id;
    do { id = "platzeo-" + (++counter); } while (frames[id]);
    return id;
  }

  function register(id, iframe, slug, placeholder) {
    frames[id] = { iframe: iframe, slug: slug, placeholder: placeholder || null };
    iframe.setAttribute("data-platzeo-id", id);
  }

  function styleFrame(iframe, minHeight) {
    iframe.style.border = "0";
    iframe.style.width = "100%";
    iframe.style.display = "block";
    if (minHeight > 0) iframe.style.minHeight = minHeight + "px";
  }

  // ── Mount a container ─────────────────────────────────────────────────
  function attr(el, name, opts, key) {
    if (opts && opts[key] != null) return opts[key];
    var v = el.getAttribute("data-" + name);
    return v == null ? undefined : v;
  }

  function mountWidget(el, slug, opts) {
    if (!el || !slug || el.getAttribute("data-platzeo-mounted")) return;
    var o = {
      id: attr(el, "id", opts, "id") || nextId(),
      theme: attr(el, "theme", opts, "theme"),
      primary: attr(el, "primary", opts, "primary"),
      lang: attr(el, "lang", opts, "lang"),
      compact: attr(el, "compact", opts, "compact"),
      seamless: attr(el, "seamless", opts, "seamless"),
      minHeight: parseInt(attr(el, "min-height", opts, "minHeight"), 10),
    };
    if (!(o.minHeight >= 0)) o.minHeight = 560;
    var lang = String(o.lang || "de").toLowerCase() === "en" ? "en" : "de";

    el.setAttribute("data-platzeo-mounted", o.id);
    el.innerHTML = "";
    if (!el.style.position && getComputedStyle(el).position === "static") el.style.position = "relative";

    var ph = document.createElement("div");
    ph.setAttribute("aria-live", "polite");
    ph.style.cssText = "position:absolute;top:0;left:0;right:0;padding:24px 16px;text-align:center;" +
      "font:14px system-ui,-apple-system,sans-serif;color:#6b7280;pointer-events:none;";
    ph.textContent = lang === "en" ? "Loading…" : "Lädt…";

    var iframe = document.createElement("iframe");
    iframe.src = embedUrl(slug, o);
    iframe.title = lang === "en" ? "Reservation" : "Reservierung";
    iframe.setAttribute("allow", "payment");
    iframe.setAttribute("loading", "eager");
    styleFrame(iframe, o.minHeight);

    // "Lädt…" goes once the frame has loaded, whatever it shows. It used to
    // wait for the first resize message and stayed for good over an error
    // page (unknown restaurant) that never sends one.
    iframe.addEventListener("load", function () {
      if (ph.parentNode) ph.parentNode.removeChild(ph);
      if (frames[o.id]) frames[o.id].placeholder = null;
    });

    el.appendChild(ph);
    el.appendChild(iframe);
    register(o.id, iframe, slug, ph);
  }

  // ── Adopt hand-written <iframe data-platzeo-embed> ────────────────────
  function adoptIframe(iframe) {
    if (iframe.getAttribute("data-platzeo-mounted")) return;
    var a = document.createElement("a");
    a.href = iframe.getAttribute("src") || "";
    if (!/\/embed\/?$/.test(a.pathname)) return;
    var id = null, params = a.search ? a.search.slice(1).split("&") : [];
    for (var i = 0; i < params.length; i++) {
      if (params[i].indexOf("id=") === 0) id = decodeURIComponent(params[i].slice(3));
    }
    if (!id) {
      id = iframe.getAttribute("data-id") || nextId();
      params.push("id=" + encodeURIComponent(id));
      iframe.src = a.protocol + "//" + a.host + a.pathname + "?" + params.join("&") + a.hash;
    }
    var pathSlug = /^\/([^/]+)\/embed\/?$/.exec(a.pathname);
    var slug = pathSlug ? decodeURIComponent(pathSlug[1]) : a.hostname.split(".")[0];
    iframe.setAttribute("data-platzeo-mounted", id);
    styleFrame(iframe, parseInt(iframe.getAttribute("data-min-height"), 10) || 0);
    register(id, iframe, slug);
  }

  // ── Messages from the embed ───────────────────────────────────────────
  function emit(name, entry, id, step) {
    var detail = { id: id, slug: entry.slug, step: step };
    var ev;
    try { ev = new CustomEvent(name, { detail: detail }); }
    catch (e) { ev = document.createEvent("CustomEvent"); ev.initCustomEvent(name, true, false, detail); }
    document.dispatchEvent(ev);
  }

  window.addEventListener("message", function (ev) {
    if (!isAllowedOrigin(ev.origin)) return;
    var d = ev.data;
    if (!d || typeof d !== "object" || typeof d.type !== "string") return;
    var entry = frames[d.id];
    if (!entry || (ev.source && ev.source !== entry.iframe.contentWindow)) return;

    if (d.type === "platzeo:resize") {
      var h = parseInt(d.height, 10);
      if (h > 0) entry.iframe.style.height = h + "px";
      if (entry.placeholder && entry.placeholder.parentNode) {
        entry.placeholder.parentNode.removeChild(entry.placeholder);
        entry.placeholder = null;
      }
    } else if (d.type === "platzeo:step-changed") {
      emit("platzeo:step-changed", entry, d.id, d.step);
      try {
        if (entry.iframe.getBoundingClientRect().top < 0) entry.iframe.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (e) { /* ignore */ }
    } else if (d.type === "platzeo:booking-confirmed") {
      emit("platzeo:booking-confirmed", entry, d.id, "done");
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
    for (var i = 0; i < nodes.length; i++) mountWidget(nodes[i], nodes[i].getAttribute("data-platzeo-booking"));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", discover);
  else discover();

  window.Platzeo = window.Platzeo || {
    mount: function (el, slug, opts) {
      if (typeof el === "string") el = document.querySelector(el);
      if (el && slug) mountWidget(el, slug, opts || {});
    },
    refresh: discover,
  };
})();
