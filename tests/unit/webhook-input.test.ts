/**
 * What the webhook routes accept (AC-305): every refusal names its field in
 * German, and a target address that is not allowed answers with a code of
 * its own per reason.
 */
import { describe, expect, it, vi } from "vitest";

// lib/webhooks.ts imports the database module, which only needs a URL to be
// present when it is loaded. Nothing here runs a query.
vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgres://unit:unit@127.0.0.1:1/unit";
  // The loopback allowance of development must not decide these tests.
  delete process.env.WEBHOOK_ALLOW_LOOPBACK;
});

import {
  headerProblem,
  maskSecret,
  parseWebhookInput,
  webhookUrlRefusal,
  withMaskedSecret,
} from "@/app/api/admin/webhooks/_lib/input";
import { API_ERRORS } from "@/lib/api-errors";
import { WEBHOOK_DELIVERY_RETENTION_DAYS } from "@/lib/webhooks";
import { DELIVERY_LOG_RETENTION_DAYS } from "@/lib/webhook-delivery-text";

const VALID = { name: "Kasse", url: "https://hooks.example.com/platzeo", events: ["reservation.created"] };

async function refused(body: Record<string, unknown>, mode: "create" | "update" = "create") {
  const result = mode === "create" ? parseWebhookInput(body, "create") : parseWebhookInput(body, "update");
  expect(result).toBeInstanceOf(Response);
  const response = result as Response;
  return { status: response.status, body: (await response.json()) as { code: string; error: string; errors: Record<string, string>; reason?: string } };
}

describe("maskSecret", () => {
  it("shows the ends and never the middle", () => {
    const secret = "whsec_" + "0123456789abcdef".repeat(3);
    const masked = maskSecret(secret);
    expect(masked).toBe("whsec_01" + "•".repeat(16) + "cdef");
    expect(masked).not.toContain(secret.slice(8, -4));
    expect(maskSecret("kurz")).toBe("••••••••");
    expect(withMaskedSecret({ id: "1", secret }).secret).toBe(masked);
  });
});

describe("webhookUrlRefusal", () => {
  it("accepts a public https address", () => {
    expect(webhookUrlRefusal("https://hooks.example.com/platzeo")).toBeNull();
    expect(webhookUrlRefusal("https://93.184.216.34/hook")).toBeNull();
  });

  it("names the reason", () => {
    const cases: [string, string][] = [
      ["http://127.0.0.1:3999/hook", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://127.0.0.1/hook", "WEBHOOK_URL_NOT_PUBLIC"],
      ["http://169.254.169.254/latest/meta-data", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://10.0.0.5/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://192.168.178.1/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://[::1]/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://[::ffff:127.0.0.1]/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://localhost:3999/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://kasse.local/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["https://intranet/x", "WEBHOOK_URL_NOT_PUBLIC"],
      ["http://hooks.example.com/x", "WEBHOOK_URL_NOT_HTTPS"],
      ["ftp://hooks.example.com/x", "WEBHOOK_URL_NOT_HTTPS"],
      ["https://user:geheim@hooks.example.com/x", "WEBHOOK_URL_HAS_CREDENTIALS"],
      ["kein-url", "WEBHOOK_URL_INVALID"],
      ["hooks.example.com/x", "WEBHOOK_URL_INVALID"],
    ];
    for (const [url, code] of cases) {
      expect(webhookUrlRefusal(url)?.code, url).toBe(code);
    }
  });
});

describe("headerProblem", () => {
  it("accepts ordinary headers", () => {
    expect(headerProblem({})).toBeNull();
    expect(headerProblem({ Authorization: "Bearer abc.def-123", "X-Filiale": "Alte Mühle" })).toBeNull();
  });

  it("refuses what would break the request or its signature", () => {
    expect(headerProblem({ "Bad Header": "x" })).toContain("kein gültiger Header-Name");
    expect(headerProblem({ "X:Y": "x" })).toContain("kein gültiger Header-Name");
    expect(headerProblem({ "X-Token": "a\r\nX-Injected: 1" })).toContain("Zeilenumbruch");
    expect(headerProblem({ "X-Token": "snow ☃" })).toContain("nicht möglich");
    expect(headerProblem({ Host: "intern" })).toContain("von Platzeo selbst gesetzt");
    expect(headerProblem({ "content-length": "0" })).toContain("von Platzeo selbst gesetzt");
    expect(headerProblem({ "X-Platzeo-Signature": "t=1,v1=00" })).toContain("von Platzeo selbst gesetzt");
    expect(headerProblem({ "X-A": "1", "x-a": "2" })).toContain("doppelt");
    expect(headerProblem({ "X-A": "x".repeat(2001) })).toContain("zu lang");
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`X-H${i}`, "1"]));
    expect(headerProblem(many)).toBe("Höchstens 20 eigene Header sind möglich.");
  });
});

