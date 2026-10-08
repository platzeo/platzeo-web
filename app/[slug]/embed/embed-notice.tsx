"use client";

import { useEffect, useSyncExternalStore, type CSSProperties } from "react";
import { CalendarX2 } from "lucide-react";
import { EmbedBridge } from "./embed-bridge";
import { parseEmbedOptions, resolveEmbedLook } from "./options";
import { DARK_SURFACE_VARS } from "@/lib/booking-styling";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";

// What the frame shows when its address matches no restaurant. See
// ./not-found.tsx for why this exists.
//
// A not-found file gets no parameters, so the options are read from the
// address here, with the meaning they have for the real embed (./options.ts):
// `lang`, `theme`, `seamless` and `id`. Without `lang` there is no restaurant
// whose language could apply; the notice is then German for a German browser
// and English for every other.

const BODY: Record<BookingLang, string> = {
  de: "Unter dieser Adresse ist keine Online-Reservierung eingerichtet. Bitte wenden Sie sich direkt an das Restaurant.",
  en: "No online booking is set up at this address. Please contact the restaurant directly.",
};

const DARK_BACKGROUND = DARK_SURFACE_VARS["--color-surface"];
const DARK_DECLARATIONS = Object.entries(DARK_SURFACE_VARS)
  .map(([name, value]) => `${name}:${value}`)
  .join(";");

const subscribe = () => () => {};
// One string, so the snapshot is stable: "<query>\n<browser language>".
const clientSnapshot = () => `${window.location.search}\n${navigator.language ?? ""}`;
const serverSnapshot = () => "\n";

export function EmbedNotice() {
  const [search, browserLang] = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot).split("\n");
  const opts = parseEmbedOptions(Object.fromEntries(new URLSearchParams(search)));
  const lang: BookingLang = opts.lang ?? (!browserLang || /^de/i.test(browserLang) ? "de" : "en");
  const look = resolveEmbedLook(opts, null);
  const theme = look.theme ?? "light";
  const heading = getBookingStrings(lang).bookingUnavailable;

  // The root layout says lang="de" and names the main site in the title.
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = heading;
  }, [lang, heading]);

  // The document behind the notice: see-through for a seamless embed, else
  // the surface of the theme ("auto" follows the device, as in the embed).
  const css = [
    opts.seamless ? "html,body{background:transparent}" : "",
    !opts.seamless && theme === "dark" ? `html,body{background-color:${DARK_BACKGROUND}}` : "",
    theme === "auto"
      ? `@media (prefers-color-scheme: dark){html,body{background-color:${DARK_BACKGROUND}}.platzeo-booking-embed{${DARK_DECLARATIONS}}}`
      : "",
  ].join("");

  return (
    <div
      lang={lang}
      className={`platzeo-booking-embed${opts.seamless ? "" : " bg-[var(--color-surface)]"}`}
      style={theme === "dark" ? (DARK_SURFACE_VARS as CSSProperties) : undefined}
    >
      {css && <style>{css}</style>}
      <div className="@container">
        <div className={opts.seamless ? "max-w-xl mx-auto py-4" : "max-w-xl mx-auto px-2 @sm:px-4 @md:px-6 py-10"}>
          <div
            className={`flex flex-col items-center text-center${
              opts.seamless ? "" : " bg-[var(--color-surface-container-lowest)] rounded-xl p-3 @sm:p-5 @md:p-8"
            }`}
            style={opts.seamless ? undefined : { boxShadow: "var(--shadow-ambient)" }}
          >
            <div className="w-16 h-16 rounded-full bg-[var(--color-surface-container-high)] flex items-center justify-center mb-4">
              <CalendarX2 className="w-8 h-8 text-[var(--color-on-surface-variant)]" aria-hidden="true" />
            </div>
            <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-2">{heading}</h2>
            <p className="text-sm text-[var(--color-on-surface-variant)] max-w-sm">{BODY[lang]}</p>
          </div>
        </div>
      </div>
      <EmbedBridge hasForm={false} lang={lang} title={heading} backdropGuess={look.guess} />
    </div>
  );
}
