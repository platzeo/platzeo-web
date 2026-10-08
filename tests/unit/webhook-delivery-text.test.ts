/**
 * The German text of the webhook delivery log and of the test button
 * (AC-306). The stored reasons are short English codes; the page shows a
 * sentence for each and the stored text itself only when it knows none.
 */
import { describe, expect, it } from "vitest";
import { deliveryTime, describeDelivery, reasonText, responseText } from "@/lib/webhook-delivery-text";

const failed = (error: string | null, statusCode: number | null = null) =>
  describeDelivery({ success: false, statusCode, error });

describe("describeDelivery: what the receiver answered", () => {
  it("names a delivery that arrived", () => {
    expect(describeDelivery({ success: true, statusCode: 200, error: null })).toEqual({
      test: false,
      unsent: false,
      status: "Zugestellt",
      response: "Antwort 200",
      reason: null,
      followUp: null,
      raw: null,
    });
  });

  it("explains a status that is not 2xx", () => {
    const d = failed("HTTP 405", 405);
    expect(d.status).toBe("Fehlgeschlagen");
    expect(d.response).toBe("Antwort 405");
    expect(d.reason).toBe("Der Empfänger nimmt die gewählte HTTP-Methode nicht an (Antwort 405).");
    expect(d.raw).toBeNull();

    expect(failed("HTTP 500", 500).reason).toBe("Der Empfänger hat einen Fehler gemeldet (Antwort 500).");
    expect(failed("HTTP 503", 503).reason).toContain("Antwort 503");
    expect(failed("HTTP 404", 404).reason).toContain("nimmt der Empfänger nichts entgegen");
    expect(failed("HTTP 401", 401).reason).toContain("Zugangsdaten");
    expect(failed("HTTP 301", 301).reason).toContain("Weiterleitungen werden nicht verfolgt");
    expect(failed("HTTP 429", 429).reason).toContain("keine weiteren Anfragen");
    expect(failed("HTTP 418", 418).reason).toBe("Der Empfänger hat die Anfrage abgelehnt (Antwort 418).");
  });

  it("uses the status when no text was stored", () => {
    expect(failed(null, 502).reason).toBe("Der Empfänger hat einen Fehler gemeldet (Antwort 502).");
  });
});

describe("describeDelivery: a target that is not allowed", () => {
  it("has a sentence for every reason code of the target check", () => {
    for (const code of [
      "https_required",
      "scheme_not_allowed",
      "private_ip",
      "private_host",
      "dns_lookup_failed",
      "credentials_in_url",
      "invalid_url",
      "invalid_host",
      "blocked",
    ]) {
      const d = failed(code);
      expect(d.reason, code).toBeTruthy();
      expect(d.reason, code).not.toContain(code);
      expect(d.raw, code).toBeNull();
      expect(d.response, code).toBeNull();
    }
    expect(failed("private_ip").reason).toBe(
      "Die Adresse führt in ein privates Netz oder auf den eigenen Rechner. Dorthin wird nichts gesendet.",
    );
    expect(failed("https_required").reason).toContain("https://");
  });
});

describe("describeDelivery: network errors", () => {
  it("recognises timeouts in every wording that was stored", () => {
    for (const text of ["timeout", "This operation was aborted", "The operation was aborted.", "connect ETIMEDOUT 203.0.113.9:443", "Request timed out"]) {
      expect(failed(text).reason, text).toBe("Der Empfänger hat nicht rechtzeitig geantwortet (Zeitlimit überschritten).");
      expect(failed(text).raw, text).toBeNull();
    }
  });

  it("recognises the usual connection errors", () => {
    expect(failed("connect ECONNREFUSED 127.0.0.1:3999").reason).toContain("Verbindung abgelehnt");
    expect(failed("socket hang up").reason).toBe("Der Empfänger hat die Verbindung abgebrochen.");
    expect(failed("read ECONNRESET").reason).toBe("Der Empfänger hat die Verbindung abgebrochen.");
    expect(failed("getaddrinfo ENOTFOUND hooks.example.invalid").reason).toContain("Hostname");
    expect(failed("connect EHOSTUNREACH 203.0.113.9:443").reason).toBe("Der Empfänger ist nicht erreichbar.");
    expect(failed("self-signed certificate").reason).toContain("Sicherheitszertifikat");
    expect(failed("Hostname/IP does not match certificate's altnames").reason).toContain("Sicherheitszertifikat");
    expect(failed('Invalid character in header content ["X-Token"]').reason).toContain("eigener Header");
    expect(failed("fetch failed").reason).toBe("Die Verbindung zum Empfänger ist fehlgeschlagen.");
  });

  it("shows unknown text as it is, below a German sentence", () => {
    const d = failed("Parse Error: Expected HTTP/");
    expect(d.reason).toBe("Die Zustellung ist fehlgeschlagen.");
    expect(d.raw).toBe("Parse Error: Expected HTTP/");
  });

  it("has something to say when nothing was stored at all", () => {
    const d = failed(null);
    expect(d.status).toBe("Fehlgeschlagen");
    expect(d.reason).toBe("Die Zustellung ist fehlgeschlagen.");
    expect(d.raw).toBeNull();
  });
});