describe("parseWebhookInput", () => {
  it("hands back the checked body", () => {
    const input = parseWebhookInput({ ...VALID, name: "  Kasse  ", url: " https://hooks.example.com/platzeo ", unknown: 1 }, "create");
    expect(input).not.toBeInstanceOf(Response);
    expect(input).toEqual({ name: "Kasse", url: "https://hooks.example.com/platzeo", events: ["reservation.created"] });
  });

  it("drops an event that is named twice", () => {
    const input = parseWebhookInput({ ...VALID, events: ["guest.created", "guest.created"] }, "create");
    expect((input as { events: string[] }).events).toEqual(["guest.created"]);
  });

  it("answers a private address with its own code and the sentence at the field", async () => {
    const { status, body } = await refused({ ...VALID, url: "http://127.0.0.1:3999/hook" });
    expect(status).toBe(400);
    expect(body.code).toBe("WEBHOOK_URL_NOT_PUBLIC");
    expect(body.error).toBe(API_ERRORS.WEBHOOK_URL_NOT_PUBLIC.error);
    expect(body.error).toContain("öffentlich erreichbar");
    expect(body.errors).toEqual({ url: API_ERRORS.WEBHOOK_URL_NOT_PUBLIC.error });
    expect(body.reason).toBe("private_ip");
  });

  it("tells plain http from a private target", async () => {
    const { body } = await refused({ ...VALID, url: "http://hooks.example.com/x" });
    expect(body.code).toBe("WEBHOOK_URL_NOT_HTTPS");
    expect(body.error).toBe("Die Adresse muss mit https:// beginnen.");
    expect(body.reason).toBe("https_required");
  });

  it("says in German what is missing on create", async () => {
    const { status, body } = await refused({});
    expect(status).toBe(400);
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(body.errors).toEqual({
      name: "Bitte geben Sie einen Namen ein.",
      url: "Bitte geben Sie eine Adresse ein.",
      events: "Bitte wählen Sie mindestens ein Ereignis.",
    });
  });

  it("lists every wrong field, the address among them", async () => {
    const { body } = await refused({
      name: "",
      url: "https://10.0.0.5/x",
      events: ["reservation.created", "gibt.es.nicht"],
      timeoutMs: 5,
      maxRetries: 99,
      method: "GET",
      contentType: "application/json\r\nX-Injected: 1",
      headers: { "Bad Header": "x" },
    });
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(body.errors.name).toBe("Bitte geben Sie einen Namen ein.");
    expect(body.errors.url).toBe(API_ERRORS.WEBHOOK_URL_NOT_PUBLIC.error);
    expect(body.errors.events).toBe("Eines der gewählten Ereignisse gibt es nicht.");
    expect(body.errors.timeoutMs).toBe("Das Zeitlimit muss zwischen 1.000 und 30.000 Millisekunden liegen.");
    expect(body.errors.maxRetries).toBe("Die Zahl der Wiederholungen muss zwischen 0 und 10 liegen.");
    expect(body.errors.method).toBe("Möglich sind POST, PUT und PATCH.");
    expect(body.errors.contentType).toBe("Bitte geben Sie einen Content-Type wie application/json ein.");
    expect(body.errors.headers).toContain("kein gültiger Header-Name");
    // No English left anywhere in the answer.
    expect(JSON.stringify(body)).not.toMatch(/Invalid|Too (small|big)|expected|Validation failed/);
  });

  it("refuses an empty list of events and wrong types", async () => {
    expect((await refused({ ...VALID, events: [] })).body.errors.events).toBe("Bitte wählen Sie mindestens ein Ereignis.");
    expect((await refused({ ...VALID, events: "reservation.created" })).body.errors.events).toBe(
      "Bitte wählen Sie mindestens ein Ereignis.",
    );
    expect((await refused({ ...VALID, timeoutMs: "10000" })).body.errors.timeoutMs).toContain("Zeitlimit");
    expect((await refused({ ...VALID, name: "x".repeat(101) })).body.errors.name).toContain("höchstens 100 Zeichen");
  });

  it("checks only what an update names", async () => {
    expect(parseWebhookInput({ active: false }, "update")).toEqual({ active: false });
    expect(parseWebhookInput({}, "update")).toEqual({});
    const { body } = await refused({ url: "https://localhost/x" }, "update");
    expect(body.code).toBe("WEBHOOK_URL_NOT_PUBLIC");
    expect((await refused({ name: "   " }, "update")).body.errors.name).toBe("Bitte geben Sie einen Namen ein.");
  });
});

describe("what the page says about the delivery log", () => {
  it("names the retention the nightly prune applies", () => {
    // The page cannot import lib/webhooks.ts (it loads the database), so it
    // has the number a second time.
    expect(DELIVERY_LOG_RETENTION_DAYS).toBe(WEBHOOK_DELIVERY_RETENTION_DAYS);
  });
});
