/*!
 * platzeo.de booking widget
 *
 * Usage:
 *   <div data-platzeo-booking="your-slug"></div>
 *   <script async src="https://platzeo.de/widget.js"></script>
 *
 * Renders a self-contained booking form inside a Shadow DOM (no iframe).
 * Style isolation is provided by the shadow root; the host page's CSS
 * cannot leak in and vice versa.
 *
 * The widget honours the restaurant's booking-page settings from the admin
 * ("Buchungsseite"): theme (light/dark/auto), primary colour, corner radius,
 * font, button style, hero style/image/logo, guest-count style, time-slot
 * style, occasion, custom fields, terms + newsletter checkboxes, texts and
 * language — the same settings the hosted booking page uses.
 */
(function () {
  "use strict";
  if (window.__platzeoWidgetLoaded) return;
  window.__platzeoWidgetLoaded = true;

  // Resolve API origin from the <script> tag that loaded us.
  var currentScript = document.currentScript ||
    (function () {
      var scripts = document.getElementsByTagName("script");
      for (var i = scripts.length - 1; i >= 0; i--) {
        if (/\/widget\.js(\?|$)/.test(scripts[i].src)) return scripts[i];
      }
      return null;
    })();
  var origin = currentScript ? new URL(currentScript.src).origin : window.location.origin;

  function api(path) {
    return origin + path;
  }

  // Keep in sync with lib/booking-styling.ts FONT_HREFS.
  var FONT_HREFS = {
    "Inter": "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap",
    "DM Sans": "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap",
    "Playfair Display": "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;500;600;700&display=swap",
    "Lora": "https://fonts.googleapis.com/css2?family=Lora:wght@400;500;600;700&display=swap",
    "Space Grotesk": "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap",
  };

  var DEFAULT_OCCASIONS = ["Geburtstag", "Jubiläum", "Geschäftsessen", "Date", "Sonstiges"];

  var STRINGS = {
    de: {
      locale: "de-DE",
      loading: "Buchungsformular wird geladen…",
      notFound: "Restaurant nicht gefunden",
      loadError: "Fehler beim Laden",
      inactive: "Online-Buchungen sind derzeit deaktiviert.",
      bookingTitle: "Tisch reservieren",
      welcome: "Reservieren Sie Ihren Tisch in wenigen Schritten.",
      date: "Datum",
      persons: "Personen",
      person: "Person",
      time: "Uhrzeit",
      pickDateAndSize: "Wählen Sie ein Datum und die Personenanzahl.",
      loadingTimes: "Zeiten werden geladen…",
      noTimes: "Keine freien Zeiten an diesem Tag.",
      timesError: "Fehler beim Laden der Zeiten.",
      pleaseSelect: "Bitte wählen",
      firstName: "Vorname",
      lastName: "Nachname",
      email: "E-Mail",
      phoneOptional: "Telefon (optional)",
      occasionOptional: "Anlass (optional)",
      notesOptional: "Besondere Wünsche (optional)",
      notesPlaceholder: "Allergien, besondere Wünsche…",
      acceptTermsPrefix: "Ich akzeptiere die ",
      acceptTermsLink: "AGB",
      newsletterDefault: "Ich möchte den Newsletter erhalten",
      requiredAccept: "Bitte stimmen Sie den AGB zu.",
      requiredField: "Bitte füllen Sie das Feld „{label}“ aus.",
      pickTime: "Bitte wählen Sie eine Uhrzeit.",
      submit: "Reservierung anfragen",
      sending: "Wird gesendet…",
      failed: "Reservierung fehlgeschlagen.",
      network: "Netzwerkfehler. Bitte versuchen Sie es erneut.",
      confirmedTitle: "Reservierung bestätigt!",
      pendingTitle: "Anfrage gesendet!",
      verifyTitle: "E-Mail bestätigen",
      thanks: "Vielen Dank, {name}!",
      confirmedMsg: "Eine Bestätigung wurde an {email} gesendet.",
      pendingMsg: "Ihre Anfrage wurde gesendet. Wir melden uns in Kürze.",
      verifyMsg: "Wir haben Ihnen eine E-Mail an {email} gesendet. Bitte bestätigen Sie Ihre Reservierung innerhalb von 30 Minuten.",
      uhr: "Uhr",
      guest: "Gast",
      guests: "Gäste",
      addToCalendar: "Zum Kalender hinzufügen",
      tableAt: "Tisch bei ",
      reservationFor: "Reservierung für ",
      again: "Weitere Reservierung vornehmen",
      poweredBy: "Powered by",
    },
    en: {
      locale: "en-GB",
      loading: "Loading booking form…",
      notFound: "Restaurant not found",
      loadError: "Failed to load",
      inactive: "Online bookings are currently disabled.",
      bookingTitle: "Reserve a table",
      welcome: "Reserve your table in a few steps.",
      date: "Date",
      persons: "guests",
      person: "guest",
      time: "Time",
      pickDateAndSize: "Pick a date and the number of guests.",
      loadingTimes: "Loading times…",
      noTimes: "No free times on this day.",
      timesError: "Failed to load times.",
      pleaseSelect: "Please select",
      firstName: "First name",
      lastName: "Last name",
      email: "Email",
      phoneOptional: "Phone (optional)",
      occasionOptional: "Occasion (optional)",
      notesOptional: "Special requests (optional)",
      notesPlaceholder: "Allergies, special requests…",
      acceptTermsPrefix: "I accept the ",
      acceptTermsLink: "terms",
      newsletterDefault: "I would like to receive the newsletter",
      requiredAccept: "Please accept the terms.",
      requiredField: "Please fill in “{label}”.",
      pickTime: "Please pick a time.",
      submit: "Request reservation",
      sending: "Sending…",
      failed: "Reservation failed.",
      network: "Network error. Please try again.",
      confirmedTitle: "Reservation confirmed!",
      pendingTitle: "Request sent!",
      verifyTitle: "Confirm your email",
      thanks: "Thank you, {name}!",
      confirmedMsg: "A confirmation has been sent to {email}.",
      pendingMsg: "Your request has been sent. We'll get back to you shortly.",
      verifyMsg: "We sent an email to {email}. Please confirm your reservation within 30 minutes.",
      uhr: "",
      guest: "guest",
      guests: "guests",
      addToCalendar: "Add to calendar",
      tableAt: "Table at ",
      reservationFor: "Reservation for ",
      again: "Make another reservation",
      poweredBy: "Powered by",
    },
  };

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fill(tpl, vars) {
    return String(tpl).replace(/\{(\w+)\}/g, function (_, k) {
      return vars[k] != null ? vars[k] : "";
    });
  }

  function luminance(hex) {
    var h = hex.replace("#", "");
    var r = parseInt(h.substring(0, 2), 16) / 255;
    var g = parseInt(h.substring(2, 4), 16) / 255;
    var b = parseInt(h.substring(4, 6), 16) / 255;
    var c = [r, g, b].map(function (v) {
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  function ensureFont(fontFamily) {
    var href = FONT_HREFS[fontFamily];
    if (!href) return;
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) {
      if (links[i].href === href) return;
    }
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

  // ── Stylesheet ─────────────────────────────────────────────────────────
  // opts: { primary, radius, isDark, fontFamily, buttonStyle, heroImage }
  function styles(o) {
    var primary = o.primary;
    var radius = o.radius;
    var isDark = o.isDark;
    var onPrimary = luminance(primary) > 0.4 ? "#1a1a1a" : "#ffffff";
    var bg = isDark ? "#121517" : "#ffffff";
    var surface = isDark ? "#191c1e" : "#ffffff";
    var surfaceLow = isDark ? "#191c1e" : "#f5f7f8";
    var surfaceHigh = isDark ? "#282e32" : "#e7eaeb";
    var border = isDark ? "#282e32" : "rgba(0,0,0,0.08)";
    var text = isDark ? "#e0e3e5" : "#1a1a1a";
    var muted = isDark ? "#bec3c8" : "rgba(0,0,0,0.6)";
    var inputBg = isDark ? "#121517" : "#ffffff";
    var cardRadius = Math.round(radius * 1.5);
    var font = o.fontFamily
      ? JSON.stringify(o.fontFamily) + ",system-ui,-apple-system,sans-serif"
      : "Inter,system-ui,-apple-system,sans-serif";

    // Hero text: white on a photo, otherwise derived from the primary colour.
    var heroText = o.heroImage ? "#ffffff" : onPrimary;
    var heroMuted = o.heroImage
      ? "rgba(255,255,255,0.78)"
      : (onPrimary === "#ffffff" ? "rgba(255,255,255,0.78)" : "rgba(26,26,26,0.7)");
    var heroGlass = o.heroImage
      ? "rgba(255,255,255,0.15)"
      : (onPrimary === "#ffffff" ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.08)");

    // Primary "fill" used by the CTA and by selected choices — mirrors the
    // .gradient-primary overrides of the hosted booking page.
    var fillCss;
    if (o.buttonStyle === "outlined") {
      fillCss = "background:transparent;color:" + primary + ";border:1px solid " + primary + ";";
    } else if (o.buttonStyle === "soft") {
      fillCss = "background:" + primary + "26;color:" + primary + ";border:1px solid transparent;";
    } else {
      fillCss = "background:" + primary + ";color:" + onPrimary + ";border:1px solid " + primary + ";";
    }

    return (
      ":host{all:initial;display:block;font-family:" + font + ";color:" + text + ";}" +
      "*{box-sizing:border-box;margin:0;padding:0;}" +
      ".card{font-family:" + font + ";background:" + bg + ";border:1px solid " + border + ";border-radius:" + cardRadius + "px;overflow:hidden;max-width:520px;margin:0 auto;}" +
      ".hero{position:relative;padding:24px 20px;text-align:center;background:linear-gradient(135deg," + primary + "," + primary + "cc);color:" + heroText + ";overflow:hidden;}" +
      ".hero.compact{padding:14px 20px;}" +
      ".hero.fullwidth{padding:40px 20px;}" +
      ".hero.photo{background-size:cover;background-position:center;}" +
      ".hero.photo::before{content:'';position:absolute;inset:0;background:rgba(0,0,0,0.5);}" +
      ".hero.pattern::before{content:'';position:absolute;inset:0;opacity:0.1;background-image:radial-gradient(circle at 20% 50%,#fff 1px,transparent 1px),radial-gradient(circle at 80% 20%,#fff 1px,transparent 1px);background-size:60px 60px;}" +
      ".hero>*{position:relative;}" +
      ".hero-title{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:4px;}" +
      ".hero h2{font-size:20px;font-weight:700;margin:0;line-height:1.2;color:inherit;}" +
      ".hero p{font-size:13px;color:" + heroMuted + ";margin:0;}" +
      ".logo{width:36px;height:36px;border-radius:" + Math.max(radius, 0) + "px;overflow:hidden;background:" + heroGlass + ";flex-shrink:0;}" +
      ".logo img{width:100%;height:100%;object-fit:cover;display:block;}" +
      ".side{display:grid;grid-template-columns:1fr 1fr;}" +
      ".side .hero{text-align:left;display:flex;align-items:center;}" +
      ".side .hero .hero-title{justify-content:flex-start;}" +
      ".side .side-img{background-size:cover;background-position:center;min-height:160px;}" +
      "@media (max-width:480px){.side{grid-template-columns:1fr;}.side .side-img{min-height:120px;}}" +
      ".heading{font-size:16px;font-weight:600;padding:18px 20px 0;}" +
      ".body{padding:20px;display:flex;flex-direction:column;gap:14px;}" +
      ".row{display:grid;grid-template-columns:1fr 1fr;gap:10px;}" +
      "label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:" + muted + ";margin-bottom:6px;}" +
      "input,select,textarea{width:100%;padding:10px 12px;border:1px solid " + border + ";border-radius:" + radius + "px;font:inherit;font-size:14px;background:" + inputBg + ";color:" + text + ";outline:none;transition:border-color .15s;}" +
      "input:focus,select:focus,textarea:focus{border-color:" + primary + ";}" +
      "input[type=date]{min-height:42px;}" +
      "textarea{resize:vertical;min-height:70px;}" +
      ".err{font-size:12px;color:#c0392b;margin-top:4px;}" +
      // Party size — buttons / stepper
      ".pbtns{display:flex;flex-wrap:wrap;gap:8px;}" +
      ".pbtn{width:40px;height:40px;border:1px solid transparent;border-radius:" + radius + "px;background:" + surfaceHigh + ";color:" + text + ";font:inherit;font-size:14px;font-weight:500;cursor:pointer;transition:all .15s;}" +
      ".pbtn:hover{border-color:" + primary + ";}" +
      ".stepper{display:inline-flex;align-items:center;gap:12px;background:" + surfaceHigh + ";border-radius:" + radius + "px;padding:6px 10px;}" +
      ".stepper button{width:28px;height:28px;border:0;border-radius:" + radius + "px;background:transparent;color:" + primary + ";font:inherit;font-size:18px;line-height:1;cursor:pointer;}" +
      ".stepper button:hover:not(:disabled){background:" + surfaceLow + ";}" +
      ".stepper button:disabled{opacity:0.3;cursor:not-allowed;}" +
      ".stepper .n{min-width:32px;text-align:center;font-size:14px;font-weight:600;}" +
      // Time slots — buttons / list
      ".slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:8px;}" +
      ".slots.list{grid-template-columns:1fr;}" +
      ".slot{padding:10px 8px;border:1px solid " + border + ";border-radius:" + radius + "px;background:" + surface + ";color:" + text + ";font:inherit;font-size:13px;cursor:pointer;text-align:center;transition:all .15s;}" +
      ".slots.list .slot{text-align:left;padding:12px 16px;height:44px;}" +
      ".slot:hover:not(:disabled){border-color:" + primary + ";}" +
      ".slot:disabled{opacity:0.35;cursor:not-allowed;}" +
      ".slot.selected,.pbtn.selected{" + fillCss + "}" +
      ".btn{width:100%;padding:12px 16px;border-radius:" + radius + "px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;transition:opacity .15s;" + fillCss + "}" +
      ".btn:hover:not(:disabled){opacity:0.88;}" +
      ".btn:disabled{opacity:0.5;cursor:not-allowed;}" +
      ".check{display:flex;align-items:flex-start;gap:8px;font-size:13px;font-weight:400;text-transform:none;letter-spacing:0;margin:0;color:" + text + ";cursor:pointer;}" +
      ".check input{width:auto;margin-top:2px;accent-color:" + primary + ";}" +
      ".check a{color:" + primary + ";}" +
      ".muted{font-size:12px;color:" + muted + ";}" +
      ".error{font-size:13px;color:#c0392b;padding:10px 12px;border-radius:" + radius + "px;background:rgba(192,57,43,0.08);border:1px solid rgba(192,57,43,0.2);}" +
      ".success{padding:28px 22px 24px;text-align:center;}" +
      ".success h3{font-size:18px;font-weight:700;margin:14px 0 6px;}" +
      ".success .msg{font-size:13px;color:" + muted + ";line-height:1.5;max-width:380px;margin:0 auto 18px;}" +
      ".mark{width:56px;height:56px;display:block;margin:0 auto;}" +
      ".mark circle{stroke:" + primary + ";stroke-width:2.5;fill:none;stroke-dasharray:152;stroke-dashoffset:152;animation:pz-draw .5s ease-out forwards;}" +
      ".mark path{stroke:" + primary + ";stroke-width:3;fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:60;stroke-dashoffset:60;animation:pz-draw .35s .4s ease-out forwards;}" +
      "@keyframes pz-draw{to{stroke-dashoffset:0;}}" +
      ".details{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:" + border + ";border:1px solid " + border + ";border-radius:" + radius + "px;overflow:hidden;margin-bottom:16px;}" +
      ".detail{background:" + surface + ";padding:12px 6px;}" +
      ".detail .k{display:block;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:" + muted + ";margin-bottom:3px;}" +
      ".detail .v{font-size:14px;font-weight:600;}" +
      ".actions{display:flex;flex-direction:column;gap:8px;}" +
      ".btn-outline{display:block;width:100%;padding:11px 16px;border:1px solid " + border + ";border-radius:" + radius + "px;background:transparent;color:" + text + ";font:inherit;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none;text-align:center;transition:border-color .15s;}" +
      ".btn-outline:hover{border-color:" + primary + ";}" +
      ".linkbtn{background:none;border:0;color:" + muted + ";font:inherit;font-size:13px;cursor:pointer;text-decoration:underline;padding:4px;}" +
      ".linkbtn:hover{color:" + text + ";}" +
      ".foot-text{font-size:12px;color:" + muted + ";text-align:center;padding:0 20px 16px;}" +
      ".footer{padding:10px 20px;text-align:center;font-size:11px;color:" + muted + ";border-top:1px solid " + border + ";}" +
      ".footer a{color:" + muted + ";text-decoration:none;}" +
      ".footer a:hover{text-decoration:underline;}"
    );
  }

  function todayIso() {
    return addDaysIso(0);
  }
  function addDaysIso(days) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // ── Mount ──────────────────────────────────────────────────────────────
  function mountWidget(el, slug) {
    if (el.__platzeoMounted) return;
    el.__platzeoMounted = true;

    var shadow = el.attachShadow({ mode: "open" });
    shadow.innerHTML = '<div class="card"><div class="body"><p class="muted">' + STRINGS.de.loading + "</p></div></div>";
    var styleEl = document.createElement("style");
    styleEl.textContent = styles({ primary: "#14422b", radius: 8, isDark: false });
    shadow.insertBefore(styleEl, shadow.firstChild);

    fetch(api("/api/booking/" + encodeURIComponent(slug)))
      .then(function (r) {
        if (!r.ok) throw new Error(STRINGS.de.notFound);
        return r.json();
      })
      .then(function (restaurant) {
        setup(shadow, styleEl, slug, restaurant);
      })
      .catch(function (err) {
        shadow.innerHTML = '<div class="card"><div class="body"><div class="error">' + escapeHtml(err.message || STRINGS.de.loadError) + "</div></div></div>";
        shadow.insertBefore(styleEl, shadow.firstChild);
      });
  }

  // Build the settings context once, wire up theme "auto", then render.
  function setup(shadow, styleEl, slug, r) {
    var ctx = {
      t: STRINGS[r.bookingLanguage === "en" ? "en" : "de"],
      primary: /^#[0-9a-fA-F]{6}$/.test(r.primaryColor || "") ? r.primaryColor : "#14422b",
      // NB: use a nullish check — a corner radius of 0 ("eckig") is a valid
      // setting and must not fall back to the default.
      radius: Math.max(0, Math.min(24, Number(r.cornerRadius == null ? 8 : r.cornerRadius) || 0)),
      fontFamily: r.fontFamily || null,
      buttonStyle: r.buttonStyle || "filled",
      heroImage: r.heroImageUrl || null,
      themeMode: r.themeMode || "light",
      isDark: false,
    };
    if (ctx.fontFamily) ensureFont(ctx.fontFamily);

    function applyStyles() {
      styleEl.textContent = styles(ctx);
    }

    if (ctx.themeMode === "dark") {
      ctx.isDark = true;
    } else if (ctx.themeMode === "auto" && window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      ctx.isDark = mq.matches;
      var onChange = function (e) {
        ctx.isDark = e.matches;
        applyStyles();
      };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
    applyStyles();

    render(shadow, styleEl, slug, r, ctx);
  }

  function heroHtml(r, ctx) {
    var t = ctx.t;
    var title = r.pageTitle || r.name || t.bookingTitle;
    var welcome = r.welcomeText || r.description || "";
    var heroStyle = r.heroStyle === "fullwidth" || r.heroStyle === "compact" || r.heroStyle === "sidebyside"
      ? r.heroStyle
      : "gradient";
    var logo = r.logoUrl
      ? '<span class="logo"><img src="' + escapeHtml(r.logoUrl) + '" alt=""></span>'
      : "";
    var inner =
      '<div class="hero-title">' + logo + "<h2>" + escapeHtml(title) + "</h2></div>" +
      (welcome ? "<p>" + escapeHtml(welcome) + "</p>" : "") +
      (r.address ? '<p style="margin-top:4px;font-size:12px;">' + escapeHtml(r.address) + "</p>" : "");

    if (heroStyle === "sidebyside" && ctx.heroImage) {
      return (
        '<div class="side">' +
        '<div class="side-img" style="background-image:url(' + escapeHtml(JSON.stringify(ctx.heroImage)) + ')"></div>' +
        '<div class="hero"><div>' + inner + "</div></div>" +
        "</div>"
      );
    }
    var cls = "hero " + heroStyle;
    var style = "";
    if (ctx.heroImage) {
      cls += " photo";
      style = ' style="background-image:url(' + escapeHtml(JSON.stringify(ctx.heroImage)) + ')"';
    } else {
      cls += " pattern";
    }
    return '<div class="' + cls + '"' + style + ">" + inner + "</div>";
  }

  function footerHtml(r, ctx) {
    return (
      (r.footerText ? '<div class="foot-text">' + escapeHtml(r.footerText) + "</div>" : "") +
      '<div class="footer">' + ctx.t.poweredBy + ' <a href="https://platzeo.de" target="_blank" rel="noopener">platzeo.de</a></div>'
    );
  }

  // ── Form ───────────────────────────────────────────────────────────────
  function render(shadow, styleEl, slug, restaurant, ctx) {
    var t = ctx.t;

    if (restaurant.bookingPageActive === false) {
      shadow.innerHTML =
        '<div class="card">' + heroHtml(restaurant, ctx) +
        '<div class="body"><div class="error">' + escapeHtml(restaurant.deactivationMessage || t.inactive) + "</div></div>" +
        footerHtml(restaurant, ctx) + "</div>";
      shadow.insertBefore(styleEl, shadow.firstChild);
      return;
    }

    var maxParty = Math.max(1, Number(restaurant.maxPartySize) || 8);
    var phoneVisible = restaurant.phoneVisible !== false;
    var notesVisible = restaurant.notesVisible !== false;
    var occasionVisible = restaurant.occasionVisible === true;
    var occasionOptions = (restaurant.occasionOptions && restaurant.occasionOptions.length > 0)
      ? restaurant.occasionOptions
      : DEFAULT_OCCASIONS;
    var customFields = (restaurant.customFields || []).filter(function (f) {
      return f && typeof f.label === "string" && f.label.trim();
    });
    var termsEnabled = restaurant.termsEnabled === true;
    var newsletterEnabled = restaurant.newsletterEnabled === true;
    var guestCountStyle = restaurant.guestCountStyle === "dropdown" || restaurant.guestCountStyle === "stepper"
      ? restaurant.guestCountStyle
      : "buttons";
    var timeSlotStyle = restaurant.timeSlotStyle === "dropdown" || restaurant.timeSlotStyle === "list"
      ? restaurant.timeSlotStyle
      : "buttons";
    var minDate = (function () {
      var hrs = restaurant.minAdvanceHours || 0;
      return addDaysIso(hrs >= 24 ? Math.ceil(hrs / 24) : 0);
    })();
    var maxDate = addDaysIso(restaurant.maxAdvanceDays || 60);
    var partySize = maxParty >= 2 ? 2 : 1;
    var suffix = t.uhr ? " " + t.uhr : "";

    function personsLabel(n) {
      return n + " " + (n === 1 ? t.person : t.persons);
    }

    // Party-size control markup per admin "guestCountStyle".
    var partyHtml;
    if (guestCountStyle === "dropdown") {
      var opts = "";
      for (var i = 1; i <= maxParty; i++) {
        opts += '<option value="' + i + '"' + (i === partySize ? " selected" : "") + ">" + escapeHtml(personsLabel(i)) + "</option>";
      }
      partyHtml = '<select id="partySelect">' + opts + "</select>";
    } else if (guestCountStyle === "stepper") {
      partyHtml =
        '<div class="stepper">' +
        '<button type="button" id="partyMinus" aria-label="-">&minus;</button>' +
        '<span class="n" id="partyValue">' + partySize + "</span>" +
        '<button type="button" id="partyPlus" aria-label="+">+</button>' +
        "</div>";
    } else {
      var btns = "";
      for (var j = 1; j <= maxParty; j++) {
        btns += '<button type="button" class="pbtn' + (j === partySize ? " selected" : "") + '" data-n="' + j + '">' + j + "</button>";
      }
      partyHtml = '<div class="pbtns" id="partyBtns">' + btns + "</div>";
    }

    var dateInput = '<input type="date" id="date" required min="' + minDate + '" max="' + maxDate + '" value="' + minDate + '">';
    var dateAndParty = guestCountStyle === "dropdown"
      ? '<div class="row"><div><label>' + t.date + "</label>" + dateInput + "</div><div><label>" + t.persons + "</label>" + partyHtml + "</div></div>"
      : "<div><label>" + t.persons + "</label>" + partyHtml + "</div><div><label>" + t.date + "</label>" + dateInput + "</div>";

    var occasionHtml = "";
    if (occasionVisible) {
      occasionHtml = "<div><label>" + t.occasionOptional + '</label><select id="occasion"><option value="">' + t.pleaseSelect + "</option>";
      occasionOptions.forEach(function (o) {
        occasionHtml += '<option value="' + escapeHtml(o) + '">' + escapeHtml(o) + "</option>";
      });
      occasionHtml += "</select></div>";
    }

    var customHtml = "";
    customFields.forEach(function (f, idx) {
      var label = escapeHtml(f.label) + (f.required ? " *" : "");
      if (f.type === "select") {
        customHtml += "<div><label>" + label + '</label><select data-custom="' + idx + '"><option value="">' + t.pleaseSelect + "</option>";
        (f.options || []).filter(function (o) { return o && o.trim(); }).forEach(function (o) {
          customHtml += '<option value="' + escapeHtml(o) + '">' + escapeHtml(o) + "</option>";
        });
        customHtml += "</select></div>";
      } else {
        customHtml += "<div><label>" + label + '</label><input type="text" maxlength="500" data-custom="' + idx + '"></div>';
      }
    });

    var checksHtml = "";
    if (termsEnabled) {
      var termsLink = restaurant.termsUrl
        ? '<a href="' + escapeHtml(restaurant.termsUrl) + '" target="_blank" rel="noopener noreferrer">' + t.acceptTermsLink + "</a>"
        : t.acceptTermsLink;
      checksHtml += '<label class="check"><input type="checkbox" id="terms"><span>' + t.acceptTermsPrefix + termsLink + "</span></label>";
    }
    if (newsletterEnabled) {
      var nl = restaurant.newsletterLabel && restaurant.newsletterLabel.trim() ? restaurant.newsletterLabel : t.newsletterDefault;
      checksHtml += '<label class="check"><input type="checkbox" id="newsletter"><span>' + escapeHtml(nl) + "</span></label>";
    }

    var html =
      '<div class="card" lang="' + (t === STRINGS.en ? "en" : "de") + '">' +
      heroHtml(restaurant, ctx) +
      (restaurant.formHeading ? '<div class="heading">' + escapeHtml(restaurant.formHeading) + "</div>" : "") +
      '<form class="body" id="form" novalidate>' +
      dateAndParty +
      "<div><label>" + t.time + '</label><div id="slots"><span class="muted">' + t.pickDateAndSize + "</span></div></div>" +
      '<div class="row">' +
      "<div><label>" + t.firstName + '</label><input type="text" id="firstName" required maxlength="100" autocomplete="given-name"></div>' +
      "<div><label>" + t.lastName + '</label><input type="text" id="lastName" required maxlength="100" autocomplete="family-name"></div>' +
      "</div>" +
      "<div><label>" + t.email + '</label><input type="email" id="email" required maxlength="254" autocomplete="email"></div>' +
      (phoneVisible ? "<div><label>" + t.phoneOptional + '</label><input type="tel" id="phone" maxlength="50" autocomplete="tel"></div>' : "") +
      occasionHtml +
      customHtml +
      (notesVisible ? "<div><label>" + t.notesOptional + '</label><textarea id="notes" maxlength="1000" placeholder="' + escapeHtml(t.notesPlaceholder) + '"></textarea></div>' : "") +
      (checksHtml ? '<div style="display:flex;flex-direction:column;gap:8px;">' + checksHtml + "</div>" : "") +
      '<div id="errorBox"></div>' +
      '<button type="submit" class="btn" id="submit" disabled>' + t.submit + "</button>" +
      "</form>" +
      footerHtml(restaurant, ctx) +
      "</div>";

    shadow.innerHTML = html;
    shadow.insertBefore(styleEl, shadow.firstChild);

    var form = shadow.getElementById("form");
    var dateEl = shadow.getElementById("date");
    var slotsEl = shadow.getElementById("slots");
    var submitEl = shadow.getElementById("submit");
    var errorBox = shadow.getElementById("errorBox");
    var selectedTime = null;
    var loadSeq = 0;

    function setError(msg) {
      errorBox.innerHTML = msg ? '<div class="error">' + escapeHtml(msg) + "</div>" : "";
    }

    // Party-size wiring
    function setPartySize(n) {
      n = Math.max(1, Math.min(maxParty, n));
      if (n === partySize) return;
      partySize = n;
      if (guestCountStyle === "stepper") {
        shadow.getElementById("partyValue").textContent = String(n);
        shadow.getElementById("partyMinus").disabled = n <= 1;
        shadow.getElementById("partyPlus").disabled = n >= maxParty;
      } else if (guestCountStyle === "buttons") {
        var all = shadow.querySelectorAll(".pbtn");
        for (var i = 0; i < all.length; i++) {
          all[i].classList.toggle("selected", Number(all[i].getAttribute("data-n")) === n);
        }
      }
      loadSlots();
    }
    if (guestCountStyle === "dropdown") {
      shadow.getElementById("partySelect").addEventListener("change", function (e) {
        setPartySize(Number(e.target.value));
      });
    } else if (guestCountStyle === "stepper") {
      shadow.getElementById("partyMinus").disabled = partySize <= 1;
      shadow.getElementById("partyPlus").disabled = partySize >= maxParty;
      shadow.getElementById("partyMinus").addEventListener("click", function () { setPartySize(partySize - 1); });
      shadow.getElementById("partyPlus").addEventListener("click", function () { setPartySize(partySize + 1); });
    } else {
      shadow.getElementById("partyBtns").addEventListener("click", function (e) {
        var b = e.target.closest(".pbtn");
        if (b) setPartySize(Number(b.getAttribute("data-n")));
      });
    }

    function selectTime(time) {
      selectedTime = time;
      submitEl.disabled = !time;
      setError("");
    }

    function renderSlots(slots) {
      slotsEl.innerHTML = "";
      if (timeSlotStyle === "dropdown") {
        var sel = document.createElement("select");
        var ph = document.createElement("option");
        ph.value = "";
        ph.textContent = t.pleaseSelect;
        sel.appendChild(ph);
        slots.forEach(function (s) {
          var o = document.createElement("option");
          o.value = s.time;
          o.textContent = s.time + suffix;
          sel.appendChild(o);
        });
        sel.addEventListener("change", function () { selectTime(sel.value || null); });
        slotsEl.appendChild(sel);
        return;
      }
      var grid = document.createElement("div");
      grid.className = "slots" + (timeSlotStyle === "list" ? " list" : "");
      slots.forEach(function (s) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "slot";
        b.textContent = timeSlotStyle === "list" ? s.time + suffix : s.time;
        b.addEventListener("click", function () {
          var all = grid.querySelectorAll(".slot");
          for (var i = 0; i < all.length; i++) all[i].classList.remove("selected");
          b.classList.add("selected");
          selectTime(s.time);
        });
        grid.appendChild(b);
      });
      slotsEl.appendChild(grid);
    }

    function loadSlots() {
      selectedTime = null;
      submitEl.disabled = true;
      var seq = ++loadSeq;
      if (!dateEl.value) {
        slotsEl.innerHTML = '<span class="muted">' + t.pickDateAndSize + "</span>";
        return;
      }
      slotsEl.innerHTML = '<span class="muted">' + t.loadingTimes + "</span>";
      var url = api("/api/booking/" + encodeURIComponent(slug) + "/slots?date=" + encodeURIComponent(dateEl.value) + "&partySize=" + encodeURIComponent(partySize));
      fetch(url)
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (seq !== loadSeq) return;
          if (!res.ok) {
            slotsEl.innerHTML = '<span class="muted">' + escapeHtml(res.body.error || t.noTimes) + "</span>";
            return;
          }
          var slots = (res.body.slots || []).filter(function (s) { return s.available; });
          if (slots.length === 0) {
            slotsEl.innerHTML = '<span class="muted">' + escapeHtml(res.body.message || t.noTimes) + "</span>";
            return;
          }
          renderSlots(slots);
        })
        .catch(function () {
          if (seq !== loadSeq) return;
          slotsEl.innerHTML = '<span class="muted">' + t.timesError + "</span>";
        });
    }

    dateEl.addEventListener("change", loadSlots);
    loadSlots();

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      setError("");
      if (!selectedTime) { setError(t.pickTime); return; }
      if (!form.checkValidity()) { form.reportValidity(); return; }
      if (termsEnabled && !shadow.getElementById("terms").checked) { setError(t.requiredAccept); return; }

      var payload = {
        date: dateEl.value,
        time: selectedTime,
        partySize: partySize,
        firstName: shadow.getElementById("firstName").value.trim(),
        lastName: shadow.getElementById("lastName").value.trim(),
        email: shadow.getElementById("email").value.trim(),
      };
      if (phoneVisible) {
        var p = shadow.getElementById("phone").value.trim();
        if (p) payload.phone = p;
      }
      if (notesVisible) {
        var n = shadow.getElementById("notes").value.trim();
        if (n) payload.notes = n;
      }
      if (occasionVisible) {
        var oc = shadow.getElementById("occasion").value;
        if (oc) payload.occasion = oc;
      }
      if (newsletterEnabled) {
        payload.newsletterOptIn = shadow.getElementById("newsletter").checked;
      }
      if (customFields.length > 0) {
        var answers = [];
        for (var i = 0; i < customFields.length; i++) {
          var input = shadow.querySelector('[data-custom="' + i + '"]');
          var v = input ? String(input.value || "").trim() : "";
          if (customFields[i].required && !v) {
            setError(fill(t.requiredField, { label: customFields[i].label }));
            return;
          }
          if (v) answers.push({ label: customFields[i].label, value: v });
        }
        if (answers.length > 0) payload.customFields = answers;
      }

      submitEl.disabled = true;
      submitEl.textContent = t.sending;
      fetch(api("/api/booking/" + encodeURIComponent(slug) + "/reserve"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) {
            setError(res.body.error || t.failed);
            submitEl.disabled = false;
            submitEl.textContent = t.submit;
            return;
          }
          renderSuccess(shadow, styleEl, slug, restaurant, ctx, payload, res.body);
          window.dispatchEvent(new CustomEvent("platzeo:booking-confirmed", { detail: { slug: slug } }));
        })
        .catch(function () {
          setError(t.network);
          submitEl.disabled = false;
          submitEl.textContent = t.submit;
        });
    });
  }

  // ── Success screen ─────────────────────────────────────────────────────
  function renderSuccess(shadow, styleEl, slug, restaurant, ctx, payload, body) {
    var t = ctx.t;
    var needsVerify = body.verificationRequired === true;
    var isPending = !needsVerify && body.status === "pending";
    var kind = needsVerify ? "verify" : isPending ? "pending" : "confirmed";

    var title = kind === "verify" ? t.verifyTitle : kind === "pending" ? t.pendingTitle : t.confirmedTitle;
    var msg = kind === "verify"
      ? fill(t.verifyMsg, { email: payload.email })
      : kind === "pending"
        ? (restaurant.pendingMsg || t.pendingMsg)
        : (restaurant.confirmationMsg || fill(t.confirmedMsg, { email: payload.email }));

    var dateStr = payload.date;
    try {
      dateStr = new Date(payload.date + "T12:00:00").toLocaleDateString(t.locale, {
        weekday: "short", day: "2-digit", month: "2-digit", year: "numeric",
      });
    } catch (_) { /* keep ISO fallback */ }

    // Animated status icon: check for confirmed, clock for pending, envelope for verify.
    var markPath = kind === "confirmed"
      ? "M15 27l8 8 15-16"
      : kind === "pending"
        ? "M26 14v13l8 5"
        : "M15 20h22v14H15zM15 20l11 8 11-8";
    var mark = '<svg class="mark" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="' + markPath + '"/></svg>';

    var calendarBtn = "";
    if (kind === "confirmed") {
      var dur = Number(body.durationMinutes) || 90;
      var startD = new Date(payload.date + "T" + payload.time + ":00");
      var endD = new Date(startD.getTime() + dur * 60000);
      var fmt = function (d) {
        var p = function (n) { return String(n).padStart(2, "0"); };
        return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "T" + p(d.getHours()) + p(d.getMinutes()) + "00";
      };
      var gcal = "https://calendar.google.com/calendar/render?action=TEMPLATE" +
        "&text=" + encodeURIComponent(t.tableAt + (restaurant.name || "Restaurant")) +
        "&dates=" + fmt(startD) + "/" + fmt(endD) +
        "&details=" + encodeURIComponent(t.reservationFor + payload.partySize + " " + (payload.partySize === 1 ? t.person : t.persons));
      calendarBtn = '<a class="btn-outline" href="' + escapeHtml(gcal) + '" target="_blank" rel="noopener">' + t.addToCalendar + "</a>";
    }

    shadow.innerHTML =
      '<div class="card">' +
      '<div class="hero ' + (ctx.heroImage ? "photo" : "pattern") + '"' + (ctx.heroImage ? ' style="background-image:url(' + escapeHtml(JSON.stringify(ctx.heroImage)) + ')"' : "") + "><h2>" + title + "</h2>" +
      (restaurant.name ? "<p>" + escapeHtml(restaurant.name) + "</p>" : "") + "</div>" +
      '<div class="success">' +
      mark +
      "<h3>" + escapeHtml(fill(t.thanks, { name: payload.firstName })) + "</h3>" +
      '<p class="msg">' + escapeHtml(msg) + "</p>" +
      '<div class="details">' +
      '<div class="detail"><span class="k">' + t.date + '</span><span class="v">' + escapeHtml(dateStr) + "</span></div>" +
      '<div class="detail"><span class="k">' + t.time + '</span><span class="v">' + escapeHtml(payload.time) + (t.uhr ? " " + t.uhr : "") + "</span></div>" +
      '<div class="detail"><span class="k">' + (payload.partySize === 1 ? t.guest : t.guests) + '</span><span class="v">' + payload.partySize + "</span></div>" +
      "</div>" +
      '<div class="actions">' +
      calendarBtn +
      '<button type="button" class="linkbtn" id="again">' + t.again + "</button>" +
      "</div></div>" +
      footerHtml(restaurant, ctx) +
      "</div>";
    shadow.insertBefore(styleEl, shadow.firstChild);
    shadow.getElementById("again").addEventListener("click", function () {
      render(shadow, styleEl, slug, restaurant, ctx);
    });
  }

  // ── Discovery ──────────────────────────────────────────────────────────
  function discover() {
    var nodes = document.querySelectorAll("[data-platzeo-booking]");
    for (var i = 0; i < nodes.length; i++) {
      var slug = nodes[i].getAttribute("data-platzeo-booking");
      if (slug) mountWidget(nodes[i], slug);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", discover);
  } else {
    discover();
  }

  // Expose manual mount for SPAs that inject containers after initial load.
  window.Platzeo = window.Platzeo || {
    mount: function (el, slug) {
      if (typeof el === "string") el = document.querySelector(el);
      if (el && slug) mountWidget(el, slug);
    },
    refresh: discover,
  };
})();