describe("describeDelivery: what the queue wrote", () => {
  it("translates how a delivery ended", () => {
    const gaveUp = failed("HTTP 500; gave up after 4 attempts", 500);
    expect(gaveUp.reason).toBe("Der Empfänger hat einen Fehler gemeldet (Antwort 500).");
    expect(gaveUp.followUp).toBe("Nach 4 Versuchen aufgegeben.");
    expect(gaveUp.raw).toBeNull();

    expect(failed("timeout; gave up after 1 attempts").followUp).toBe("Nach einem Versuch aufgegeben.");
    expect(failed("private_ip; no retry (retries are switched off)").followUp).toBe(
      "Kein weiterer Versuch: Wiederholungen sind für diesen Webhook ausgeschaltet.",
    );
    expect(failed("HTTP 502; no retry (the delivery could not be queued)", 502).followUp).toBe(
      "Kein weiterer Versuch: Die Zustellung konnte nicht vorgemerkt werden.",
    );
  });

  it("keeps an unknown ending with the unknown text", () => {
    const d = failed("boom; something else");
    expect(d.followUp).toBeNull();
    expect(d.raw).toBe("boom; something else");
  });

  it("says why a delivery was never sent", () => {
    const off = failed("not sent: the webhook is switched off");
    expect(off.unsent).toBe(true);
    expect(off.status).toBe("Nicht gesendet");
    expect(off.reason).toBe("Der Webhook war ausgeschaltet, als die Zustellung an der Reihe war.");
    expect(off.raw).toBeNull();

    const old = failed("not sent: gave up, the event is older than 48 hours");
    expect(old.reason).toBe("Das Ereignis war älter als 48 Stunden. So alte Ereignisse werden nicht mehr gesendet.");

    const other = failed("not sent: quota");
    expect(other.status).toBe("Nicht gesendet");
    expect(other.reason).toBe("Die Zustellung wurde beendet, ohne dass eine Anfrage gesendet wurde.");
    expect(other.raw).toBe("quota");
  });
});

describe("describeDelivery: the test button", () => {
  it("marks a test and drops the prefix", () => {
    const ok = describeDelivery({ success: true, statusCode: 204, error: "[TEST] OK" });
    expect(ok).toMatchObject({ test: true, status: "Test zugestellt", response: "Antwort 204", reason: null, raw: null });

    const refused = describeDelivery({ success: false, statusCode: 405, error: "[TEST] HTTP 405" });
    expect(refused).toMatchObject({
      test: true,
      status: "Test fehlgeschlagen",
      response: "Antwort 405",
      reason: "Der Empfänger nimmt die gewählte HTTP-Methode nicht an (Antwort 405).",
      raw: null,
    });

    const dns = describeDelivery({ success: false, statusCode: null, error: "[TEST] dns_lookup_failed" });
    expect(dns.reason).toBe("Der Hostname der Adresse ist nicht bekannt. Bitte prüfen Sie die Schreibweise.");
    expect(dns.response).toBeNull();
  });

  it("reads the answer of the test route, which has no prefix", () => {
    const d = describeDelivery({ success: false, statusCode: null, error: "private_ip" });
    expect(d.test).toBe(false);
    expect(d.reason).toContain("privates Netz");
  });
});

describe("small pieces", () => {
  it("writes a status as plain text", () => {
    expect(responseText(405)).toBe("Antwort 405");
    expect(responseText(null)).toBeNull();
    expect(responseText(0)).toBeNull();
  });

  it("returns null for a reason it does not know", () => {
    expect(reasonText("")).toBeNull();
    expect(reasonText("HTTP")).toBeNull();
    expect(reasonText("kaputt")).toBeNull();
  });

  it("shows the time of a delivery in the restaurant's zone", () => {
    // 04:56:07 UTC is 06:56:07 in Berlin in summer and 05:56:07 in winter.
    expect(deliveryTime("2026-10-08T04:56:07.769Z")).toBe("08.10.2026, 06:56:07 Uhr");
    expect(deliveryTime("2026-01-15T04:56:07Z")).toBe("15.01.2026, 05:56:07 Uhr");
    // Shortly before midnight UTC it is already the next day in Berlin.
    expect(deliveryTime(new Date("2026-10-07T22:30:00Z"))).toBe("08.10.2026, 00:30:00 Uhr");
    expect(deliveryTime(null)).toBe("");
    expect(deliveryTime("kein Datum")).toBe("");
  });

  it("does not depend on the zone of the process", () => {
    const before = process.env.TZ;
    try {
      for (const tz of ["UTC", "America/Los_Angeles", "Pacific/Auckland"]) {
        process.env.TZ = tz;
        expect(deliveryTime("2026-10-08T04:56:07Z"), tz).toBe("08.10.2026, 06:56:07 Uhr");
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});
