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

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function luminance(hex) {
    var h = hex.replace("#", "");
    var r = parseInt(h.substring(0, 2), 16) / 255;
    var g = parseInt(h.substring(2, 4), 16) / 255;
    var b = parseInt(h.substring(4, 6), 16) / 255;
    [r, g, b] = [r, g, b].map(function (c) {
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function styles(primary, radius, isDark) {
    var onPrimary = luminance(primary) > 0.4 ? "#1a1a1a" : "#ffffff";
    var bg = isDark ? "#121517" : "#ffffff";
    var surface = isDark ? "#191c1e" : "#ffffff";
    var border = isDark ? "#282e32" : "rgba(0,0,0,0.08)";
    var text = isDark ? "#e0e3e5" : "#1a1a1a";
    var muted = isDark ? "#bec3c8" : "rgba(0,0,0,0.6)";
    var inputBg = isDark ? "#121517" : "#ffffff";
    return (
      ":host{all:initial;display:block;font-family:Inter,system-ui,-apple-system,sans-serif;color:" + text + ";}" +
      "*{box-sizing:border-box;margin:0;padding:0;}" +
      ".card{background:" + bg + ";border:1px solid " + border + ";border-radius:" + (radius + 4) + "px;overflow:hidden;max-width:520px;margin:0 auto;}" +
      ".hero{padding:24px 20px;text-align:center;background:linear-gradient(135deg," + primary + "," + primary + "cc);color:" + onPrimary + ";}" +
      ".hero h2{font-size:20px;font-weight:700;margin:0 0 4px;}" +
      ".hero p{font-size:13px;opacity:0.85;margin:0;}" +
      ".body{padding:20px;display:flex;flex-direction:column;gap:14px;}" +
      ".row{display:grid;grid-template-columns:1fr 1fr;gap:10px;}" +
      "label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:" + muted + ";margin-bottom:6px;}" +
      "input,select,textarea{width:100%;padding:10px 12px;border:1px solid " + border + ";border-radius:" + radius + "px;font:inherit;font-size:14px;background:" + inputBg + ";color:" + text + ";outline:none;transition:border-color .15s;}" +
      "input:focus,select:focus,textarea:focus{border-color:" + primary + ";}" +
      "textarea{resize:vertical;min-height:70px;}" +
      ".slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:8px;}" +
      ".slot{padding:10px 8px;border:1px solid " + border + ";border-radius:" + radius + "px;background:" + surface + ";color:" + text + ";font:inherit;font-size:13px;cursor:pointer;text-align:center;transition:all .15s;}" +
      ".slot:hover:not(:disabled){border-color:" + primary + ";}" +
      ".slot.selected{background:" + primary + ";color:" + onPrimary + ";border-color:" + primary + ";}" +
      ".slot:disabled{opacity:0.35;cursor:not-allowed;}" +
      ".btn{width:100%;padding:12px 16px;border:0;border-radius:" + radius + "px;background:" + primary + ";color:" + onPrimary + ";font:inherit;font-size:14px;font-weight:600;cursor:pointer;transition:opacity .15s;}" +
      ".btn:hover:not(:disabled){opacity:0.9;}" +
      ".btn:disabled{opacity:0.5;cursor:not-allowed;}" +
      ".muted{font-size:12px;color:" + muted + ";}" +
      ".error{font-size:13px;color:#c0392b;padding:10px 12px;border-radius:" + radius + "px;background:rgba(192,57,43,0.08);border:1px solid rgba(192,57,43,0.2);}" +
      ".success{padding:24px 20px;text-align:center;}" +
      ".success h3{font-size:18px;font-weight:700;margin-bottom:6px;}" +
      ".footer{padding:10px 20px;text-align:center;font-size:11px;color:" + muted + ";border-top:1px solid " + border + ";}" +
      ".footer a{color:" + muted + ";text-decoration:none;}" +
      ".footer a:hover{text-decoration:underline;}"
    );
  }

  function todayIso() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function addDaysIso(days) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function mountWidget(el, slug) {
    if (el.__platzeoMounted) return;
    el.__platzeoMounted = true;

    var shadow = el.attachShadow({ mode: "open" });
    shadow.innerHTML = '<div class="card"><div class="body"><p class="muted">Buchungsformular wird geladen…</p></div></div>';
    var styleEl = document.createElement("style");
    shadow.insertBefore(styleEl, shadow.firstChild);

    fetch(api("/api/booking/" + encodeURIComponent(slug)))
      .then(function (r) {
        if (!r.ok) throw new Error("Restaurant nicht gefunden");
        return r.json();
      })
      .then(function (restaurant) {
        render(shadow, styleEl, slug, restaurant);
      })
      .catch(function (err) {
        shadow.innerHTML = '<div class="card"><div class="body"><div class="error">' + escapeHtml(err.message || "Fehler beim Laden") + "</div></div></div>";
      });
  }

  function render(shadow, styleEl, slug, restaurant) {
    var primary = /^#[0-9a-fA-F]{6}$/.test(restaurant.primaryColor || "") ? restaurant.primaryColor : "#14422b";
    var radius = Math.max(0, Math.min(24, Number(restaurant.cornerRadius || 8)));
    var isDark = restaurant.themeMode === "dark";
    styleEl.textContent = styles(primary, radius, isDark);

    if (restaurant.bookingPageActive === false) {
      shadow.innerHTML = '<div class="card"><div class="body"><div class="error">' + escapeHtml(restaurant.deactivationMessage || "Online-Buchungen sind derzeit deaktiviert.") + "</div></div></div>";
      shadow.insertBefore(styleEl, shadow.firstChild);
      return;
    }

    var title = restaurant.pageTitle || restaurant.name || "Tisch reservieren";
    var welcome = restaurant.welcomeText || restaurant.description || "Reservieren Sie Ihren Tisch in wenigen Schritten.";
    var maxParty = restaurant.maxPartySize || 8;
    var phoneVisible = restaurant.phoneVisible !== false;
    var notesVisible = restaurant.notesVisible === true;
    var minDate = (function () {
      var hrs = restaurant.minAdvanceHours || 0;
      return addDaysIso(hrs >= 24 ? Math.ceil(hrs / 24) : 0);
    })();
    var maxDate = addDaysIso(restaurant.maxAdvanceDays || 60);

    var partyOpts = "";
    for (var i = 1; i <= maxParty; i++) {
      partyOpts += '<option value="' + i + '"' + (i === 2 ? " selected" : "") + ">" + i + (i === 1 ? " Gast" : " Gäste") + "</option>";
    }

    var html =
      '<div class="card">' +
      '<div class="hero"><h2>' + escapeHtml(title) + "</h2><p>" + escapeHtml(welcome) + "</p></div>" +
      '<form class="body" id="form">' +
      '<div class="row">' +
      '<div><label>Datum</label><input type="date" id="date" required min="' + minDate + '" max="' + maxDate + '" value="' + minDate + '"></div>' +
      '<div><label>Gäste</label><select id="partySize">' + partyOpts + "</select></div>" +
      "</div>" +
      '<div><label>Uhrzeit</label><div class="slots" id="slots"><span class="muted">Wählen Sie ein Datum und die Gästeanzahl.</span></div></div>' +
      '<div class="row">' +
      '<div><label>Vorname</label><input type="text" id="firstName" required maxlength="100" autocomplete="given-name"></div>' +
      '<div><label>Nachname</label><input type="text" id="lastName" required maxlength="100" autocomplete="family-name"></div>' +
      "</div>" +
      '<div><label>E-Mail</label><input type="email" id="email" required maxlength="254" autocomplete="email"></div>' +
      (phoneVisible ? '<div><label>Telefon (optional)</label><input type="tel" id="phone" maxlength="50" autocomplete="tel"></div>' : "") +
      (notesVisible ? '<div><label>Anmerkungen (optional)</label><textarea id="notes" maxlength="1000"></textarea></div>' : "") +
      '<div id="errorBox"></div>' +
      '<button type="submit" class="btn" id="submit" disabled>Reservierung anfragen</button>' +
      "</form>" +
      '<div class="footer">Powered by <a href="https://platzeo.de" target="_blank" rel="noopener">platzeo.de</a></div>' +
      "</div>";

    shadow.innerHTML = html;
    shadow.insertBefore(styleEl, shadow.firstChild);

    var form = shadow.getElementById("form");
    var dateEl = shadow.getElementById("date");
    var partyEl = shadow.getElementById("partySize");
    var slotsEl = shadow.getElementById("slots");
    var submitEl = shadow.getElementById("submit");
    var errorBox = shadow.getElementById("errorBox");
    var selectedTime = null;
    var loadSeq = 0;

    function setError(msg) {
      errorBox.innerHTML = msg ? '<div class="error">' + escapeHtml(msg) + "</div>" : "";
    }

    function loadSlots() {
      selectedTime = null;
      submitEl.disabled = true;
      var seq = ++loadSeq;
      slotsEl.innerHTML = '<span class="muted">Zeiten werden geladen…</span>';
      var url = api("/api/booking/" + encodeURIComponent(slug) + "/slots?date=" + encodeURIComponent(dateEl.value) + "&partySize=" + encodeURIComponent(partyEl.value));
      fetch(url)
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (seq !== loadSeq) return;
          if (!res.ok) {
            slotsEl.innerHTML = '<span class="muted">' + escapeHtml(res.body.error || "Keine Zeiten verfügbar.") + "</span>";
            return;
          }
          var slots = (res.body.slots || []).filter(function (s) { return s.available; });
          if (slots.length === 0) {
            slotsEl.innerHTML = '<span class="muted">' + escapeHtml(res.body.message || "Keine freien Zeiten an diesem Tag.") + "</span>";
            return;
          }
          slotsEl.innerHTML = "";
          slots.forEach(function (s) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "slot";
            b.textContent = s.time;
            b.addEventListener("click", function () {
              selectedTime = s.time;
              var all = slotsEl.querySelectorAll(".slot");
              for (var i = 0; i < all.length; i++) all[i].classList.remove("selected");
              b.classList.add("selected");
              submitEl.disabled = false;
            });
            slotsEl.appendChild(b);
          });
        })
        .catch(function () {
          if (seq !== loadSeq) return;
          slotsEl.innerHTML = '<span class="muted">Fehler beim Laden der Zeiten.</span>';
        });
    }

    dateEl.addEventListener("change", loadSlots);
    partyEl.addEventListener("change", loadSlots);
    loadSlots();

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      setError("");
      if (!selectedTime) { setError("Bitte wählen Sie eine Uhrzeit."); return; }
      var payload = {
        date: dateEl.value,
        time: selectedTime,
        partySize: Number(partyEl.value),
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

      submitEl.disabled = true;
      submitEl.textContent = "Wird gesendet…";
      fetch(api("/api/booking/" + encodeURIComponent(slug) + "/reserve"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) {
            setError(res.body.error || "Reservierung fehlgeschlagen.");
            submitEl.disabled = false;
            submitEl.textContent = "Reservierung anfragen";
            return;
          }
          var msg = (res.body.status === "pending")
            ? (restaurant.pendingMsg || "Ihre Anfrage wurde gesendet. Wir melden uns in Kürze.")
            : (restaurant.confirmationMsg || "Ihre Reservierung wurde bestätigt. Eine Bestätigung wurde per E-Mail versandt.");
          shadow.innerHTML =
            '<div class="card">' +
            '<div class="hero"><h2>Vielen Dank!</h2></div>' +
            '<div class="success"><h3>' + escapeHtml(payload.firstName) + ", wir haben Sie notiert.</h3><p class=\"muted\">" + escapeHtml(msg) + "</p></div>" +
            '<div class="footer">Powered by <a href="https://platzeo.de" target="_blank" rel="noopener">platzeo.de</a></div>' +
            "</div>";
          shadow.insertBefore(styleEl, shadow.firstChild);
          window.dispatchEvent(new CustomEvent("platzeo:booking-confirmed", { detail: { slug: slug } }));
        })
        .catch(function () {
          setError("Netzwerkfehler. Bitte versuchen Sie es erneut.");
          submitEl.disabled = false;
          submitEl.textContent = "Reservierung anfragen";
        });
    });
  }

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
